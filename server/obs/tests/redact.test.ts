/**
 * T-39: redaction. Secrets, tokens and emails never reach a log line, a
 * metric label or an error report; ids that are not secrets stay.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { EMAIL, isSecretKey, redact, REDACTED, redactString, redactUrl } from "../src/redact.ts";
import { Logger } from "../src/logger.ts";
import { Registry } from "../src/metrics.ts";
import { sink } from "./helpers.ts";

const token = () => randomBytes(32).toString("base64url"); // how invite, host and member tokens look (server/app newToken)

test("secret field names are replaced whole; ids are kept", () => {
  const out = redact({
    hostToken: token(),
    inviteToken: "abc",
    memberToken: "x",
    password: "hunter2",
    apiKey: "k",
    ANTHROPIC_API_KEY: "sk-ant-api03-zzzz",
    authorization: "Bearer abc",
    cookie: "bp_session=1",
    "x-csrf-token": "c",
    sessionId: "s",
    clientSecret: "cs",
    SENTRY_DSN: "https://k@o1.ingest.sentry.io/1",
    partyId: "p_AbCdEfGhIjKl",
    memberId: "m_1",
    taskId: "t1",
    nested: { deep: { refreshToken: "r" } },
    list: [{ token: "t" }],
    budgetUsd: 5,
    empty: { token: "" },
  });
  for (const k of ["hostToken", "inviteToken", "memberToken", "password", "apiKey", "ANTHROPIC_API_KEY", "authorization", "cookie", "x-csrf-token", "sessionId", "clientSecret", "SENTRY_DSN"]) {
    assert.equal((out as Record<string, unknown>)[k], REDACTED, k);
  }
  assert.equal(out.partyId, "p_AbCdEfGhIjKl");
  assert.equal(out.memberId, "m_1");
  assert.equal(out.taskId, "t1");
  assert.equal(out.budgetUsd, 5);
  assert.equal(out.nested.deep.refreshToken, REDACTED);
  assert.equal(out.list[0].token, REDACTED);
  assert.equal(out.empty.token, "", "nothing to hide in an empty value");
  for (const k of ["partyId", "memberId", "hostId", "taskIds", "gameSlug", "status", "path"]) assert.equal(isSecretKey(k), false, k);
});

test("secrets inside text are masked: emails, bearer, provider keys, JWTs, AWS ids, query strings, userinfo, raw tokens", () => {
  const t = token();
  const cases: [string, string[]][] = [
    ["mail ana.smith+bp@example.co.uk now", ["ana.smith+bp@example.co.uk"]],
    ["Authorization: Bearer abcdef123456", ["abcdef123456"]],
    ["key sk-ant-api03-AbCdEf_123456789 used", ["sk-ant-api03-AbCdEf_123456789"]],
    ["openai sk-proj1234567890abcdefXYZ", ["sk-proj1234567890abcdefXYZ"]],
    ["gh ghp_abcdefghijklmnopqrstuvwxyz0123", ["ghp_abcdefghijklmnopqrstuvwxyz0123"]],
    ["jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U", ["eyJhbGciOiJIUzI1NiJ9"]],
    ["r2 AKIAIOSFODNN7EXAMPLE", ["AKIAIOSFODNN7EXAMPLE"]],
    [`GET /join/${t}`, [t]],
    [`GET /parties/p_AbCdEfGhIjKl/game?token=${t}&x=1`, [t]],
    ["/play/p_AbCdEfGhIjKl/?party_token=short1&code=abc", ["short1", "=abc"]],
    ["https://user:s3cret@r2.example.com/bucket", ["s3cret", "user:"]],
    ["deadbeefdeadbeefdeadbeefdeadbeef01", ["deadbeefdeadbeefdeadbeefdeadbeef01"]],
    [`patch /patches/p_AbCdEfGhIjKl/${randomBytes(16).toString("hex")}.pck`, []],
  ];
  for (const [input, secrets] of cases) {
    const out = redactString(input);
    for (const s of secrets) assert.ok(!out.includes(s), `${s} masked in ${out}`);
    assert.notEqual(out, input, `something masked in ${input}`);
  }
  assert.equal(redactString("ana@example.com"), EMAIL);
  // A party id, words, paths and numbers stay readable.
  const plain = "party p_AbCdEfGhIjKl started world mp-platformer v3 on port 9101 in /data/games/glowing-mushroom-cave";
  assert.equal(redactString(plain), plain);
  assert.equal(redactUrl("/parties/p_AbCdEfGhIjKl/budget?verbose=1"), "/parties/p_AbCdEfGhIjKl/budget?verbose=1");
});

test("errors, cycles, buffers and deep objects are safe to print", () => {
  const e = new Error(`bad token ${token()} for bob@example.com`);
  (e as Error & { code?: string }).code = "E_BAD";
  const cyc: Record<string, unknown> = { a: 1 };
  cyc.self = cyc;
  const out = redact({ err: e, cyc, buf: Buffer.from("secret"), fn: () => 1 }) as Record<string, any>;
  assert.ok(!out.err.message.includes("@example.com"));
  assert.match(out.err.message, /\[redacted\]/);
  assert.equal(out.err.code, "E_BAD");
  assert.ok(!String(out.err.stack).includes("bob@example.com"));
  assert.equal(out.cyc.self, "[cycle]");
  assert.equal(out.buf, "[6 bytes]");
  assert.equal("fn" in out, false);
});

test("a log line never carries a secret, whatever path it comes in by", () => {
  const s = sink();
  const log = new Logger({ write: s.write, level: "debug" });
  const t = token();
  log.info(`invite ${t} sent to cy@example.com`, { hostToken: t, headers: { authorization: `Bearer ${t}`, cookie: "bp_session=abc" }, email: "cy@example.com", url: `/x?token=${t}` });
  log.error("boom", { err: new Error(`key sk-ant-api03-${t}`) });
  const all = s.raw.join("\n");
  assert.ok(!all.includes(t), "the token is gone");
  assert.ok(!all.includes("cy@example.com"), "the email is gone");
  assert.ok(!all.includes("sk-ant-api03"), "the API key is gone");
  assert.ok(!all.includes("bp_session=abc"), "the cookie is gone");
});

test("metric label values are redacted too", () => {
  const reg = new Registry();
  reg.counter("x_total", "x", ["route"]).inc({ route: `/join/${token()}` });
  reg.counter("x_total", "x", ["route"]).inc({ route: "dan@example.com" });
  const text = reg.render();
  assert.match(text, /x_total\{route="\/join\/\[redacted\]"\} 1/);
  assert.match(text, /x_total\{route="\[email\]"\} 1/);
});
