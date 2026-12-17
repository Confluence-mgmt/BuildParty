/**
 * A software passkey for tests (no browser): makes real WebAuthn registration
 * and authentication responses (ES256, "none" attestation) that the server
 * verifies with SimpleWebAuthn exactly as it would a phone's.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

// ------------------------------------------------------------- tiny CBOR
type Cbor = number | string | Uint8Array | Map<Cbor, Cbor> | { [k: string]: Cbor };
function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}
export function cbor(v: Cbor): Buffer {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const b = Buffer.from(v, "utf8");
    return Buffer.concat([head(3, b.length), b]);
  }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);
  const entries = v instanceof Map ? [...v.entries()] : Object.entries(v);
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

interface Cred {
  id: Buffer;
  key: KeyObject;
  userHandle: string;
  counter: number;
}

export class SoftKey {
  creds: Cred[] = [];
  constructor(readonly origin: string) {}

  /** Answers /auth/passkey/register/options' `options` like navigator.credentials.create(). */
  register(options: { challenge: string; rp: { id?: string }; user: { id: string } }) {
    const rpId = options.rp.id ?? new URL(this.origin).hostname;
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    const cose = cbor(new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]));
    const id = randomBytes(16);
    const cred: Cred = { id, key: privateKey, userHandle: options.user.id, counter: 0 };
    this.creds.push(cred);
    const idLen = Buffer.from([0, id.length]);
    const authData = Buffer.concat([sha(rpId), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), idLen, id, cose]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin: this.origin, crossOrigin: false }));
    const attestationObject = cbor({ fmt: "none", attStmt: {}, authData });
    return {
      id: b64u(id),
      rawId: b64u(id),
      type: "public-key" as const,
      clientExtensionResults: {},
      response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ["internal"] },
    };
  }

  /** Answers /auth/passkey/login/options' `options` like navigator.credentials.get(). */
  login(options: { challenge: string; rpId?: string }, which = 0, opts: { origin?: string; counter?: number } = {}) {
    const cred = this.creds[which];
    if (!cred) throw new Error("no such credential");
    const rpId = options.rpId ?? new URL(this.origin).hostname;
    cred.counter = opts.counter ?? cred.counter + 1;
    const ctr = Buffer.alloc(4);
    ctr.writeUInt32BE(cred.counter);
    const authenticatorData = Buffer.concat([sha(rpId), Buffer.from([0x05]), ctr]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: options.challenge, origin: opts.origin ?? this.origin, crossOrigin: false }));
    const signature = sign("sha256", Buffer.concat([authenticatorData, sha(clientDataJSON)]), cred.key);
    return {
      id: b64u(cred.id),
      rawId: b64u(cred.id),
      type: "public-key" as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientDataJSON),
        authenticatorData: b64u(authenticatorData),
        signature: b64u(signature),
        userHandle: cred.userHandle,
      },
    };
  }
}
