// A tiny HTTP proxy that only forwards to allowlisted hosts. HTTPS goes through
// CONNECT (no TLS interception). Used for the sandbox "allowlist" network mode.
import { createServer, request as httpRequest } from "node:http";
import { connect, type AddressInfo } from "node:net";

export function hostAllowed(host: string, allow: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allow.some((a) => {
    const rule = a.toLowerCase().replace(/^\*\./, "");
    return h === rule || h.endsWith("." + rule);
  });
}

export async function startAllowlistProxy(
  allow: string[],
  log: (line: string) => void = () => {},
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    let target: URL;
    try {
      target = new URL(req.url ?? "");
    } catch {
      res.writeHead(400).end("bad proxy request");
      return;
    }
    if (!hostAllowed(target.hostname, allow)) {
      log(`DENY ${req.method} ${target.hostname}`);
      res.writeHead(403).end(`host ${target.hostname} not in sandbox allowlist`);
      return;
    }
    log(`ALLOW ${req.method} ${target.hostname}`);
    const up = httpRequest(target, { method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => res.writeHead(502).end());
    req.pipe(up);
  });
  server.on("connect", (req, socket, head) => {
    const [host, portStr] = (req.url ?? "").split(":");
    if (!host || !hostAllowed(host, allow)) {
      log(`DENY CONNECT ${host}`);
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    log(`ALLOW CONNECT ${host}`);
    const up = connect(Number(portStr) || 443, host, () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on("error", () => socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));
    socket.on("error", () => up.destroy());
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}
