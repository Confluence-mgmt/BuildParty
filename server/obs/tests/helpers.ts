// Test helpers: Express comes from server/app (server/obs itself has no dependency on it).
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const require = createRequire(new URL("../../app/package.json", import.meta.url));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const express = require("express") as any;

export async function listen(app: { listen(port: number, host: string, cb: () => void): Server }): Promise<{ base: string; close(): Promise<void> }> {
  const server = await new Promise<Server>((ok) => {
    const s = app.listen(0, "127.0.0.1", () => ok(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((ok) => server.close(() => ok())),
  };
}

/** Collects JSON log lines. */
export function sink(): { lines: Record<string, unknown>[]; raw: string[]; write(l: string): void } {
  const s = {
    lines: [] as Record<string, unknown>[],
    raw: [] as string[],
    write(l: string) {
      s.raw.push(l);
      s.lines.push(JSON.parse(l) as Record<string, unknown>);
    },
  };
  return s;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
