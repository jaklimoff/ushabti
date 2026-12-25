import { spawn, type ChildProcess } from "node:child_process";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { onTestFinished } from "vitest";

/*
 * A board for `board.mjs` to talk to: one local server whose answers a test
 * gives, which writes down every request. The server and every child the test
 * starts end with the test.
 */
export const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

export type Asked = {
  method: string;
  url: string;
  /** The body read as JSON, or null when there was none. */
  body: unknown;
  raw: string;
  headers: IncomingHttpHeaders;
};

const REPLY = Symbol("reply");
type Reply = { [REPLY]: true; status: number; body: unknown; headers: Record<string, string> };

/** An answer with a status or headers of its own. A string body is sent as it is. */
export function reply(
  status: number,
  body: unknown = {},
  headers: Record<string, string> = {},
): Reply {
  return { [REPLY]: true, status, body, headers };
}

/**
 * What a test answers: a JSON body, a `reply()`, or undefined for `{}`. An
 * answer that writes to `res` itself returns `res`, and nothing more is sent.
 */
export type Answer = (asked: Asked, res: ServerResponse) => unknown;

/** The agent the board says the token is, unless a test answers `/api/agent/me` itself. */
export const AGENT_ME = { agent: { name: "Scribe" }, project: { id: "p1" } };

/** A board read with nothing on it but what a test names. */
export function boardOf(parts: Record<string, unknown> = {}) {
  return {
    project: { id: "p1", name: "Demo", key: "T" },
    properties: [],
    members: [],
    tasks: [],
    runs: [],
    archived: [],
    ...parts,
  };
}

function send(res: ServerResponse, answer: unknown) {
  if (answer === res || res.headersSent || res.writableEnded) return;
  const { status, body, headers } =
    answer && typeof answer === "object" && REPLY in answer
      ? (answer as Reply)
      : { status: 200, body: answer ?? {}, headers: {} };
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(text);
}

/** Starts a board on a free port. `answer` may be async. */
export async function fakeBoard(answer: Answer = () => undefined) {
  const calls: Asked[] = [];
  const writes: { method: string; url: string; body: unknown }[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", async () => {
      let body: unknown = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      const asked: Asked = {
        method: req.method ?? "",
        url: req.url ?? "",
        body,
        raw,
        headers: req.headers,
      };
      calls.push(asked);
      if (asked.method !== "GET") writes.push({ method: asked.method, url: asked.url, body });
      let said = await answer(asked, res);
      if (said === undefined && asked.url === "/api/agent/me") said = AGENT_ME;
      send(res, said);
    });
  });
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, calls, writes, server };
}

export type RunOptions = {
  env?: Record<string, string | undefined>;
  script?: string;
  cwd?: string;
  input?: string;
  /** Kills the child after so many milliseconds, for a run that might hang. */
  killAfter?: number;
};

/** Starts `board.mjs` against `url`, and kills it when the test ends. */
export function startBoard(url: string, args: string[], options: RunOptions = {}) {
  const child: ChildProcess = spawn(process.execPath, [options.script ?? BOARD_MJS, ...args], {
    cwd: options.cwd,
    env: { ...process.env, USHABTI_URL: url, USHABTI_TOKEN: "ush_test", ...options.env },
  });
  onTestFinished(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  });
  let out = "";
  let err = "";
  child.stdout!.on("data", (chunk) => (out += chunk));
  child.stderr!.on("data", (chunk) => (err += chunk));
  if (options.input !== undefined) child.stdin!.end(options.input);
  const timer = options.killAfter
    ? setTimeout(() => child.kill("SIGKILL"), options.killAfter)
    : undefined;
  const closed = new Promise<number | null>((done) =>
    child.on("close", (code) => {
      clearTimeout(timer);
      done(code);
    }),
  );
  return {
    child,
    closed,
    out: () => out,
    err: () => err,
    /** The two streams as one, in no promised order. */
    output: () => out + err,
  };
}

/** Runs `board.mjs` to its end. */
export async function runBoard(url: string, args: string[], options: RunOptions = {}) {
  const run = startBoard(url, args, options);
  const code = await run.closed;
  return { code, out: run.out(), err: run.err() };
}
