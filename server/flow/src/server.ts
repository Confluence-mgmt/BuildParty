// JSON API for the web UI (T-08 calls this), plus a minimal text-only page
// (app/flow/index.html).
//
//   POST /api/flow                {game: "games/<name>"}  -> 201 {id, question, done}
//   GET  /api/flow/:id                                    -> {id, question, done, answers}
//   POST /api/flow/:id/answer     {answer: "..."}         -> {reply, question, done, files?}
//
// Sessions live in memory. When a flow finishes, the three files are written
// into <gamesRoot>/<name>/.buildparty/ and their repo-relative paths returned.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { FlowSession } from "./engine.ts";
import type { FlowModel } from "./model.ts";
import { writeOutputs } from "./outputs.ts";
import { REPO_ROOT } from "./paths.ts";

export interface FlowServerOptions {
  /** Folder that holds games/<name>. Default: the repo's games/. */
  gamesRoot?: string;
  model?: FlowModel;
}

export const GAME = /^games\/([a-z0-9][a-z0-9-]{0,40})$/;
const MAX_BODY = 16_384;
const MAX_SESSIONS = 200;

export function createFlowServer(opts: FlowServerOptions = {}): Server {
  const gamesRoot = resolve(opts.gamesRoot ?? join(REPO_ROOT, "games"));
  const sessions = new Map<string, FlowSession>();
  const busy = new Set<string>();
  /** Flows whose files are written. A finished flow whose brief failed to build can retry its last answer. */
  const written = new Set<string>();
  const page = () => readFileSync(join(REPO_ROOT, "app/flow/index.html"), "utf8");

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const parts = url.pathname.split("/").filter(Boolean);
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page());
        return;
      }
      if (parts[0] !== "api" || parts[1] !== "flow") return send(res, 404, { error: "not found" });
      // JSON only: a cross-site form or text/plain POST can't drive a flow without a CORS preflight.
      if (req.method === "POST" && !/^application\/json\b/i.test(req.headers["content-type"] ?? "")) {
        return send(res, 415, { error: "send application/json" });
      }

      if (req.method === "POST" && parts.length === 2) {
        const body = await readJson(req);
        const game = typeof body.game === "string" ? body.game : "";
        if (!GAME.test(game)) return send(res, 400, { error: 'game must look like "games/<name>" (lower-case letters, digits, dashes)' });
        const id = randomUUID();
        const s = new FlowSession(game, opts.model);
        sessions.set(id, s);
        if (sessions.size > MAX_SESSIONS) {
          const oldest = sessions.keys().next().value!;
          sessions.delete(oldest);
          written.delete(oldest);
        }
        return send(res, 201, { id, question: await s.question(), done: false });
      }

      const s = sessions.get(parts[2] ?? "");
      if (!s) return send(res, 404, { error: "no such flow" });
      if (req.method === "GET" && parts.length === 3) {
        return send(res, 200, { id: parts[2], question: await s.question(), done: s.done, answers: s.state.answers });
      }
      if (req.method === "POST" && parts.length === 4 && parts[3] === "answer") {
        const id = parts[2];
        if (s.done && written.has(id)) return send(res, 409, { error: "flow already finished" });
        if (busy.has(id)) return send(res, 409, { error: "an answer for this flow is already being handled" });
        busy.add(id);
        try {
          const body = await readJson(req);
          // If the flow finished but building the brief failed last time, retry the build only.
          const reply = s.done ? { step: "target" as const, usedDefault: true, done: true } : await s.answer(typeof body.answer === "string" ? body.answer : "");
          if (!reply.done) return send(res, 200, { reply, question: await s.question(), done: false });
          const out = await s.finish();
          const name = GAME.exec(s.state.game)![1];
          const paths = writeOutputs(join(gamesRoot, name), out);
          written.add(id);
          const files = paths.map((p) => `games/${name}/${p.slice(join(gamesRoot, name).length + 1)}`);
          return send(res, 200, { reply, question: null, done: true, files, gameSoul: out.files["GameSoul.md"] });
        } finally {
          busy.delete(id);
        }
      }
      return send(res, 405, { error: "method not allowed" });
    } catch (e) {
      const status = e instanceof BadRequest ? 400 : 500;
      return send(res, status, { error: (e as Error).message });
    }
  });
}

class BadRequest extends Error {}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new BadRequest("body too large");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {
    /* fall through */
  }
  throw new BadRequest("body must be a JSON object");
}
