import { createConnection, createServer, type Server } from "node:net";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Local control channel between the CLI and a session daemon: a named pipe on
 * Windows, a Unix socket elsewhere. Every request carries a per-session token
 * read from a file in the user's data directory, so other local processes and
 * web pages cannot drive the session.
 */
export function endpointFor(sessionId: string, sessionDir: string): string {
  if (process.platform === "win32") return `\\\\.\\pipe\\frontend-cite-${sessionId}-${randomBytes(4).toString("hex")}`;
  const path = join(sessionDir, "control.sock");
  return path.length < 100 ? path : join(tmpdir(), `frontend-cite-${sessionId}.sock`);
}

export function newToken(): string {
  return randomBytes(32).toString("hex");
}

export type Handler = (cmd: string, args: Record<string, unknown>) => Promise<unknown>;

const MAX_REQUEST = 64 * 1024;

export function serve(endpoint: string, token: string, handler: Handler): Promise<Server> {
  const expected = Buffer.from(token);
  const server = createServer((socket) => {
    let buf = "";
    socket.setEncoding("utf8");
    socket.setTimeout(120_000, () => socket.destroy());
    socket.on("data", (chunk: string) => {
      buf += chunk;
      if (buf.length > MAX_REQUEST) return socket.destroy();
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      const line = buf.slice(0, nl);
      buf = "";
      void (async () => {
        let reply: unknown;
        try {
          const req = JSON.parse(line) as { token?: unknown; cmd?: unknown; args?: unknown };
          const got = Buffer.from(typeof req.token === "string" ? req.token : "");
          if (got.length !== expected.length || !timingSafeEqual(got, expected)) throw new Error("unauthorized");
          if (typeof req.cmd !== "string") throw new Error("bad request");
          const args = typeof req.args === "object" && req.args !== null ? (req.args as Record<string, unknown>) : {};
          reply = { ok: true, result: await handler(req.cmd, args) };
        } catch (err) {
          reply = { ok: false, error: (err as Error).message };
        }
        socket.end(`${JSON.stringify(reply)}\n`);
      })();
    });
    socket.on("error", () => undefined);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(endpoint, () => resolve(server));
  });
}

export function request<T>(endpoint: string, token: string, cmd: string, args: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(endpoint);
    let buf = "";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`no answer from the session after ${timeoutMs} ms`));
    }, timeoutMs);
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify({ token, cmd, args })}\n`));
    socket.on("data", (d: string) => {
      buf += d;
    });
    socket.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    socket.on("close", () => {
      clearTimeout(timer);
      try {
        const reply = JSON.parse(buf) as { ok: boolean; result?: T; error?: string };
        if (reply.ok) resolve(reply.result as T);
        else reject(new Error(reply.error ?? "request failed"));
      } catch {
        reject(new Error("the session closed the connection"));
      }
    });
  });
}
