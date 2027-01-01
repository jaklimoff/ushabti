#!/usr/bin/env node
// @ts-check
/**
 * The Ushabti board, as commands. Every call an agent needs, with the property
 * and option lookups done for it, so nothing has to hardcode an id.
 *
 *   USHABTI_TOKEN=ush_…  node board.mjs <command> [options]
 *
 * An agent token (ush_) opens one project. A personal token (ushp_) acts as
 * its person on every project they are in, and cannot hold a run.
 *
 * `node board.mjs help` prints the list.
 */

/**
 * The shapes this client reads, from the server's own types. They are
 * comments: nothing of the repository is imported when the file runs, and a
 * field the server renames fails `npm run typecheck` (tsconfig.agent.json).
 *
 * @typedef {import("../../../src/lib/types").AgentMeDTO} AgentMe
 * @typedef {import("../../../src/lib/types").BoardAnswer} BoardAnswer
 * @typedef {import("../../../src/lib/types").TaskDetailDTO & { following: boolean }} TaskDetail
 * @typedef {import("../../../src/lib/types").AgentRunDetailDTO} RunDetail
 * @typedef {import("../../../src/lib/types").ActivityFeedEntryDTO} FeedEntry
 * @typedef {import("../../../src/lib/queue").QueueDTO} Queue
 * @typedef {import("../../../src/lib/queue").QueueTaskDTO["run"]} QueueRun
 * @typedef {{ entries: FeedEntry[]; now: string }} Feed
 * @typedef {{ run: RunDetail }} RunAnswer
 * @typedef {import("../../../src/lib/types").RunReportDTO} Reported
 * @typedef {{ run: RunDetail; rules: { text: string; hash: string } }} Claimed
 * @typedef {{ task: TaskDetail }} TaskAnswer
 *
 * Who the token is. A personal token answers it from its account and its
 * projects, with no switches of an agent's.
 * @typedef {{
 *   agent: Pick<AgentMe["agent"], "id" | "name">;
 *   person?: true;
 *   project: Omit<AgentMe["project"], "off"> & { off?: AgentMe["project"]["off"] };
 * }} Me
 * @typedef {BoardAnswer & { me: Me }} Board
 */

import { execFile, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = (process.env.USHABTI_URL ?? "http://localhost:3000").replace(/\/$/, "");
const TOKEN = process.env.USHABTI_TOKEN;
const SELF = fileURLToPath(import.meta.url);
const SKILL_DIR = dirname(SELF);

/** The start of the file's SHA-256: nothing to bump by hand. */
const versionOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 12);

/* Read at the start, because `update` can change the file under a watcher
   while the code that runs stays the old one. Null when there is no file, as
   when the code came in on stdin. */
const RUNNING = (() => {
  try {
    return versionOf(readFileSync(SELF, "utf8"));
  } catch {
    return null;
  }
})();

/* ------------------------------------------------------------------ */
/* The wire                                                            */
/* ------------------------------------------------------------------ */

/**
 * One call. It throws on a bad answer, with the status on the error, so that
 * the watcher can live through one. A command uses `call`, which exits.
 *
 * A read that loses its connection is sent once more. Node's fetch speaks
 * HTTP/2 to a proxy that offers it, and it drops a stream that is still
 * arriving when the proxy says it will close the connection, so a call can
 * fail with "terminated" although the server answered. A write is never sent
 * twice: it may have landed, and a second comment or a second finish is worse
 * than an error that says so.
 */
async function request(method, path, payload, { repeatable = method === "GET" } = {}) {
  const send = () => requestDropped(method, path, payload);
  for (let tries = 0; ; tries++) {
    try {
      return await (repeatable ? overRestart(send) : send());
    } catch (err) {
      const wait = busyFor(err);
      if (!repeatable || wait === null || tries >= BUSY_TRIES) throw err;
      await sleep(wait);
    }
  }
}

async function requestDropped(method, path, payload) {
  try {
    return await requestOnce(method, path, payload);
  } catch (err) {
    if (method !== "GET" || !connectionDropped(err)) throw err;
    await sleep(200);
    return await requestOnce(method, path, payload);
  }
}

/**
 * A busy board answers 503 with `Retry-After`, and a call that may be sent
 * again waits that long and asks again, twice at most. Only a read and a
 * write that carries its base may: a busy commit can still have landed, and
 * the base is what makes the second one refuse rather than land again. A 503
 * with no `Retry-After` is a board stopping or not set up, and a 429 is a
 * wrong token, so neither is asked again.
 */
const BUSY_TRIES = 2;

function busyFor(err) {
  if (err?.status !== 503 || err.retryAfter == null) return null;
  const seconds = Number(err.retryAfter);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.min(seconds, 30) * 1000;
}

/**
 * A release stops the old server before the new one starts, and for those
 * seconds the proxy answers 502 or 503 in its own words. A call that may be
 * sent again waits them out here, this long in all. Nothing waits once the
 * process was told to stop: whoever stops it kills it soon after.
 */
const RESTART_MS = Number(process.env.USHABTI_RESTART_WAIT_MS) || 30_000;
const RESTART_PAUSE_MS = Math.min(1_000, RESTART_MS / 10);
let leavingNow = false;

/** @template T @param {() => Promise<T>} send @returns {Promise<T>} */
async function overRestart(send) {
  let until = 0;
  for (;;) {
    try {
      return await send();
    } catch (err) {
      until ||= Date.now() + RESTART_MS;
      if (!err.restarting || leavingNow || Date.now() + RESTART_PAUSE_MS > until) throw err;
      await sleep(RESTART_PAUSE_MS);
      if (leavingNow) throw err;
    }
  }
}

/**
 * The connection closed under the call: after the answer began
 * ("terminated"), or on a connection that was already going away. A refused
 * connection or an unknown host is not one of them. The board is not there,
 * and asking again at once changes nothing.
 */
const DROPPED = ["UND_ERR_SOCKET", "UND_ERR_CLOSED", "ECONNRESET", "EPIPE"];

function connectionDropped(err) {
  if (err?.status) return false;
  if (err?.timedOut || err?.message === "terminated") return true;
  return DROPPED.includes(err?.cause?.code) || DROPPED.includes(err?.code);
}

/**
 * Cloudflare Access, oauth2-proxy and every SSO gateway answer a call that
 * carries no browser cookie with a redirect to a login page. Followed, that
 * page arrives as a 200 that is not JSON, and a command crashed on it. So no
 * board request follows a redirect, and an answer the board would never give
 * becomes one marked error. It carries no `status` on purpose: a proxy's 404
 * must not read as a run or a view that is gone.
 *
 * `kind` is "api" (the board answers JSON, refusals too), "stream" (an OK
 * answer is an event stream, a refusal is JSON) or "file" (`update`, which
 * checks what it fetched itself, so only a redirect and a restart count).
 *
 * A 502 or 503 that is not the board's own is marked `restarting` too: the
 * proxy found no server behind it. It keeps the proxy's `Retry-After`, which
 * only the watcher's `persist` reads.
 */
function notTheBoard(res, kind, text) {
  const origin = new URL(BASE).origin;
  if (res.status >= 300 && res.status < 400) {
    let to = null;
    try {
      to = new URL(res.headers.get("location"), BASE + "/");
    } catch {
      to = null;
    }
    // http to https, or a slash added: the same place, so the address is off.
    // A login on the board's own host goes elsewhere, and is a gateway.
    const trim = (p) => p.replace(/\/+$/, "");
    const from = new URL(res.url || BASE);
    if (to && to.hostname === from.hostname && trim(to.pathname).endsWith(trim(from.pathname))) {
      return gateway(
        `The board at ${origin} answered ${res.status} with a redirect to ${to.origin}. Check USHABTI_URL.`,
      );
    }
    return gateway(
      `Something in front of the board at ${origin} answered, not the board: ${res.status}${to ? ` to ${to.host}` : ""}. ${gatewayHint()}`,
    );
  }
  if ((res.status === 502 || res.status === 503) && !isRefusal(text)) {
    const error = gateway(
      `Something in front of the board at ${origin} answered, not the board: ${res.status}. The board may be restarting. ${gatewayHint()}`,
    );
    error.restarting = true;
    error.retryAfter = res.headers.get("retry-after");
    return error;
  }
  if (kind === "file") return null;
  if (kind === "stream" && res.ok) {
    const media = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (media === "text/event-stream") return null;
  } else if (res.status === 204 || isJson(text)) {
    return null;
  }
  return gateway(
    `Something in front of the board at ${origin} answered, not the board: ${res.status}. ${gatewayHint()}`,
  );
}

function isJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The board's own refusal always says why in `error`; a proxy's JSON does not. */
function isRefusal(text) {
  try {
    return typeof JSON.parse(text)?.error === "string";
  } catch {
    return false;
  }
}

/** @typedef {Error & { gateway?: boolean; restarting?: boolean; headers?: boolean; timedOut?: boolean; status?: number; data?: any; retryAfter?: string | null }} WireError */

function gateway(message) {
  const error = /** @type {WireError} */ (new Error(message));
  error.gateway = true;
  return error;
}

/** What a command says when a call failed for any reason but the board's own answer. */
function unreached(err) {
  return err.gateway || err.headers
    ? err.message
    : `The board at ${BASE} did not answer: ${err.message}`;
}

/**
 * A board behind Cloudflare Access, Pomerium or an API-key gateway needs
 * headers of its own on every call. USHABTI_HEADERS_FILE names a file of
 * `Name: value` lines, the format `curl -H @file` reads; USHABTI_HEADERS
 * holds the same text inline, for CI. The file is read on every request, so
 * a watcher picks up a rotated secret without a restart.
 *
 * The values are secrets. They go to the board's own origin and nowhere
 * else, never over plain http off this machine, and no message prints one:
 * Node's own header errors echo the value, so every line is checked here
 * before any fetch sees it.
 */
const REFUSED_HEADERS = new Set(
  [
    "Authorization",
    "Host",
    "Content-Type",
    "Content-Length",
    "Accept",
    "Connection",
    "Keep-Alive",
    "Upgrade",
    "Expect",
    "Transfer-Encoding",
  ].map((name) => name.toLowerCase()),
);
const TOKEN_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HEADER_VALUE = /^[\t\x20-\x7e]+$/;

function headerError(message) {
  const error = /** @type {WireError} */ (new Error(message));
  error.headers = true;
  return error;
}

/** Where the headers come from, or null when neither variable is set. */
function headerSource() {
  const file = process.env.USHABTI_HEADERS_FILE || "";
  const inline = process.env.USHABTI_HEADERS || "";
  if (file && inline) throw headerError("Set USHABTI_HEADERS_FILE or USHABTI_HEADERS, not both.");
  if (inline) return { label: "USHABTI_HEADERS", text: inline };
  if (!file) return null;
  try {
    return { label: file, text: readFileSync(file, "utf8") };
  } catch (err) {
    throw headerError(
      `Cannot read the header file ${file} named by USHABTI_HEADERS_FILE (${err.code ?? "unreadable"}). Nothing was sent.`,
    );
  }
}

/** The headers, checked line by line, as [name, value] pairs. */
function readHeaders() {
  const source = headerSource();
  if (!source) return [];
  const pairs = [];
  const seen = new Set();
  source.text.split("\n").forEach((raw, index) => {
    const line = raw.replace(/\r/g, "");
    if (!line.trim()) return;
    const at = `${source.label} line ${index + 1}`;
    if (line.trimStart().startsWith("#"))
      throw headerError(`${at} starts with #. Remove it: a header file holds no comments.`);
    const colon = line.indexOf(":");
    if (colon < 0) throw headerError(`${at} has no colon. Write it as Name: value.`);
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (!TOKEN_NAME.test(name)) throw headerError(`${at} does not start with a header name.`);
    const key = name.toLowerCase();
    if (REFUSED_HEADERS.has(key))
      throw headerError(`${at}: ${name} is board.mjs's own header, and cannot be set here.`);
    if (seen.has(key)) throw headerError(`${at}: ${name} is given twice.`);
    if (!value) throw headerError(`${at}: ${name} has no value.`);
    if (!HEADER_VALUE.test(value))
      throw headerError(`${at}: the value of ${name} holds a character a header cannot carry.`);
    seen.add(key);
    pairs.push([name, value]);
  });
  return pairs;
}

// The whole dotted form: a name such as 127.evil.com is not this machine.
const isLoopback = (host) =>
  host === "localhost" || host === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);

/**
 * The extra headers for one URL: all of them for the board's own origin, and
 * none for anywhere else, such as the bucket an attachment goes to. Every
 * fetch asks this.
 */
function headersFor(url) {
  const board = new URL(BASE);
  if (new URL(url, BASE + "/").origin !== board.origin) return {};
  const pairs = readHeaders();
  if (!pairs.length) return {};
  if (board.protocol !== "https:" && !isLoopback(board.hostname.toLowerCase()))
    throw headerError(
      `The headers in ${process.env.USHABTI_HEADERS_FILE ? "USHABTI_HEADERS_FILE" : "USHABTI_HEADERS"} go only over https, and ${board.origin} is plain http. Use https, or a board on this machine.`,
    );
  return Object.fromEntries(pairs);
}

/** The end of the gateway sentence: what to set, or what was sent. */
function gatewayHint() {
  let names = [];
  try {
    names = readHeaders().map(([name]) => name);
  } catch {
    names = [];
  }
  if (!names.length) return "If the board sits behind a gateway, set USHABTI_HEADERS_FILE.";
  return `It was sent ${names.join(", ")}: check their values or their expiry.`;
}

/**
 * How long one board request may take, the answer's body included. A socket
 * that died without a word, or a proxy that holds a request open, gives no
 * error, and a watcher left running for days would wait on it for good. A
 * request that times out is treated as a dropped connection: a read is sent
 * once more, a write never. The stream is not one of these: it is open on
 * purpose, and it has its own silence rule.
 */
const REQUEST_MS = Number(process.env.USHABTI_REQUEST_TIMEOUT_MS) || 60_000;

/** @returns {WireError} */
function timedOut() {
  const error = /** @type {WireError} */ (new Error(`no answer in ${REQUEST_MS / 1000}s`));
  error.timedOut = true;
  return error;
}

/** One fetch and its whole body, under the request timeout. */
async function fetchText(url, init) {
  const signal = AbortSignal.timeout(REQUEST_MS);
  try {
    const res = await fetch(url, { ...init, signal });
    return { res, text: await res.text() };
  } catch (err) {
    if (signal.aborted) throw timedOut();
    throw err;
  }
}

/**
 * Every answer of the board names the board.mjs it serves. When that is not
 * this copy, a command says so once, on stderr, so what reads its stdout sees
 * nothing new. A watcher lives through releases, so it says it again for each
 * version. With USHABTI_AUTO_UPDATE=1 the copy is replaced instead.
 *
 * Quiet inside a run, where a new copy halfway would change the tools under
 * the work, and under CI, which pins its copy on purpose.
 */
let boardServes = RUNNING;

function noteVersion(res) {
  const served = res.headers.get("x-ushabti-skill");
  if (!RUNNING || !/^[0-9a-f]{12}$/.test(served ?? "") || served === boardServes) return;
  if (command === "update" || process.env.USHABTI_RUN || process.env.CI) return;
  const watching = command === "watch";
  if (!watching && boardServes !== RUNNING) return;
  boardServes = served;
  if (served === RUNNING) return;

  if (process.env.USHABTI_AUTO_UPDATE === "1") {
    if (watching) updateBeside();
    else process.on("exit", updateAtExit);
    return;
  }
  const path = /^[\w@%+=:,./-]+$/.test(SELF) ? SELF : shellQuote(SELF);
  const again = watching ? "To use the board's, start this watcher again after you run" : "Run";
  console.error(
    `This copy of board.mjs (${RUNNING}) is not the one the board serves (${served}). ${again}: node ${path} update`,
  );
}

/* The automatic update is the command itself, run as a child: one code path,
   and a failure in it cannot touch this process or its exit code. */
const UPDATE_MS = 30_000;
/* It gives up on a restarting board well before that, so it can say why. */
const updateEnv = () => ({ USHABTI_RESTART_WAIT_MS: "10000", ...process.env });

/** At the exit, because `fail` leaves from anywhere and only this sees every end. */
function updateAtExit() {
  // Whoever stops a process kills it soon after: the next command updates.
  if (leavingNow) return;
  const ran = spawnSync(process.execPath, [SELF, "update"], {
    encoding: "utf8",
    timeout: UPDATE_MS,
    env: updateEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  });
  console.error(updateSaid(ran.status === 0, ran.stdout, ran.stderr, ran.error));
}

function updateBeside() {
  const how = { timeout: UPDATE_MS, env: updateEnv() };
  execFile(process.execPath, [SELF, "update"], how, (err, out, said) => {
    const line = updateSaid(!err, out, said, err?.killed ? err : null);
    console.error(err ? line : `${line}. Start this watcher again to use it.`);
  });
}

function updateSaid(worked, out, said, error) {
  if (worked) return out.trim().replace(/\.$/, "");
  const why = said?.trim() || error?.message || `no answer in ${UPDATE_MS / 1000}s`;
  return `This copy of board.mjs could not be updated. ${why}`;
}

async function requestOnce(method, path, payload) {
  if (!TOKEN) fail("Set USHABTI_TOKEN. The owner issues one in Settings -> People, with Connect.");
  const { res, text } = await fetchText(BASE + path, {
    method,
    redirect: "manual",
    headers: {
      ...headersFor(BASE + path),
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const stranger = notTheBoard(res, "api", text);
  if (stranger) throw stranger;
  noteVersion(res);
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const error = /** @type {WireError} */ (new Error(`${res.status}: ${data?.error ?? text}`));
    error.status = res.status;
    error.data = data;
    error.retryAfter = res.headers.get("retry-after");
    throw error;
  }
  return data;
}

async function call(method, path, payload) {
  try {
    return await request(method, path, payload);
  } catch (err) {
    if (err.status === 409) fail(err.message, 9);
    fail(err.status ? err.message : unreached(err));
  }
}

/**
 * The same call, for the heartbeat, which must not die on the first bad
 * answer. A board that cannot be reached for a minute is not a reason to give
 * up: the lease on the server is there for the case where this never recovers.
 * Status 0 means the request itself failed.
 */
async function trySend(method, path, payload) {
  try {
    const { res, text } = await fetchText(BASE + path, {
      method,
      redirect: "manual",
      headers: {
        ...headersFor(BASE + path),
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    // A gateway's 404 is not the run being over: read it as no answer at all.
    if (notTheBoard(res, "api", text)) return 0;
    noteVersion(res);
    return res.status;
  } catch {
    return 0;
  }
}

/**
 * A read that answers null rather than throwing, for the two places that run
 * while the process is being killed. A board that cannot be reached is not a
 * reason to turn a clean exit into a crash.
 */
async function tryRead(path) {
  try {
    return await request("GET", path);
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** One task as its panel reads it. @returns {Promise<TaskDetail>} */
async function readTask(id) {
  return /** @type {TaskAnswer} */ (await call("GET", `/api/tasks/${id}`)).task;
}

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

/* ------------------------------------------------------------------ */
/* Arguments                                                           */
/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2);
const command = argv[0] ?? "help";
const positional = [];
const flags = {};

/**
 * A switch is on or off, so it never reads the next word. Without this list
 * `check USH-14 --done "the item"` gives the item to the flag, and the command
 * then asks for the item it was handed. A person should not have to remember
 * an order.
 */
const SWITCHES = [
  "done",
  "undone",
  "remove",
  "held",
  "free",
  "once",
  "replace",
  "strays",
  "sprint",
];
/* `set --remove` names the value it takes off; `check --remove` is a switch. */
const switches = command === "set" ? SWITCHES.filter((n) => n !== "remove") : SWITCHES;

for (let i = 1; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg.startsWith("--")) {
    const name = arg.slice(2);
    const reads = !switches.includes(name) && argv[i + 1]?.startsWith("--") === false;
    const value = reads ? argv[(i += 1)] : "true";
    if (flags[name] === undefined) flags[name] = value;
    else flags[name] = [].concat(flags[name], value);
  } else {
    positional.push(arg);
  }
}

/**
 * The flags each command reads. A flag a command does not read used to be
 * dropped in silence, so `new --description` made a task with none and
 * `set --remove <url>` wrote the URL over every link. Now it is refused before
 * anything is read or written. `--project` is every command's, because a
 * personal token picks its project by it.
 */
const READS = {
  help: [],
  me: [],
  rules: [],
  props: [],
  prop: ["option"],
  list: ["held", "free"],
  task: [],
  link: ["blocked-by", "blocks"],
  unlink: ["blocked-by", "blocks"],
  parent: [],
  unparent: [],
  new: ["set", "description", "file", "parent"],
  set: ["add", "remove"],
  comment: ["file"],
  attach: ["mime"],
  archive: [],
  restore: [],
  release: ["target", "start"],
  ship: ["rest", "strays", "sprint", "prop"],
  claim: ["goal", "plan", "step"],
  beat: ["every", "for"],
  step: ["say", "log", "index", "for", "plan"],
  check: ["done", "undone", "remove", "rename"],
  "check-rm": [],
  "check-edit": [],
  "check-add": [],
  "check-set": ["done", "undone"],
  describe: ["file", "replace"],
  unmention: [],
  retitle: [],
  rename: [],
  update: [],
  ask: ["file"],
  pause: ["every", "for"],
  finish: ["to", "log", "status"],
  watch: ["run", "on", "goal", "jobs", "timeout", "state", "once", "view"],
};

function refuseStrayFlags() {
  const reads = READS[command];
  if (!reads) return;
  const stray = Object.keys(flags).filter((name) => name !== "project" && !reads.includes(name));
  if (!stray.length) return;
  const said = stray.map((name) => `--${name}`).join(", ");
  const takes = reads.length ? ` It reads ${reads.map((n) => `--${n}`).join(", ")}.` : "";
  fail(`${command} does not read ${said}. Nothing was written.${takes}`);
}

/**
 * A flag that takes a number, checked before anything is written. A word
 * used to become NaN, and `sleep(NaN)` waits a millisecond, so `beat --every
 * abc` beat in a tight loop for an hour.
 */
function numberFlag(name, fallback) {
  const value = flags[name];
  if (value === undefined) return fallback;
  /* A flag with no word after it reads as "true". */
  if (value === "true") fail(`--${name} takes a number: --${name} ${fallback ?? 1}`);
  const n = Array.isArray(value) || String(value).trim() === "" ? NaN : Number(value);
  if (!Number.isFinite(n)) fail(`--${name} takes a number, and "${value}" is not one.`);
  return n;
}

/* The types the board takes by default, by the name a file ends in. Anything
   else is named with --mime, and the board says whether it takes it. */
const MIMES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
};

function mimeOf(name) {
  return MIMES[extname(name).toLowerCase()] ?? null;
}

/* ------------------------------------------------------------------ */
/* Reading the board                                                   */
/* ------------------------------------------------------------------ */

/** @type {Board | null} */
let cache = null;

/** @returns {Promise<Board>} */
async function board() {
  if (cache) return cache;
  /** @type {Me} */
  const me = PERSONAL ? await personalMe() : await call("GET", "/api/agent/me");
  /** @type {BoardAnswer} */
  const data = await call("GET", `/api/projects/${me.project.id}/board`);
  cache = { me, ...data };
  return cache;
}

/**
 * The acts an admin switched off for this agent on this board. The server
 * refuses them whatever the agent was told; saying so up front saves the try.
 */
/** @param {Me} me */
function mayNot(me) {
  const off = me.project.off ?? [];
  return off.length ? `; may not ${off.map((o) => o.words).join(", ")}` : "";
}

/* The prefix is the agent token's too, so the token says what it is. */
const PERSONAL = TOKEN?.startsWith("ushp_") ?? false;

/* The commands about a project rather than a task. */
const PROJECT_COMMANDS = new Set([
  "me",
  "rules",
  "props",
  "prop",
  "list",
  "new",
  "release",
  "ship",
]);

/* The run routes are an agent's. A personal token would get a 403 from the
   first of them, after the board was already read. */
const RUN_COMMANDS = new Set(["claim", "step", "beat", "pause", "ask", "finish", "watch"]);

function needsAgentToken() {
  if (!PERSONAL) return false;
  if (RUN_COMMANDS.has(command)) return true;
  /* A tick from inside a run is the run's report. Outside one it is a
     person ticking their own checklist. */
  const ticks =
    (command === "check" && flags.done !== undefined) ||
    (command === "check-set" && positional[2] === "true");
  return ticks && Boolean(process.env.USHABTI_RUN);
}

/**
 * Who a personal token is, in the shape `/api/agent/me` answers, with the one
 * project this command is about. A task key names its project by its prefix;
 * anything else asks --project, then USHABTI_PROJECT, then the only project.
 */
/** @returns {Promise<Me>} */
async function personalMe() {
  const { user } = await call("GET", "/api/auth/me");
  const { projects } = await call("GET", "/api/projects");
  return { agent: { id: user.id, name: user.name }, person: true, project: pickProject(projects) };
}

function pickProject(projects) {
  const keys = projects.map((p) => p.key).join(", ");
  const byKey = (key) => projects.find((p) => p.key.toUpperCase() === key.toUpperCase());

  const prefix = PROJECT_COMMANDS.has(command)
    ? null
    : /^([A-Z0-9]+)-\d+$/i.exec(String(positional[0] ?? "").trim())?.[1];
  if (prefix)
    return (
      byKey(prefix) ?? fail(`No project ${prefix.toUpperCase()} of yours. You are in: ${keys}`)
    );

  const named = [].concat(flags.project ?? process.env.USHABTI_PROJECT ?? []).at(-1);
  if (named && named !== "true")
    return byKey(named) ?? fail(`No project ${named.toUpperCase()} of yours. You are in: ${keys}`);
  if (projects.length === 1) return projects[0];
  if (!projects.length) fail("This token's person is in no project.");
  fail(`Name a project with --project KEY or USHABTI_PROJECT. You are in: ${keys}`);
}

/**
 * A task by its key (USH-14, or just 14) or by its id.
 *
 * Only the live tasks answer. An archived task keeps its key, so it is found
 * here and then refused by name: claiming one, reporting on one or ticking its
 * checklist would be work on a task nobody can see. Put it back first. The two
 * commands that are about an archived task — `task` and `restore` — ask for it
 * with `archived`.
 */
function findTask(data, wanted, { archived = false } = {}) {
  const term = String(wanted ?? "").trim();
  if (!term) fail("Name a task, by key (USH-14) or by id.");
  const key = /^\d+$/.test(term) ? `${data.project.key}-${term}` : term.toUpperCase();
  const matches = (t) => t.key.toUpperCase() === key || t.id === term;

  const live = data.tasks.find(matches);
  if (live) return live;

  const gone = (data.archived ?? []).find(matches);
  if (gone) {
    if (archived) return gone;
    fail(`${gone.key} is archived. Put it back first: node board.mjs restore ${gone.key}`);
  }
  fail(`No task ${term} on this board.`);
}

/**
 * A checklist item of one task, by its text. The whole text first, then the
 * one item it is part of.
 *
 * It refuses on nothing and on several, and prints the list, exactly as an
 * unknown property does. A tick on the wrong criterion says work is finished
 * that nobody has done, and nothing on the card would say otherwise.
 */
function findItem(task, checklist, wanted) {
  const term = String(wanted).trim().toLowerCase();
  if (!checklist.length) fail(`${task.key} has no checklist items.`);

  const whole = checklist.filter((i) => i.text.trim().toLowerCase() === term);
  const part = whole.length ? whole : checklist.filter((i) => i.text.toLowerCase().includes(term));
  if (part.length === 1) return part[0];

  const lines = (items) => items.map((i) => itemLine(i, checklist.indexOf(i) + 1)).join("\n");
  if (!part.length)
    fail(`No item of ${task.key} matches "${wanted}". It has:\n${lines(checklist)}`);
  fail(`"${wanted}" matches ${part.length} items of ${task.key}:\n${lines(part)}`);
}

/**
 * A checklist item by its number, counted from 1 as `task` prints them. A
 * number past the end is refused with the list, never taken as the last one.
 */
function itemAt(task, checklist, wanted) {
  const n = Number(String(wanted ?? "").trim());
  if (!checklist.length) fail(`${task.key} has no checklist items.`);
  if (Number.isInteger(n) && n >= 1 && n <= checklist.length) return checklist[n - 1];
  const lines = checklist.map((i, at) => itemLine(i, at + 1)).join("\n");
  fail(`${task.key} has no item ${wanted ?? ""}. It has:\n${lines}`);
}

function findProperty(data, wanted) {
  const term = String(wanted ?? "")
    .trim()
    .toLowerCase();
  const property = data.properties.find((p) => p.name.toLowerCase() === term);
  if (!property) {
    fail(
      `No property called "${wanted}". This board has: ${data.properties.map(nameOf).join(", ")}`,
    );
  }
  return property;
}

const nameOf = (row) => row.name;

/** True when an option carries a start, a target, a shipped date or a note. */
const planned = (o) => Boolean(o.startAt || o.targetAt || o.shippedAt || o.note);

/**
 * ` · shown when Type is Bug or No type`, or nothing for a property that
 * always shows. The board sends the rule already read, so a rule that names
 * something gone has already been dropped.
 */
function whenSaid(p, all) {
  const when = p.config?.when;
  const by = when && all.find((q) => q.id === when.propertyId);
  if (!by) return "";
  const names = when.optionIds.map((id) =>
    id === "__none__"
      ? `No ${by.name.toLowerCase()}`
      : (by.options.find((o) => o.id === id)?.name ?? "?"),
  );
  return ` · shown when ${by.name} is ${names.join(" or ")}`;
}

/** `Sprint 4 · 2026-10-01 → 2026-10-14 · shipped 2026-10-13 · the first line of the note` */
function optionLine(o) {
  const parts = [o.name];
  if (o.startAt || o.targetAt) parts.push([o.startAt, "→", o.targetAt].filter(Boolean).join(" "));
  if (o.shippedAt) parts.push(`shipped ${o.shippedAt}`);
  if (o.note) parts.push(o.note.split("\n")[0]);
  return parts.join(" · ");
}

/**
 * Turns what a person would write into what the API stores. This is the reason
 * the file exists: the ids belong to the board, not to the agent.
 */
const TICKED = ["true", "yes", "on", "1"];
const UNTICKED = ["false", "no", "off", "0"];

function coerce(data, property, raw) {
  const text = String(raw ?? "").trim();
  if (text === "" || text.toLowerCase() === "none") {
    return ["multi_select", "link", "relation"].includes(property.type) ? [] : null;
  }

  switch (property.type) {
    /* An iteration is a select whose options always carry dates. */
    case "iteration":
    case "select":
      return optionId(property, text);
    case "multi_select":
      return text.split(",").map((part) => optionId(property, part.trim()));
    /* The server checks each link and drops one it already holds. */
    case "link":
      return text
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
    /* Keys, as a person picks tasks in the panel. An archived task may be
       named, as the panel's search offers it; an unknown key writes nothing. */
    case "relation":
      return [
        ...new Set(
          text
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part) => taskByKey(data, part, property).id),
        ),
      ];
    case "person": {
      const member = data.members.find(
        (m) => m.name.toLowerCase() === text.toLowerCase() || m.id === text,
      );
      if (!member)
        fail(`No member called "${text}". Members: ${data.members.map(nameOf).join(", ")}`);
      return member.id;
    }
    /* A word that is neither is a typo, and reading it as "not ticked" would
       untick a box somebody ticked. */
    case "checkbox": {
      const word = text.toLowerCase();
      if (TICKED.includes(word)) return true;
      if (UNTICKED.includes(word)) return false;
      fail(
        `${property.name} is a checkbox: say ${TICKED.join(", ")} or ${UNTICKED.join(", ")}, and "${text}" is neither. Nothing was written.`,
      );
    }
    /* NaN goes out as null, which the board reads as a clear. */
    case "number": {
      const n = Number(text);
      if (!Number.isFinite(n))
        fail(`${property.name} takes a number, and "${text}" is not one. Nothing was written.`);
      return n;
    }
    default:
      return text;
  }
}

/** One task a Tasks value names, live or archived, by key in any case or by id. */
function taskByKey(data, wanted, property) {
  const key = /^\d+$/.test(wanted) ? `${data.project.key}-${wanted}` : wanted.toUpperCase();
  const matches = (t) => t.key.toUpperCase() === key || t.id === wanted;
  const task = data.tasks.find(matches) ?? (data.archived ?? []).find(matches);
  if (!task) fail(`No task ${key} on this board, so ${property.name} was not changed.`);
  return task;
}

function optionId(property, wanted) {
  const option = property.options.find((o) => o.name.toLowerCase() === wanted.toLowerCase());
  if (!option) {
    fail(
      `"${wanted}" is not an option of ${property.name}. ` +
        `It has: ${property.options.map(nameOf).join(", ")}`,
    );
  }
  return option.id;
}

/** The property `releaseBy` points to. A board with releases off has none. */
function releasesOf(data) {
  const property = data.properties.find((p) => p.id === data.project.releaseBy);
  if (!property) fail("This board has no releases. A person turns them on in Settings.");
  return property;
}

/**
 * The property `ship` ships an option of: the sprints with --sprint, any
 * select whose options carry dates with --prop, and else the releases.
 */
function shipsFrom(data) {
  if (flags.sprint !== undefined && flags.prop !== undefined)
    fail("Say one: --sprint or --prop. Nothing was shipped.");
  if (flags.sprint !== undefined) {
    const property = data.properties.find((p) => p.id === data.project.sprintBy);
    if (!property) fail("This board has no sprints. A person turns them on in Settings.");
    return property;
  }
  if (flags.prop !== undefined) {
    if (flags.prop === "true") fail('Name the property: --prop "Epic"');
    const property = findProperty(data, flags.prop);
    const dated =
      property.type === "iteration" ||
      (property.type === "select" &&
        (property.config?.dated || property.options.some((o) => o.targetAt)));
    if (!dated) fail(`${property.name} carries no dates, so none of its options ships.`);
    return property;
  }
  return releasesOf(data);
}

/**
 * The sprint that is current today, as `currentOptions()` in
 * `src/lib/filters.ts` works it out;
 * `src/lib/__tests__/skill-new-set-ship.test.ts` holds the two together.
 * Only Ship ends a sprint, so the oldest one past its end that
 * nobody shipped is still current. Else the open one holding today, else the
 * first open one after the newest shipped one. Two that hold today are both
 * returned, and the caller asks for a name.
 */
function currentSprints(property, today) {
  const open = property.options.filter((o) => o.targetAt && !o.shippedAt);
  const ended = open.filter((o) => o.targetAt < today);
  if (ended.length) return [ended.reduce((a, b) => (b.targetAt < a.targetAt ? b : a))];
  /* A start nobody wrote is the day after the previous end. */
  const starts = new Map();
  let previous = null;
  for (const o of property.options) {
    if (!o.targetAt) continue;
    starts.set(o.id, o.startAt ?? (previous ? dayAfter(previous) : null));
    previous = o.targetAt;
  }
  const holding = open.filter((o) => (starts.get(o.id) ?? today) <= today && today <= o.targetAt);
  if (holding.length) return holding;
  const dated = property.options
    .map((o, index) => ({ o, index, start: starts.get(o.id) ?? "" }))
    .filter(({ o }) => o.targetAt)
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.index - b.index));
  let newest = -1;
  dated.forEach(({ o }, i) => {
    if (o.shippedAt) newest = i;
  });
  if (newest < 0 || dated[newest].start > today) return [];
  const next = dated.slice(newest + 1).find(({ o }) => !o.shippedAt);
  return next ? [next.o] : [];
}

function dayAfter(day) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** A day flag, checked here so a typo is named before anything is written. */
function dayFlag(name, { required = false } = {}) {
  const value = flags[name];
  if (value === undefined && required) fail(`Say the day: --${name} YYYY-MM-DD`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
    fail(`--${name} must be a day like 2026-11-01.`);
  }
  return value;
}

const dateSpan = (d) => (d.startAt ? `${d.startAt} → ${d.targetAt}` : `due ${d.targetAt}`);

/* ------------------------------------------------------------------ */
/* Printing                                                            */
/* ------------------------------------------------------------------ */

const itemLine = (item, n) => `  ${n ? `${n}. ` : ""}[${item.done ? "x" : " "}] ${item.text}`;

function valueText(data, property, value) {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && !value.length)
  )
    return "";
  if (property.type === "select" || property.type === "iteration")
    return property.options.find((o) => o.id === value)?.name ?? "?";
  if (property.type === "multi_select")
    return value.map((id) => property.options.find((o) => o.id === id)?.name ?? "?").join(",");
  if (property.type === "person") {
    const left = (data.former ?? []).find((f) => f.id === value);
    return data.members.find((m) => m.id === value)?.name ?? (left ? `${left.name} (left)` : "?");
  }
  if (property.type === "checkbox") return value ? property.name : "";
  if (property.type === "link") return value.join(" ");
  if (property.type === "relation") return value.map((id) => taskWord(data, id)).join(", ");
  return String(value);
}

/**
 * A task a Tasks value names, as its key. An archived one says so, because it
 * is off the board; one the board does not carry is gone and reads "?".
 */
function taskWord(data, id) {
  const live = data.tasks.find((t) => t.id === id);
  if (live) return live.key;
  const gone = (data.archived ?? []).find((t) => t.id === id);
  return gone ? `${gone.key} (archived)` : "?";
}

/**
 * One line for a whole list of links, or nothing when there are none.
 *
 * A blocker that is over is still named and said to be over, so an agent can
 * see the chain is clear rather than see it disappear.
 */
function linkLines(head, rows) {
  if (!rows?.length) return;
  const said = rows.map((r) => `${r.key}${r.over ? " (over)" : ""} ${r.title}`).join(", ");
  console.log(`  ${head}: ${said}`);
}

/**
 * Both link verbs. The flag names the direction, because "link A B" does not
 * say which of the two is waiting.
 */
async function linkWork(method) {
  const data = await board();
  const task = findTask(data, positional[0], { archived: true });

  const way = flags["blocked-by"] ? "blocked-by" : flags.blocks ? "blocks" : null;
  const named = way ? flags[way] : null;
  if (!way || named === "true") {
    fail("Say which way: --blocked-by USH-12, or --blocks USH-30.");
  }
  const other = findTask(data, named, { archived: true });

  /* One route writes both: which end of the link this task is on is the only
     difference between them. */
  const waits = way === "blocked-by" ? task : other;
  const blocker = way === "blocked-by" ? other : task;

  if (method === "POST") {
    await call("POST", `/api/tasks/${waits.id}/blockers`, { blockerId: blocker.id });
    console.log(`${waits.key} waits on ${blocker.key}`);
  } else {
    await call("DELETE", `/api/tasks/${waits.id}/blockers/${blocker.id}`);
    console.log(`${waits.key} no longer waits on ${blocker.key}`);
  }
}

/**
 * The groups `list` prints, in the board's order and with the board's names,
 * as `buildColumns()` in the app makes its columns. A task whose value fits
 * no group falls to the last one, so no task is ever left out.
 */
function listGroups(data, group, tasks) {
  const groups = [];
  let key;
  if (group.type === "checkbox") {
    groups.push({ id: "true", name: group.name, tasks: [] });
    groups.push({ id: "false", name: `Not ${group.name.toLowerCase()}`, tasks: [] });
    key = (value) => (value === true ? "true" : "false");
  } else {
    if (group.type === "person") {
      for (const m of data.members) groups.push({ id: m.id, name: m.name, tasks: [] });
      for (const f of data.former ?? []) {
        if (data.members.some((m) => m.id === f.id)) continue;
        groups.push({ id: f.id, name: `${f.name} (left)`, tasks: [] });
      }
      groups.push({ id: null, name: "Unassigned", tasks: [] });
    } else {
      for (const o of group.options) groups.push({ id: o.id, name: o.name, tasks: [] });
      groups.push({ id: null, name: `No ${group.name.toLowerCase()}`, tasks: [] });
    }
    key = (value) => {
      if (Array.isArray(value)) return value.length ? value[0] : null;
      return value === undefined || value === "" ? null : value;
    };
  }
  const byId = new Map(groups.map((g) => [g.id, g]));
  const fallback = byId.get(null) ?? groups[groups.length - 1];
  for (const task of tasks) (byId.get(key(task.values[group.id])) ?? fallback).tasks.push(task);
  return groups;
}

/**
 * The open run on a task, when it is this agent's. After a Take over by
 * another agent the open run is that agent's, and writing to it would only
 * earn a 403: the card is not yours any more, which is exit 9.
 * @param {Board} data @param {{ id: string; key: string }} task @param {string} missing
 */
function ownRun(data, task, missing) {
  const run = data.runs.find((r) => r.taskId === task.id);
  if (!run) fail(missing, 9);
  const mine = /** @type {{ agent?: { id?: string } }} */ (data.me).agent?.id;
  // An older board, or a fake one, may name nobody: then the run is taken as ours.
  if (mine && run.agent?.id && run.agent.id !== mine)
    fail(`${task.key}: the open run is ${run.agent.name}'s now. Stop work, do not re-claim it.`, 9);
  return run;
}

function taskLine(data, task) {
  const run = data.runs.find((r) => r.taskId === task.id);
  const bits = data.properties
    .filter((p) => p.type !== "text" && p.type !== "link")
    .map((p) => valueText(data, p, task.values[p.id]))
    .filter(Boolean);
  const held = run ? `  <- ${run.agent.name}: ${run.step || run.goal || "working"}` : "";
  return `  ${task.key.padEnd(8)} ${task.title}${bits.length ? `   [${bits.join(" · ")}]` : ""}${held}`;
}

/* ------------------------------------------------------------------ */
/* A name written on a task                                            */
/* ------------------------------------------------------------------ */

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Where a name counts as written: `@Ada`, and not inside a longer word.
 *
 * Both sides are guarded, so `bob@Ada.com` is an address and not a mention.
 * A word is letters, marks and digits of any alphabet, `_` and `-`, so
 * `@Яна` does not name Ян. The flags carry `u`, or `\p{L}` reads as `p`.
 * The watcher and `unmention` ask this one function, because a name that
 * wakes an agent and a name the agent can take out again have to be the same
 * name. If they disagree, the agent is woken by something it cannot clear.
 */
const mentionPattern = (name) =>
  `(?<![\\p{L}\\p{M}\\p{N}_-])@${escapeRegExp(name)}(?![\\p{L}\\p{M}\\p{N}_-])`;

/**
 * Who wrote the description as it stands: "me", "someone" or "unknown".
 *
 * The newest description line is not the answer on its own. It can sit past
 * the sixty lines the task carries, and `unmention` writes one in the agent's
 * name while every word is still a person's. So the feed is read back a page
 * at a time, and each of the agent's own edits is asked of its version: an
 * edit that only took the agent's name out wrote nothing, and the line
 * before it decides. A put-back, a line with no version and a feed that runs
 * out before a word was written all answer "unknown". A description no line
 * ever wrote was written with the task, so the "created" line decides.
 */
async function describedBy(task, detail, me) {
  let page = detail.activity ?? [];
  let more = Boolean(detail.activityMore);
  const asked = new Set();
  for (;;) {
    for (const line of page) {
      if (line.kind === "created") return line.actor?.id === me.id ? "me" : "someone";
      if (line.kind !== "description") continue;
      if (line.actor?.id !== me.id) return "someone";
      const versionId = line.data?.versionId;
      // A line with no version is from before versions, or a write that
      // changed nothing; neither says whose the words are.
      if (!versionId || line.data?.restoredFrom) return "unknown";
      // Saves inside ten minutes share one version, asked once.
      if (asked.has(versionId)) continue;
      asked.add(versionId);
      const { version } = await call(
        "GET",
        `/api/tasks/${task.id}/description-versions/${versionId}`,
      );
      const onlyUnmentioned =
        version.before.trim() && version.after === without(version.before, me.name);
      if (!onlyUnmentioned) return "me";
    }
    const last = page.at(-1);
    if (!more || !last) return "unknown";
    ({ activity: page, more } = await call(
      "GET",
      `/api/tasks/${task.id}/activity?before=${last.id}`,
    ));
  }
}

/**
 * The text with one name taken out, and nothing else touched.
 *
 * Only the whitespace the name was sitting in closes up: one space before it,
 * or — when the name opens the line — the punctuation and the one space after
 * it. Every other character is written back exactly as it was, because a
 * description is markdown: an indent is a code block or a nested list, and two
 * spaces at the end of a line are a line break. A tidy-up that rewrites those
 * loses the words a person wrote.
 */
function without(text, name) {
  const source = String(text ?? "");
  let out = "";
  let last = 0;
  for (const found of source.matchAll(new RegExp(mentionPattern(name), "giu"))) {
    const at = found.index;
    let end = at + found[0].length;
    let from = at;
    const lineStart = source.lastIndexOf("\n", at - 1) + 1;
    if (/^[^\S\n]*$/.test(source.slice(lineStart, at))) {
      /* The name opens the line, so the indent is not its space: what follows
         it closes the hole instead. "@Ada, look" is left with "look". */
      if (source[end] === "," || source[end] === ":") end += 1;
      if (source[end] === " " || source[end] === "\t") end += 1;
    } else if (source[at - 1] === " " || source[at - 1] === "\t") {
      // One space, so that the words on either side do not run together.
      from = at - 1;
    }
    out += source.slice(last, from);
    last = end;
  }
  return out + source.slice(last);
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

const commands = {
  async help() {
    console.log(`Ushabti board — ${BASE}

  me                                  who am I, which board
  rules                               the rules of this board, with or without a run
  props                               every property and its options, with their dates
  prop add "<name>" <type> [--option "<name>"]...
                                      add a property, only when the flow needs one.
                                      Deleting one stays a person admin's.
  list [--held] [--free]              the board, grouped by the main view
  task <key>                          one task in full
  new "<title>" [--set "Name=Value"] [--description "<markdown>" | --file <path>]
      [--parent <key>]                create a task, with its description and the
                                      task it is a part of
  set <key> "<Property>" "<Value>"    set one property (names, not ids)
  set <key> "<Link>" "<url>[,<url>]"  replace the links of a Link property
  set <key> "<Link>" --add "<url>"    add one link and keep the others
  set <key> "<Tasks>" "<key>[,<key>]" replace the tasks of a Tasks property; "" clears
  set <key> "<Tasks>" --add "<key>"   add one task and keep the others
  set <key> "<Multi>" --add "<option>" add one option and keep the others
  set <key> "<List>" --remove "<value>"
                                      take one link, task or option out of a Link,
                                      a Tasks or a multi-select property; keep the rest
  comment <key> "<text>"              leave a note
  attach <key> <file> [--mime <type>] upload a file and print its Markdown line
  archive <key>                       take it off the board, keep its history
  restore <key>                       put an archived task back
  release "<name>" --target YYYY-MM-DD [--start YYYY-MM-DD]
                                      make a release, or set the dates of the one there
  ship "<release>" --rest next|leave|clear [--strays]
                                      ship a release: archive what is over, and
                                      move the rest on, leave it, or clear it.
                                      --strays also takes what is over in no release.
  ship ["<sprint>"] --sprint --rest next|leave|clear
                                      close a sprint; with no name, the current one.
  ship "<option>" --prop "<Property>" --rest next|leave|clear
                                      ship an option of any dated select.
                                      Ship only when a person or your program says so.
  link <key> --blocked-by <key>       say what a task waits on
  link <key> --blocks <key>           say what waits on it
  unlink <key> --blocked-by <key>     take the link away again
  parent <key> <key>                  make the first task part of the second
  unparent <key>                      take a task out of its parent
  claim <key> --goal "<what>" [--plan "a|b|c"] [--step "<now>"]
  beat <key> [--every 120] [--for 60]  say "still here" until the session ends
  step <key> --say "<now>" [--index 2] [--log "<line>"] [--for 45]
  check <key> "<item>" [--done]       add an item, or tick one; --undone unticks
  check <key> "<item>" --remove       remove the item that is wrong or replaced
  check <key> "<item>" --rename "<new words>"
                                      reword an item that says the right thing badly
  check-rm <key> <n>                  the same remove, by the number task prints
  check-edit <key> <n> "<new words>"  the same reword, by the number task prints
  check-add <key> "<item>"            add an item, as check does
  check-set <key> <n> --done true|false
                                      tick or untick item n, as task numbers them
                                      Never remove or reword a check because it is
                                      hard to meet: ask the person instead.
  describe <key> "<markdown>"         write the description, if it is empty or yours
  describe <key> --replace "<markdown>"
                                      write over a person's description. Only for a
                                      rewrite a person said yes to. The old text is
                                      posted as a comment first.
  retitle <key> "<title>"             give the task a title that says what it is
  rename <key> "<title>"              the same as retitle
  unmention <key>                     take your own @Name out of the title and description
  ask <key> "<question>"              ask a person, wait, and end your session
  pause <key> [--for 5]               answer a Pause: stop, wait for Resume, go on
  finish <key> [--status done|failed] [--log "<line>"]
  finish <key> --to "<who>"           hand the task on: the card waits for them

  watch --run "<command>" [--on assigned,mention,created] [--goal "<job>"]
        [--jobs 1] [--timeout 30] [--state <file>] [--once]
        [--view "<name>"]           take only what that view shows; the rest waits
                                      wait for work and start a harness for it

  update                              fetch board.mjs and SKILL.md from this board
                                      and write them over the files beside this one

A long text can come from a file: --file notes.md, or --file - for stdin.
A command refuses a flag it does not take, and a number flag refuses a word,
before anything is written.

Every command needs USHABTI_TOKEN. Set USHABTI_URL if the board is not at
http://localhost:3000, where the production compose serves it.

A line on stderr says when this copy is not the board.mjs the board serves,
and gives the update command. USHABTI_AUTO_UPDATE=1 runs it for you, after the
command. Neither happens inside a run or when CI is set.

A board behind a gateway needs headers of its own. USHABTI_HEADERS_FILE names
a file with one "Name: value" per line, as curl -H @file reads; USHABTI_HEADERS
holds the same text inline, for CI. The file holds a secret: keep it out of
this skill folder and out of any repo. The headers go only to the board's own
address, and only over https or to this machine.

An agent token (ush_) opens one project and can hold a run. A personal token
(ushp_) acts as its person on all their projects: a task key names its
project, and me, props, prop, list, new, release and ship take --project KEY or
USHABTI_PROJECT when there is more than one. claim, beat, step, ask, pause,
finish and watch need an agent token.`);
  },

  async me() {
    const data = await board();
    const who = data.me.person ? `${data.me.agent.name} (personal token)` : data.me.agent.name;
    console.log(
      `${who} on ${data.project.name} (${data.project.key}) at ${BASE}${mayNot(data.me)}`,
    );
    console.log(`${data.tasks.length} tasks, ${data.runs.length} open runs`);
  },

  /* The rules with no claim, for a session that files or refines tasks.
     Only who the token is: the rules need no board. */
  async rules() {
    const me = PERSONAL ? await personalMe() : await call("GET", "/api/agent/me");
    const { rules } = await call("GET", `/api/projects/${me.project.id}/agent-rules`);
    console.log(rulesText(rules) || `${me.project.key} has no rules for its agents.`);
  },

  async props() {
    const data = await board();
    for (const p of data.properties) {
      /* A select whose options carry dates is a Version or a Sprint: one option
         a line, so the dates and the note have room. */
      const when = whenSaid(p, data.properties);
      if (p.options.some(planned)) {
        console.log(`${p.name} (${p.type})${when}`);
        for (const o of p.options) console.log(`  ${optionLine(o)}`);
        continue;
      }
      const options = p.options.length ? `: ${p.options.map(nameOf).join(" | ")}` : "";
      console.log(`${p.name} (${p.type})${options}${when}`);
    }
    console.log(`Members: ${data.members.map(nameOf).join(", ")}`);
  },

  /**
   * Adds a property, as a member does in Settings. Deleting one, and its
   * dates, cadence, conditions and defaults, stay a person admin's.
   */
  async prop() {
    if (positional[0] !== "add") fail('Say what to do: prop add "<name>" <type>');
    const name = String(positional[1] ?? "").trim();
    const type = String(positional[2] ?? "").trim();
    if (!name || !type)
      fail('Name the property and its type: prop add "Area" select --option "API"');
    const data = await board();
    const there = data.properties.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (there) fail(`This board already has ${there.name} (${there.type}).`);
    const options = [].concat(flags.option ?? []).filter((o) => o !== "true");
    const payload = { name, type };
    if (options.length) payload.options = options;
    const { property } = await call(
      "POST",
      `/api/projects/${data.me.project.id}/properties`,
      payload,
    );
    const said = property.options.length ? `: ${property.options.map(nameOf).join(" | ")}` : "";
    console.log(`${property.name} (${property.type}) added${said}`);
  },

  async list() {
    const data = await board();
    /* Only a board and a roadmap group. A list and a timeline keep the
       property they once grouped by but never read it, so the groups below
       come from the main view when it groups, else from the first view that
       does, else from nothing. */
    const grouped = data.views.filter((v) => v.kind === "board" || v.kind === "roadmap");
    const view = grouped.find((v) => v.isDefault) ?? grouped[0];
    const group = data.properties.find((p) => p.id === view?.groupById) ?? null;
    const held = new Set(data.runs.map((r) => r.taskId));

    let tasks = data.tasks;
    if (flags.held) tasks = tasks.filter((t) => held.has(t.id));
    if (flags.free) tasks = tasks.filter((t) => !held.has(t.id));

    if (!group) {
      for (const task of tasks) console.log(taskLine(data, task));
      return;
    }

    for (const column of listGroups(data, group, tasks)) {
      if (!column.tasks.length) continue;
      console.log(`${column.name.toUpperCase()} (${column.tasks.length})`);
      for (const task of column.tasks) console.log(taskLine(data, task));
    }
  },

  async task() {
    const data = await board();
    const task = findTask(data, positional[0], { archived: true });
    const detail = await readTask(task.id);

    console.log(`${task.key}  ${detail.title}`);
    /* A task that is off every board says so before anything else on it is
       read, or the rest reads as a task somebody could pick up. */
    if (detail.archivedAt) {
      console.log(`  ARCHIVED — off every board and list. Put it back: restore ${task.key}`);
    }
    for (const p of data.properties) {
      /* One link to a line, whole, so an agent can read a pull request back. */
      if (p.type === "link") {
        const links = /** @type {string[]} */ (detail.values[p.id] ?? []);
        if (links.length) console.log(`  ${p.name}:`);
        for (const link of links) console.log(`    ${link}`);
        continue;
      }
      const text = valueText(data, p, detail.values[p.id]);
      if (text) console.log(`  ${p.name}: ${text}`);
    }
    /* Before the description, because what a task waits on decides whether
       it can be picked up at all. A blocker that is over is named and said to
       be over, so an agent can see the chain is clear. */
    linkLines("Blocked by", detail.links?.blockedBy);
    linkLines("Blocks", detail.links?.blocks);
    /* The other side of each Tasks property, under the name it reads by
       from here: "Duplicated by" for "Duplicate of". */
    for (const side of detail.pointedBy ?? []) {
      const property = data.properties.find((p) => p.id === side.propertyId);
      if (!property || !side.tasks.length) continue;
      const said = side.tasks
        .map((t) => `${t.key}${t.archived ? " (archived)" : ""} ${t.title}`)
        .join(", ");
      console.log(`  ${property.config?.reverseName?.trim() || property.name}: ${said}`);
    }
    linkLines("Parent", detail.parent ? [detail.parent] : []);
    linkLines("Children", detail.children);
    if (detail.description.trim()) console.log(`\n${detail.description.trim()}\n`);
    detail.checklist.forEach((item, at) => console.log(itemLine(item, at + 1)));
    for (const c of detail.comments) console.log(`  ${c.author?.name ?? "?"}: ${c.body}`);
    if (detail.run) {
      console.log(`  run ${detail.run.id} — ${detail.run.agent.name}, ${detail.run.status}`);
      for (const s of detail.run.steps)
        console.log(`    ${s.state === "done" ? "x" : "-"} ${s.text}`);
    }
    /* The runs that are over, newest first. One line each: the plan and the
       log of one of them are at GET /api/runs/{id}. */
    for (const past of detail.pastRuns ?? []) {
      const ran = Math.round(
        (new Date(past.endedAt).getTime() - new Date(past.startedAt).getTime()) / 60000,
      );
      console.log(
        `  ran ${past.id} — ${past.agent.name}, ${past.status} after ${ran}m: ${past.goal}`,
      );
    }
  },

  /*
   * A link is content, so an agent writes one. The flag names the direction,
   * because "link A B" does not say which of them waits.
   */
  async link() {
    await linkWork("POST");
  },

  async unlink() {
    await linkWork("DELETE");
  },

  /*
   * One level of parts. The first key is the part, the second the whole; a
   * task that has a parent moves to the new one.
   */
  async parent() {
    const data = await board();
    const task = findTask(data, positional[0], { archived: true });
    const whole = findTask(data, positional[1], { archived: true });
    await call("PUT", `/api/tasks/${task.id}/parent`, { parentId: whole.id });
    console.log(`${task.key} is part of ${whole.key}`);
  },

  async unparent() {
    const data = await board();
    const task = findTask(data, positional[0], { archived: true });
    await call("DELETE", `/api/tasks/${task.id}/parent`);
    console.log(`${task.key} is part of no task now`);
  },

  async new() {
    const data = await board();
    const title = positional[0];
    if (!title) fail('Give a title: new "Fix the queue"');

    const values = {};
    for (const pair of [].concat(flags.set ?? [])) {
      const [name, ...rest] = String(pair).split("=");
      const property = findProperty(data, name);
      values[property.id] = coerce(data, property, rest.join("="));
    }

    const payload = { title, values };
    if (flags.description !== undefined && flags.file !== undefined)
      fail("Give the description once: --description or --file, not both.");
    if (flags.description === "true" || flags.file === "true")
      fail('Give the text: --description "<markdown>", or --file notes.md.');
    const description = textArgument(flags.description);
    if (description !== undefined) payload.description = String(description);

    /* The route writes the task with no parent rather than lose it, so a
       parent it would leave out is refused here, before anything is written. */
    let parent = null;
    if (flags.parent !== undefined) {
      if (flags.parent === "true") fail("Name the parent: --parent USH-12");
      parent = findTask(data, flags.parent);
      const above = parent.parentId && data.tasks.find((t) => t.id === parent.parentId);
      if (above)
        fail(
          `${parent.key} is a part of ${above.key}, and a part has no parts. Nothing was written.`,
        );
      payload.parentId = parent.id;
    }

    const { task } = await call("POST", `/api/projects/${data.project.id}/tasks`, payload);
    if (parent && task.parentId !== parent.id) {
      fail(
        `${task.key} created, but not as a part of ${parent.key}: the board left the parent out. ` +
          `Try: node board.mjs parent ${task.key} ${parent.key}`,
      );
    }
    console.log(`${task.key} created${parent ? `, a part of ${parent.key}` : ""}`);
  },

  async set() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const property = findProperty(data, positional[1]);
    if (flags.add !== undefined && flags.remove !== undefined)
      fail("Say one: --add or --remove. Nothing was written.");
    if (flags.remove !== undefined) return takeOff(data, task, property, flags.remove);
    /* A multi-select adds on the server, under the task's lock, so a pick
       made at the same moment is kept. */
    if (flags.add !== undefined && property.type === "multi_select")
      return changeOptions(data, task, property, "add", flags.add);
    let value = coerce(data, property, positional[2]);
    /*
     * --add keeps the links already there. It reads and then writes, and the
     * server holds no lock between the two, so two writers at the same moment
     * can lose one link.
     */
    if (flags.add !== undefined) {
      if (property.type !== "link" && property.type !== "relation")
        /* The first sentence stays word for word: the GitHub step matches it. */
        fail(
          `--add is for a Link property. A Tasks property and a multi-select take it too; ${property.name} is none of them.`,
        );
      const detail = await readTask(task.id);
      value = [
        ...new Set([
          .../** @type {string[]} */ (detail.values[property.id] ?? []),
          ...coerce(data, property, flags.add),
        ]),
      ];
    }
    const saved = await call("PUT", `/api/tasks/${task.id}/values/${property.id}`, { value });
    const stored = saved?.value ?? value;
    console.log(`${task.key}: ${property.name} = ${valueText(data, property, stored) || "empty"}`);
    // A value can hide others, and the server drops what it hides.
    const dropped = (saved?.dropped ?? []).map((d) => d.name);
    if (dropped.length) console.log(`${task.key}: dropped ${dropped.join(", ")} (no longer shown)`);
  },

  async comment() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const body = textArgument(positional[1]);
    if (!body) fail('Give the text: comment USH-14 "the tests pass"');
    await call("POST", `/api/tasks/${task.id}/comments`, { body });
    console.log(`${task.key}: comment left`);
  },

  /**
   * A file is two calls: the board writes a row and hands back the address
   * the file store takes this one file at, and once the bytes are there the board
   * is told so and checks. What it prints is the line to paste into a
   * description or a comment; the link is the board's, so it keeps working.
   */
  async attach() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const file = positional[1];
    if (!file) fail("Give the file: attach USH-14 shot.png");
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch (err) {
      fail(`Cannot read ${file}: ${err.message}`);
    }
    const name = basename(file);
    const mime = typeof flags.mime === "string" ? flags.mime : mimeOf(name);
    if (!mime) fail(`Cannot tell the type of ${name}. Name it: --mime image/png`);

    const upload = await call("POST", `/api/tasks/${task.id}/attachments`, {
      name,
      mime,
      size: bytes.length,
    });
    let put;
    let said;
    /* A path is the board's own, and takes the token. An address that names a
       host never does, the board's host too: a bucket behind it refuses a
       signed URL that comes with a second credential. */
    const onBoard = /^\/(?![/\\])/.test(upload.uploadUrl);
    try {
      const url = onBoard
        ? BASE + upload.uploadUrl
        : new URL(upload.uploadUrl, BASE + "/").toString();
      put = await fetch(url, {
        method: "PUT",
        // A gateway's login page must get neither the file nor the headers.
        redirect: onBoard ? "manual" : "follow",
        headers: {
          ...headersFor(url),
          ...upload.headers,
          ...(onBoard ? { Authorization: `Bearer ${TOKEN}` } : {}),
        },
        body: bytes,
      });
      said = await put.text();
    } catch (err) {
      fail(err.headers ? err.message : `The file store did not answer: ${err.message}`);
    }
    if (onBoard && put.status >= 300 && put.status < 400)
      fail(notTheBoard(put, "file", said).message);
    if (!put.ok) fail(`The file store refused the file: ${put.status} ${said}`);
    const { attachment } = await call("POST", `/api/attachments/${upload.id}/ready`, {});
    console.log(`![${attachment.name.replace(/[[\]]/g, "")}](/api/attachments/${attachment.id})`);
  },

  /**
   * Archiving is how a task that is over goes away. Delete is for a mistake,
   * and an agent does not delete.
   */
  async archive() {
    const data = await board();
    const task = findTask(data, positional[0]);
    await call("POST", `/api/tasks/${task.id}/archive`, {});
    console.log(`${task.key} archived`);
  },

  async restore() {
    const data = await board();
    const task = findTask(data, positional[0], { archived: true });
    await call("DELETE", `/api/tasks/${task.id}/archive`);
    console.log(`${task.key} put back`);
  },

  /**
   * A release is an option of the property `releaseBy` points to, made or
   * dated by name. Run twice, it sets the dates of the one the first run made.
   */
  async release() {
    const data = await board();
    const releases = releasesOf(data);
    const name = String(positional[0] ?? "").trim();
    if (!name) fail('Name the release: release "0.26.0" --target 2026-11-01');
    const dates = { targetAt: dayFlag("target", { required: true }) };
    if (flags.start !== undefined) dates.startAt = dayFlag("start");
    const there = releases.options.find((o) => o.name.toLowerCase() === name.toLowerCase());
    if (there) {
      await call("PATCH", `/api/options/${there.id}`, dates);
      console.log(`${releases.name} ${there.name} dated ${dateSpan(dates)}`);
    } else {
      await call("POST", `/api/properties/${releases.id}/options`, { name, ...dates });
      console.log(`${releases.name} ${name} made, ${dateSpan(dates)}`);
    }
  },

  /**
   * Ships a release, a sprint or an option of any dated select, as the
   * button on its column does. Unship stays a person's: it throws the shipped
   * day away.
   */
  async ship() {
    const data = await board();
    const releases = shipsFrom(data);
    const rest = flags.rest;
    if (!["next", "leave", "clear"].includes(rest)) {
      fail("Say what happens to the rest: --rest next, --rest leave or --rest clear.");
    }
    const asked = String(positional[0] ?? "").trim();
    let id;
    if (asked) {
      id = optionId(releases, asked);
    } else if (releases.type === "iteration") {
      /* No name ships the sprint that is current, the one the board marks. */
      const today = data.today ?? new Date().toISOString().slice(0, 10);
      const now = currentSprints(releases, today);
      if (!now.length) fail(`No ${releases.name} is current on ${today}. Name the one to ship.`);
      if (now.length > 1)
        fail(`${now.map(nameOf).join(" and ")} both hold ${today}. Name the one to ship.`);
      id = now[0].id;
    } else {
      fail(`Name the ${releases.name} to ship: ship "<name>" --rest next`);
    }
    const name = releases.options.find((o) => o.id === id).name;
    const payload = { rest };
    if (flags.strays === "true") payload.strays = true;
    const done = await call("POST", `/api/options/${id}/ship`, payload);
    const parts = [`${done.archived} archived`, `${done.moved} moved`];
    if (done.taken) parts.push(`${done.taken} taken from no release`);
    console.log(`${releases.name} ${name} shipped ${done.shippedAt}: ${parts.join(", ")}`);
  },

  async claim() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const steps = flags.plan
      ? String(flags.plan)
          .split("|")
          .map((s) => s.trim())
      : [];
    /** @type {Claimed} */
    const { run, rules } = await call("POST", `/api/tasks/${task.id}/run`, {
      goal: flags.goal ?? `Work on ${task.key}`,
      step: flags.step ?? steps[0] ?? "",
      steps,
    });
    console.log(`${task.key} claimed. run ${run.id}`);
    console.log(`Now start the heartbeat: node board.mjs beat ${task.key} &`);
    const said = rulesText(rules);
    if (said) console.log(`\n${said}`);
  },

  /**
   * The heartbeat. It says the process is alive between reports, and it says
   * the process is gone when it is killed with the session.
   *
   * A beat never writes the step, the log or anything else a person reads as
   * progress. It only stops the board from calling a busy agent silent while
   * a long build runs.
   *
   * It closes the run when it is stopped, which is the whole point: the usual
   * way an agent dies is a Ctrl-C that reaches this process too. It closes
   * only a run that is still running: one that handed the task on, asked a
   * question or finished has already said its last word, and this process
   * dying afterwards is the ordinary end of a session.
   *
   * It is not a permit to work for ever. After `--for` minutes it exits and
   * leaves the run to the lease on the server, so a heartbeat that outlives
   * its session cannot hold a card open all day.
   */
  async beat() {
    const every = Math.max(15, numberFlag("every", 120)) * 1000;
    const until = Date.now() + Math.max(1, numberFlag("for", 60)) * 60_000;
    const data = await board();
    const task = findTask(data, positional[0]);
    const run = ownRun(data, task, `No open run on ${task.key}. Claim it first.`);

    let leaving = false;
    /*
     * The beat dies with the session, and most of the time that means the
     * agent was killed mid-step: the run is closed here so the card comes
     * back at once. But a session that ended with `finish --to` or with `ask`
     * left the run waiting on purpose, and one that ended with `finish` left
     * nothing open at all. So the run is read once before anything is
     * written, and a run that is no longer running is left exactly as its
     * agent left it.
     */
    const leave = async (why) => {
      if (leaving) return;
      leaving = true;
      leavingNow = true;
      const now = /** @type {RunAnswer | null} */ (await tryRead(`/api/runs/${run.id}`));
      if (now?.run?.status === "running") {
        await trySend("PATCH", `/api/runs/${run.id}`, { status: "lost", log: why });
      }
      process.exit(0);
    };
    process.on("SIGINT", () => void leave("the agent was stopped"));
    process.on("SIGTERM", () => void leave("the agent was stopped"));

    console.log(`beating for ${task.key} every ${every / 1000}s`);
    while (Date.now() < until) {
      await sleep(every);
      if (leaving) return;
      const status = await trySend("PATCH", `/api/runs/${run.id}`, { beat: true });
      // The run ended under us: finished, taken over, or closed by the board.
      if (status === 409 || status === 404) {
        console.log(`${task.key}: the run is over`);
        return;
      }
    }
    console.log(`${task.key}: heartbeat done, the run now rests on its reports`);
  },

  async step() {
    const index = numberFlag("index", undefined);
    const reportFor = numberFlag("for", undefined);
    const data = await board();
    const task = findTask(data, positional[0]);
    // Exit 9 is the answer the server gives too: the card is not yours.
    const run = ownRun(
      data,
      task,
      `No open run on ${task.key}. It was taken over, or never claimed.`,
    );

    const patch = {};
    if (flags.say) patch.step = flags.say;
    if (flags.log) patch.log = flags.log;
    if (index !== undefined) patch.stepIndex = index;
    // `--for` says how long the next word takes. The board stretches the
    // lease that once, so a long build does not read as a dead agent. A beat
    // cannot do this: an agent says it by hand, about the step it starts.
    if (reportFor !== undefined) patch.reportFor = reportFor;
    if (flags.plan)
      patch.steps = String(flags.plan)
        .split("|")
        .map((s) => s.trim());

    const answer = /** @type {Reported} */ (await call("PATCH", `/api/runs/${run.id}`, patch));
    console.log(`control: ${answer.control ?? "none"}`);
    printSaid(task, answer);
  },

  /**
   * One verb for the checklist. `check` with the text adds the item; with
   * `--done` it ticks the item that text names, and `--undone` puts it back.
   * `--remove` and `--rename` find the item the same way, and refuse to guess.
   * A second command for the same noun would be two ways to say one thing.
   */
  async check() {
    const data = await board();
    const task = findTask(data, positional[0]);
    // A term of only spaces trims to nothing, and nothing is inside every
    // item, so it would tick a one-item checklist without being asked.
    const text = positional[1];
    if (!text?.trim()) fail('Give the item: check USH-14 "Retries stop after five tries"');

    const changes = flags.remove !== undefined || flags.rename !== undefined;
    if (!changes && flags.done === undefined && flags.undone === undefined) {
      await call("POST", `/api/tasks/${task.id}/checklist`, { text });
      console.log(`${task.key}: checklist item added`);
      return;
    }

    const { checklist } = await readTask(task.id);
    const item = findItem(task, checklist, text);
    if (flags.remove !== undefined) return removeItem(task, item);
    if (flags.rename !== undefined) return rewordItem(task, item, flags.rename);

    const done = flags.done !== undefined;
    await call("PATCH", `/api/checklist/${item.id}`, { done });
    console.log(`${task.key}:${itemLine({ ...item, done })}`);
  },

  /* The Mnemes copy's names for the same two changes, by number. */
  async "check-rm"() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const { checklist } = await readTask(task.id);
    await removeItem(task, itemAt(task, checklist, positional[1]));
  },

  async "check-edit"() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const { checklist } = await readTask(task.id);
    const item = itemAt(task, checklist, positional[1]);
    await rewordItem(task, item, positional[2]);
  },

  async "check-add"() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const text = positional[1];
    if (!text?.trim()) fail('Give the item: check-add USH-14 "Retries stop after five tries"');
    await call("POST", `/api/tasks/${task.id}/checklist`, { text });
    console.log(`${task.key}: checklist item added`);
  },

  /* `--done` is a switch, so the true or false after it arrives as a word. */
  async "check-set"() {
    const word = positional[2] ?? (flags.undone !== undefined ? "false" : flags.done && "true");
    if (word !== "true" && word !== "false")
      fail("Say --done true or --done false: check-set USH-14 2 --done true");
    const data = await board();
    const task = findTask(data, positional[0]);
    const { checklist } = await readTask(task.id);
    const item = itemAt(task, checklist, positional[1]);
    const done = word === "true";
    await call("PATCH", `/api/checklist/${item.id}`, { done });
    console.log(`${task.key}:${itemLine({ ...item, done })}`);
  },

  /**
   * The description is the one field an agent may not write over. A person
   * who wrote one meant it; an agent that disagrees posts a comment, and the
   * person takes from it what they want. What the agent wrote
   * itself, it may write again.
   *
   * Who wrote it comes from `describedBy()`, which reads the feed back past
   * the first page and asks the description versions what each edit did.
   * When it cannot tell, the agent is refused too: a refusal costs one flag,
   * a wrong write costs a person's words.
   *
   * `--replace` is for a rewrite a person said yes to. The old description
   * goes up as a comment first, where the person sees it next to the work;
   * the description versions keep it too, but only somebody who goes looking
   * finds them. The write names the old text as its base: a person who edits
   * it meanwhile is not written over.
   */
  async describe() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const text = textArgument(positional[1]);
    if (!text) fail('Give the text: describe USH-14 "…", or --file draft.md');

    const detail = await readTask(task.id);
    const old = detail.description;
    if (flags.replace === undefined) {
      const author = old.trim() ? await describedBy(task, detail, data.me.agent) : "me";
      if (author === "someone") {
        fail(
          `${task.key} already has a description that a person wrote. Do not write over it. ` +
            `Post your draft as a comment instead: comment ${task.key} --file draft.md. ` +
            `If a person said yes to your rewrite, use describe ${task.key} --replace.`,
        );
      }
      if (author === "unknown") {
        fail(
          `${task.key}: the board does not say who wrote its description, so it is kept. ` +
            `Post your draft as a comment instead: comment ${task.key} --file draft.md. ` +
            `If a person said yes to your rewrite, use describe ${task.key} --replace.`,
        );
      }
      // A write that changes nothing still leaves a line, with no version to
      // say whose the words are, and the next describe would refuse on it.
      if (text !== old) await call("PATCH", `/api/tasks/${task.id}`, { description: text });
      console.log(`${task.key}: description written`);
      return;
    }

    if (old.trim() && old !== text) {
      await call("POST", `/api/tasks/${task.id}/comments`, {
        body: `The description was replaced. It said:\n\n${old}`,
      });
    }
    try {
      await request("PATCH", `/api/tasks/${task.id}`, { description: text, baseDescription: old });
    } catch (err) {
      if (err.status === 409) {
        fail(
          `${task.key}: the description changed meanwhile, and nothing was written. Read it again with task ${task.key}.`,
          9,
        );
      }
      fail(err.status ? err.message : unreached(err));
    }
    console.log(`${task.key}: description replaced; the old one is in a comment`);
  },

  /**
   * Takes this agent's own name out of the title and the description.
   *
   * A person who writes `@Ada` where the task is born is asking for the work,
   * not labelling the task for ever. Once the work is done the name has
   * nothing left to say, and the next edit of the title would wake the agent
   * again. So the agent may take its own name out — its own, and no other
   * word. It is not `describe`: nothing a person wrote is written over, which
   * is why the rule against that still holds.
   */
  async unmention() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const name = data.me.agent.name;
    const holds = (text) => new RegExp(mentionPattern(name), "iu").test(String(text ?? ""));

    const detail = await readTask(task.id);
    const patch = {};
    // A task must keep a title, so a title that is only the name stays as it is.
    if (holds(detail.title) && without(detail.title, name).trim())
      patch.title = without(detail.title, name);
    if (holds(detail.description)) patch.description = without(detail.description, name);
    if (!Object.keys(patch).length) {
      console.log(`${task.key}: nothing to take out`);
      return;
    }
    await call("PATCH", `/api/tasks/${task.id}`, patch);
    console.log(`${task.key}: @${name} taken out of the ${Object.keys(patch).join(" and the ")}`);
  },

  /**
   * A title that says what the task is. A person writes a title in a hurry,
   * or writes `@Ada fix it` and asks for work without naming it; once the
   * work is understood, the agent writes the title it should have had. The
   * new title replaces the old one whole, and the agent's own @Name never
   * goes back in, or the next edit of the title would wake it again.
   */
  async retitle() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const name = data.me.agent.name;
    const given = String(positional[1] ?? "");
    const title = without(given, name).replace(/\s+/g, " ").trim();
    if (!title) fail('Give the title: retitle USH-14 "Retries stop after five tries"');
    await call("PATCH", `/api/tasks/${task.id}`, { title });
    console.log(`${task.key}: title is now "${title}"`);
  },

  /* The Mnemes copy's name for retitle. */
  async rename() {
    await commands.retitle();
  },

  /**
   * Brings this copy up to date from the board it talks to, so every project
   * runs the board.mjs its board serves. Both files are fetched before either
   * is written, so a failed download leaves both as they were. Both are
   * written beside and then renamed over, so a full disk or a crash leaves no
   * half a file. The name beside carries the process, because two commands
   * that update by themselves can do it at once.
   */
  async update() {
    if (!RUNNING) fail("This board.mjs did not start from a file, so there is no copy to update.");
    const files = ["board.mjs", "SKILL.md"];
    const fresh = {};
    for (const file of files) {
      try {
        const { res, text } = await overRestart(async () => {
          const got = await fetchText(`${BASE}/skill/${file}`, {
            headers: headersFor(`${BASE}/skill/${file}`),
            redirect: "manual",
          });
          const stranger = notTheBoard(got.res, "file", got.text);
          if (stranger) throw stranger;
          return got;
        });
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        fresh[file] = text;
      } catch (err) {
        if (err.gateway) fail(`${err.message} Nothing changed.`);
        fail(`Could not fetch ${BASE}/skill/${file}: ${err.message}. Nothing changed.`);
      }
      if (!fresh[file].trim()) fail(`${BASE}/skill/${file} came back empty. Nothing changed.`);
    }
    if (!fresh["board.mjs"].startsWith("#!/usr/bin/env node"))
      fail(`${BASE}/skill/board.mjs is not board.mjs. Nothing changed.`);

    const had = RUNNING;
    const now = versionOf(fresh["board.mjs"]);
    const beside = (file) => join(SKILL_DIR, `${file}.${process.pid}.new`);
    let written = 0;
    try {
      for (const file of files) writeFileSync(beside(file), fresh[file]);
      // board.mjs last: stopped between the two, the copy still says it is not the board's.
      for (const file of [...files].reverse()) {
        renameSync(beside(file), join(SKILL_DIR, file));
        written += 1;
      }
    } catch (err) {
      for (const file of files) rmSync(beside(file), { force: true });
      const left = written ? "Only SKILL.md changed." : "Nothing changed.";
      fail(`Could not write the files in ${SKILL_DIR}: ${err.message}. ${left}`);
    }
    console.log(
      had === now
        ? `board.mjs ${now} is already the board's. SKILL.md written again.`
        : `board.mjs ${had} -> ${now}, and SKILL.md, from ${BASE}`,
    );
  },

  /**
   * A question the agent cannot answer alone. The question goes up as a
   * comment, where the person answers it, and the run waits: the card says
   * so, and the board does not close a waiting run for silence. The watcher
   * wakes the agent again when a person replies.
   */
  async ask() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const question = textArgument(positional[1]);
    if (!question) fail('Give the question: ask USH-14 "Which service owns the queue?"');
    const run = ownRun(
      data,
      task,
      `No open run on ${task.key}. It was taken over, or never claimed.`,
    );

    await call("POST", `/api/tasks/${task.id}/comments`, { body: question });
    const line = question.replace(/\s+/g, " ").trim();
    const answer = /** @type {Reported} */ (
      await call("PATCH", `/api/runs/${run.id}`, {
        status: "waiting",
        step: line.length > 200 ? `${line.slice(0, 197)}…` : line,
        log: "asked a question",
      })
    );
    console.log(`${task.key}: waiting for an answer. End your session now.`);
    printSaid(task, answer, ENDED);
  },

  /**
   * The answer to a Pause. The board cannot stop a process on another
   * machine, so a person's Pause is a request, and only the agent can say it
   * has stopped. This says it — the report that clears the request — and
   * then waits here for Resume.
   *
   * It waits for `--for` minutes at most, because a harness gives one command
   * a bounded time, and then says to run it again. Running it again reports
   * "still paused", which keeps the lease alive: the board closes a run that
   * has not reported for half an hour, and paused is not dead.
   */
  async pause() {
    const every = Math.max(1, numberFlag("every", 3)) * 1000;
    const minutes = Math.max(1, numberFlag("for", 5));
    const data = await board();
    const task = findTask(data, positional[0]);
    const run = ownRun(
      data,
      task,
      `No open run on ${task.key}. It was taken over, or never claimed.`,
    );

    const first = run.status !== "paused";
    const answer = /** @type {Reported} */ (
      await call(
        "PATCH",
        `/api/runs/${run.id}`,
        first ? { status: "paused", step: "Paused", log: "paused" } : { status: "paused" },
      )
    );
    if (answer.control === "stop") {
      console.log("control: stop");
      printSaid(task, answer);
      return;
    }
    console.log(`${task.key}: paused. Waiting for Resume.`);
    printSaid(task, answer);

    const until = Date.now() + minutes * 60_000;
    while (Date.now() < until) {
      await sleep(every);
      let current;
      try {
        current = /** @type {RunAnswer} */ (await request("GET", `/api/runs/${run.id}`)).run;
      } catch (err) {
        if (err.status === 404) fail(`${task.key}: the run is gone. Stop work.`, 9);
        continue; // the board is away for a moment; the lease is long
      }
      // A person took the card, or the board closed the run. Either way it is not ours.
      if (current.endedAt) fail(`${task.key}: the run is over. Stop work, do not re-claim it.`, 9);
      /* A Stop is not obeyed by this report, which says paused again: it
         only hands over what people wrote during the pause. */
      if (current.control === "stop") {
        const stopped = /** @type {Reported} */ (
          await call("PATCH", `/api/runs/${run.id}`, { status: "paused" })
        );
        console.log("control: stop");
        printSaid(task, stopped);
        return;
      }
      if (current.control === "resume") {
        const resumed = /** @type {Reported} */ (
          await call("PATCH", `/api/runs/${run.id}`, {
            status: "running",
            step: "Resumed",
            log: "resumed",
          })
        );
        console.log(`${task.key}: resumed. control: none`);
        printSaid(task, resumed);
        return;
      }
    }
    console.log(`${task.key}: still paused. Run pause ${task.key} again to keep waiting.`);
  },

  /**
   * The end of a session. Either the work is over, or it is somebody else's.
   *
   * `--to "<who>"` hands the task on. The run does not close: it waits, with
   * the name on the card, so a task between two agents does not read as an
   * idle one. The board leaves a waiting run alone, and the next agent's
   * claim closes this run and starts its own.
   */
  async finish() {
    const data = await board();
    const task = findTask(data, positional[0]);
    const run = ownRun(data, task, `No open run on ${task.key}. Somebody took it over.`);

    /*
     * A hand-over with nobody in it is the very thing this exists to stop: an
     * empty name would close the run and let the card go quiet, and `--to`
     * with the next flag after it reads as the word "true", which would put
     * "Waiting for true" on the board. Neither is worth guessing at.
     */
    if (flags.to !== undefined) {
      const to = String(flags.to).replace(/\s+/g, " ").trim();
      if (!to || to === "true") fail('Give who has the task: finish USH-14 --to "review"');
      const handed = /** @type {Reported} */ (
        await call("PATCH", `/api/runs/${run.id}`, {
          status: "handed_over",
          step: to.slice(0, 200),
          log: flags.log ?? `handed over to ${to}`,
        })
      );
      console.log(`${task.key}: waiting for ${to}. End your session now.`);
      printSaid(task, handed, ENDED);
      return;
    }

    const status = flags.status ?? "done";
    const closed = /** @type {Reported} */ (
      await call("PATCH", `/api/runs/${run.id}`, { status, log: flags.log ?? status })
    );
    console.log(`${task.key}: run ${status}`);
    printSaid(task, closed, ENDED);
  },
};

/**
 * The heading of the words a session's last report brought.
 * @param {string} key
 */
function ENDED(key) {
  return `Written on ${key} before you ended:`;
}

/**
 * What people wrote on the task since the run's last report. The board gives
 * it with the answer to each report, once, and only a person's words. An
 * older board gives none, and then this prints nothing.
 * @param {{ key: string }} task
 * @param {Partial<Reported> | null | undefined} answer
 * @param {(key: string) => string} [heading]
 */
function printSaid(task, answer, heading) {
  const said = Array.isArray(answer?.said) ? answer.said : [];
  if (!said.length) return;
  console.log(
    heading?.(task.key) ?? `New on ${task.key} since your last report. Read it before you go on:`,
  );
  for (const c of said) console.log(`  ${c.author?.name ?? "?"}: ${c.body}`);
  if ((answer?.saidMore ?? 0) > 0 || said.some((c) => c.cut))
    console.log(`The rest is in: task ${task.key}`);
}

async function removeItem(task, item) {
  await call("DELETE", `/api/checklist/${item.id}`);
  console.log(`${task.key}: removed${itemLine(item)}`);
}

/**
 * The words are sent with the words they replace, so an edit a person made in
 * the meantime is not written over. The board then answers with what the item
 * says now, and that is printed for the agent to read again.
 */
async function rewordItem(task, item, words) {
  // `--rename` with nothing after it reads as the word "true".
  if (!words?.trim() || words === "true")
    fail('Give the new words: check-edit USH-14 2 "A failed send retries five times"');
  try {
    await request(
      "PATCH",
      `/api/checklist/${item.id}`,
      { text: words, baseText: item.text },
      { repeatable: true },
    );
  } catch (err) {
    if (err.status === 409 && err.data?.current !== undefined) {
      fail(
        `${task.key}: the item changed meanwhile, and nothing was written. It now says:\n  ${err.data.current}`,
        9,
      );
    }
    fail(err.status ? err.message : unreached(err));
  }
  console.log(`${task.key}: reworded${itemLine({ ...item, text: words })}`);
}

/**
 * `set --remove`: takes values out of a list and keeps the rest. A Tasks
 * value and a multi-select are changed on the server, under the task's lock,
 * one value a call. A Link value has no such route, so it is read and then
 * written, as `--add` is, and two writers at once can lose one link.
 */
async function takeOff(data, task, property, raw) {
  if (raw === "true") fail(`Name what to take off: --remove "<value>". Nothing was written.`);
  if (property.type === "multi_select") return changeOptions(data, task, property, "remove", raw);
  if (property.type === "relation") {
    for (const id of coerce(data, property, raw)) {
      await call("DELETE", `/api/tasks/${task.id}/values/${property.id}/${id}`);
    }
    return saidNow(data, task, property);
  }
  if (property.type !== "link") {
    fail(
      `--remove is for a Link, a Tasks or a multi-select property; ${property.name} is ${property.type}. ` +
        `Nothing was written. To clear it: set ${task.key} "${property.name}" none`,
    );
  }
  const gone = new Set(coerce(data, property, raw));
  const held = /** @type {string[]} */ ((await readTask(task.id)).values[property.id] ?? []);
  const missing = [...gone].filter((link) => !held.includes(link));
  if (missing.length)
    console.log(`${task.key}: ${property.name} did not hold ${missing.join(" ")}`);
  const value = held.filter((link) => !gone.has(link));
  if (value.length !== held.length)
    await call("PUT", `/api/tasks/${task.id}/values/${property.id}`, { value });
  console.log(`${task.key}: ${property.name} = ${valueText(data, property, value) || "empty"}`);
}

/** Adds or takes off options of a multi-select, each on its own, keeping the rest. */
async function changeOptions(data, task, property, change, raw) {
  if (raw === "true") fail(`Name the option: --${change} "<option>". Nothing was written.`);
  const dropped = [];
  for (const optionId of coerce(data, property, raw)) {
    const done = await call("POST", `/api/projects/${data.project.id}/tasks/values`, {
      taskIds: [task.id],
      propertyId: property.id,
      value: optionId,
      change,
    });
    for (const d of done?.dropped ?? []) if (!dropped.includes(d.name)) dropped.push(d.name);
  }
  await saidNow(data, task, property);
  if (dropped.length) console.log(`${task.key}: dropped ${dropped.join(", ")} (no longer shown)`);
}

/* The value as the board holds it after the change, read back. */
async function saidNow(data, task, property) {
  const value = (await readTask(task.id)).values[property.id];
  console.log(`${task.key}: ${property.name} = ${valueText(data, property, value) || "empty"}`);
}

/** A text argument, or the file `--file` names, or stdin for `--file -`. */
function textArgument(inline) {
  if (!flags.file) return inline;
  try {
    return readFileSync(flags.file === "-" ? 0 : flags.file, "utf8");
  } catch (err) {
    fail(`Could not read ${flags.file}: ${err.message}`);
  }
}

/* ------------------------------------------------------------------ */
/* Waiting for work                                                    */
/* ------------------------------------------------------------------ */

/*
 * A harness — Claude Code, Codex, pi, OpenCode — answers a prompt and exits.
 * None of them can sit and wait for a board to call. So this does the waiting,
 * and starts one short harness session per piece of work:
 *
 *   the stream rings  ->  read the feed  ->  claim  ->  run the command
 *
 * The stream is a doorbell and nothing more. What happened is read from the
 * activity feed, after the last line this watcher saw, so a task created
 * while the socket was down still arrives when it comes back.
 *
 * The run is the lock. The watcher claims before the harness starts, so the
 * card shows life within a second, and a second watcher on the same board gets
 * a 409 and leaves the task alone. It then keeps the run honest: it beats while
 * the harness works, stops the harness when a person takes the card over or
 * asks it to stop, and closes whatever the harness leaves open.
 */

const TRIGGERS = ["created", "assigned", "mention"];

/** The two open runs that stopped on purpose. The watcher closes neither. */
const WAITING = new Set(["waiting", "handed_over"]);

const waitingWord = (run) =>
  run.status === "handed_over"
    ? `waiting for ${run.step || "the next agent"}`
    : "waiting for an answer";

const PROMPTS = {
  created: (key) => `A person just created task ${key} on the Ushabti board.`,
  assigned: (key) => `Task ${key} on the Ushabti board was just assigned to you.`,
  /* A name in the title or the description stays there until somebody takes it
     out, so the agent it names is told it may take its own out. A name in a
     comment is a line in a conversation, and is left where it was written. */
  mention: (key, place) =>
    place === "title" || place === "description"
      ? `A person mentioned you in the ${place} of task ${key} on the Ushabti board. ` +
        `When you have done what was asked, you may take your own @Name out of the ` +
        `title or the description. If you refine the task, give it a new title ` +
        `with retitle whatever the old one says.`
      : `A person mentioned you in a comment on task ${key} on the Ushabti board.`,
  reply: (key) =>
    `A person answered the question you asked on task ${key} on the Ushabti board. ` +
    `Read the newest comments before anything else.`,
};

/* What each wake asks for when --goal names nothing. Every key of PROMPTS has
   one, and each stays under the 200 characters the run's goal keeps. The one
   of `reply` is only for a run that asked with an empty goal. */
const JOBS = {
  created:
    "refine the task so that a developer or an agent can start it, and give it a title that says what it is",
  assigned: "do the task as its description and checklist ask",
  mention: "do what the person who mentioned you asks",
  reply: "go on with the task, using the answer",
};

/**
 * The project's rules for its agents, as the claim or `rules` answered them,
 * or "" when the project wrote none. A run reads them once, with its claim.
 */
function rulesText(rules) {
  if (!rules || !rules.text) return "";
  return (
    `The rules of this board (${rules.hash}). Obey them, and read them before you set a property:\n` +
    rules.text
  );
}

function promptFor(event, key, goal, place, rules) {
  const said = rulesText(rules);
  return (
    `${PROMPTS[event](key, place)} Your job: ${goal}. ` +
    `Read ${SKILL_DIR}/SKILL.md first and follow it. ` +
    `The watcher already holds the run on ${key} and beats for it, ` +
    `so do not claim the task and do not start a heartbeat.` +
    (said ? `\n\n${said}` : "")
  );
}

/** Quotes a value for a POSIX shell, so a placeholder is one argument. */
function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

const PLACEHOLDER = /\{(key|id|event|prompt|skill)\}/g;

function fillCommand(template, values) {
  return template.replace(PLACEHOLDER, (_, name) => shellQuote(values[name]));
}

/**
 * The first placeholder that sits inside quotes in a --run template, or null.
 * The watcher quotes each value itself, so quotes around it end that quoting
 * and the shell reads the value: a board's rules would run as commands.
 */
function quotedPlaceholder(template) {
  let quote = null;
  for (let i = 0; i < template.length; i++) {
    const c = template[i];
    if (c === quote) quote = null;
    else if (quote && c === "{") {
      const found = /^\{(key|id|event|prompt|skill)\}/.exec(template.slice(i));
      if (found) return found[0];
    }
    // A backslash escapes the next letter, except inside single quotes.
    else if (c === "\\" && quote !== "'") i++;
    else if (!quote && (c === "'" || c === '"')) quote = c;
  }
  return null;
}

commands.watch = async function watch() {
  const template = flags.run;
  if (!template || template === "true") {
    fail(`Give the command to start: watch --run 'claude -p {prompt}'`);
  }
  /* The quoting of a placeholder is POSIX. In cmd.exe a single quote is a
     letter, so the prompt, which carries the board's rules, would be shell. */
  if (process.platform === "win32") {
    fail("watch needs a POSIX shell to run --run, and Windows has none. Run the watcher in WSL.");
  }
  const quoted = quotedPlaceholder(template);
  if (quoted) {
    const bare = template.replace(/(["'])(\{(?:key|id|event|prompt|skill)\})\1/g, "$2");
    const shown = quotedPlaceholder(bare) ? "claude -p {prompt}" : bare;
    fail(
      `--run puts ${quoted} inside quotes, so the shell would read what it holds. ` +
        `Write it bare, as in: ${shown}. The watcher quotes every placeholder itself.`,
    );
  }
  const triggers = new Set(
    String(flags.on ?? "assigned,mention")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
  );
  for (const t of triggers) {
    if (!TRIGGERS.includes(t)) fail(`--on takes ${TRIGGERS.join(", ")}. "${t}" is not one.`);
  }
  /** The job of one wake: --goal for every event but a reply, or the event's own. */
  const jobFor = (event) => String(flags.goal ?? JOBS[event]);
  const runGoal = (job) => (job.length > 200 ? `${job.slice(0, 197)}…` : job);
  /* An answer goes on with the job of the run that asked, with or without
     --goal: the session is a new one and cannot tell what it was doing, and
     another watcher of this agent may have asked. The run holds its goal cut,
     so this watcher's own is given in full. */
  const replyJob = (asked) => {
    if (!asked) return JOBS.reply;
    const own = String(flags.goal ?? "");
    return asked === runGoal(own).trim() ? own : asked;
  };
  const jobs = Math.max(1, Math.floor(numberFlag("jobs", 1)));
  const timeout = Math.max(1, numberFlag("timeout", 30)) * 60_000;
  const once = flags.once === "true";

  /** @type {AgentMe} */
  let me = await call("GET", "/api/agent/me");
  const projectId = me.project.id;
  const agentId = me.agent.id;

  /* --view names the work this agent may take: a task it is given that the
     view does not show waits until it does. The watcher never reads a rule
     itself; the view's queue is the one answer, so it cannot disagree with
     the screen. */
  let view = null;
  /* The stamp of the archived list the last board read carried. Sent back,
     it spares the server the list while the archive has not moved: nothing
     here reads it, and a long archive is paid on every ring otherwise. */
  let archivedStamp = null;
  if (flags.view !== undefined) {
    const wanted = String(flags.view).trim();
    if (!wanted || wanted === "true") fail(`Give the view: watch --view "Agent queue"`);
    /** @type {BoardAnswer} */
    const read = await call("GET", `/api/projects/${projectId}/board`);
    const { views } = read;
    archivedStamp = read.archivedStamp ?? null;
    const found = views.find((v) => v.name.toLowerCase() === wanted.toLowerCase());
    if (!found) {
      const names = views.map((v) => `"${v.name}"`).join(", ");
      fail(`No view "${wanted}" on ${me.project.name}. The views are: ${names}.`);
    }
    view = { id: found.id, name: found.name };
  }
  let mention = new RegExp(mentionPattern(me.agent.name), "iu");

  /* An admin can rename the agent while this runs. The rename's event names
     the agent, and a stream that was down for it says `ready` again, so the
     name is read again on both, and a mention of the new name wakes this
     watcher without a restart. */
  const rereadMe = async () => {
    const now = /** @type {AgentMe | null} */ (await tryRead("/api/agent/me"));
    if (!now) return say(`could not read my name again, so I keep ${me.agent.name}`);
    if (now.agent.name !== me.agent.name) say(`renamed: I answer to @${now.agent.name} now`);
    me = now;
    mention = new RegExp(mentionPattern(me.agent.name), "iu");
  };
  const renames = (block) => {
    try {
      return JSON.parse(/^data:\s*(.*)$/m.exec(block)?.[1] ?? "{}").renamed === agentId;
    } catch {
      return false;
    }
  };

  /* --- where the feed was left ------------------------------------- */

  const readState = () => {
    if (!flags.state) return null;
    try {
      return JSON.parse(readFileSync(flags.state, "utf8"));
    } catch {
      return null;
    }
  };
  const saveState = () => {
    if (!flags.state) return;
    try {
      // The ids near the cursor go too: the overlap reads them again after a
      // restart, and a task that was already handled must not wake twice.
      // Written beside and renamed over, so a crash mid-write keeps the old file.
      const temporary = `${flags.state}.${process.pid}.new`;
      writeFileSync(
        temporary,
        JSON.stringify({
          projectId,
          agentId,
          cursor,
          seen: seenOrder.slice(-500),
          owed: [...owed.values()],
          work: savedWork(),
          ...(view
            ? { viewId: view.id, held: [...held.values()], aside: [...setAside.values()] }
            : {}),
        }),
      );
      renameSync(temporary, flags.state);
    } catch (err) {
      say(`could not write ${flags.state}: ${err.message}`);
    }
  };

  const saved = readState();
  /* A cursor that is not a moment would throw on every pass, so it is
     dropped, and the watcher starts from now. */
  let savedCursor = saved?.projectId === projectId ? saved.cursor : undefined;
  const savedAt = typeof savedCursor === "string" ? Date.parse(savedCursor) : NaN;
  if (savedCursor != null && !Number.isFinite(savedAt)) {
    say(`${flags.state} holds a cursor that is not a moment, so I start from now`);
    savedCursor = undefined;
  } else if (savedCursor != null) {
    // The feed compares moments as text, so one written another way is put in its form.
    savedCursor = new Date(savedAt).toISOString();
  }
  let cursor =
    savedCursor ??
    /** @type {Feed} */ (await call("GET", `/api/projects/${projectId}/activity`)).now;

  /* Lines are read again across a small overlap, because two writes can
     commit out of the order of their clocks. The ids make that harmless. */
  const OVERLAP_MS = 5_000;
  const seenOrder = saved?.projectId === projectId && Array.isArray(saved.seen) ? saved.seen : [];
  const seen = new Set(seenOrder);
  const remember = (id) => {
    seen.add(id);
    seenOrder.push(id);
    if (seenOrder.length > 5_000) seen.delete(seenOrder.shift());
  };

  /** Lines whose handling failed, by id: { entry, tries, rounds, due }. */
  const OWED_TRIES = 5;
  const owed = new Map();
  if (saved?.projectId === projectId && Array.isArray(saved.owed)) {
    for (const o of saved.owed) {
      if (typeof o?.entry?.id === "string" && !seen.has(o.entry.id))
        owed.set(o.entry.id, {
          entry: o.entry,
          tries: Number(o.tries) || 0,
          rounds: Number(o.rounds) || 0,
          due: 0,
        });
    }
  }

  /* What waits for the view, by task id: { taskId, key, event }. A hold kept
     for another view is not this one's to start. */
  const held = new Map();
  if (view && saved?.projectId === projectId && saved.viewId === view.id) {
    for (const h of Array.isArray(saved.held) ? saved.held : []) {
      if (h?.taskId && (h.event === "created" || h.event === "assigned")) held.set(h.taskId, h);
    }
  }

  /* Under a view, the take reads the view and never a feed line: on every
     pass the watcher takes what the view shows, names it and is free. A task
     it took is set aside until a pass sees it outside the view with no run of
     this agent open, so a task left in the view does not start again in a
     loop. The owner's decision of 2026-12-05. With --state the set is kept
     in the file, with the task's updatedAt as the watcher last saw it while
     no session of it was working, so a restart knows what it worked on. */
  const levels = Boolean(view) && triggers.has("assigned");
  const PASS_MS = Number(process.env.USHABTI_WATCH_PASS_MS) || 300_000;
  /** How often a working run is looked at, and the grace before SIGKILL. */
  const LOOK_MS = Number(process.env.USHABTI_WATCH_LOOK_MS) || 10_000;
  const GRACE_MS = Number(process.env.USHABTI_WATCH_GRACE_MS) || 10_000;
  /** By task id: { taskId, key, runId, runOpen, ended, noted, updatedAt }. */
  const setAside = new Map();
  if (view && saved?.projectId === projectId && saved.viewId === view.id) {
    for (const a of Array.isArray(saved.aside) ? saved.aside : []) {
      if (!a?.taskId) continue;
      setAside.set(a.taskId, {
        taskId: a.taskId,
        key: a.key ?? a.taskId,
        runId: a.runId ?? null,
        runOpen: Boolean(a.runOpen && a.runId),
        ended: a.ended ?? null,
        noted: Boolean(a.noted),
        updatedAt: typeof a.updatedAt === "string" ? a.updatedAt : null,
      });
    }
  }
  /* The first pass after a start frees what changed while the watcher was
     down: it cannot know whether the task left the view meanwhile. */
  let firstPass = true;
  /** A claim refused, by task id: { at, conflict, sawRun }. */
  const refused = new Map();

  /* The work in hand, as the file keeps it: the jobs that wait for a slot,
     the ones whose session runs, and what a person wrote during a run. It is
     the memory of the list this watcher already holds, and decides nothing:
     every one of them is claimed again like any other work. Jobs kept for
     another project or another agent are not this watcher's. Under the view's
     pass an assigned job is never kept: the pass is the one thing that takes
     it. */
  const EVENTS = ["created", "assigned", "mention", "reply"];
  const stamp = (v) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null);
  const savedJobs = [];
  if (saved?.projectId === projectId && saved.agentId === agentId && Array.isArray(saved.work)) {
    for (const w of saved.work) {
      if (typeof w?.taskId !== "string") continue;
      const running = Boolean(w.running && typeof w.runId === "string");
      const kept = (Array.isArray(w.kept) ? w.kept : [])
        .filter((k) => (k?.what === "mention" || k?.what === "assigned") && stamp(k.at))
        .map((k) => ({
          what: k.what,
          place: typeof k.place === "string" ? k.place : null,
          at: k.at,
        }));
      let event = EVENTS.includes(w.event) ? w.event : null;
      if (levels && event === "assigned") {
        if (!running || !kept.length) continue;
        event = null;
      }
      if (!event && !(running && kept.length)) continue;
      // A reply that waits to be claimed anew has no run, only the one that was cut.
      const anew = event === "reply" && typeof w.runId !== "string";
      if (anew && typeof w.cutRun !== "string") continue;
      savedJobs.push({
        taskId: w.taskId,
        key: typeof w.key === "string" ? w.key : w.taskId,
        event,
        place: typeof w.place === "string" ? w.place : null,
        runId: typeof w.runId === "string" ? w.runId : undefined,
        running,
        kept,
        reclaim: anew || Boolean(w.reclaim),
        cutRun: typeof w.cutRun === "string" ? w.cutRun : undefined,
        cutAt: stamp(w.cutAt),
      });
    }
  }

  /* --- the work ------------------------------------------------------ */

  const queue = [];
  const active = new Map();
  /* Jobs from the file whose own run is still open, as after a kill -9: the
     old harness may still be at work, so they wait for that run to end. */
  const parked = new Map();
  /* What a stop cut short, kept for the file once it left `active`. */
  const cut = new Map();
  /* The job from the file whose run a start is reading: in no other list yet,
     so a save meanwhile would forget it. */
  let settling = null;
  let stopping = false;
  let finishedOne = false;

  function say(line) {
    console.log(`[watch] ${line}`);
  }

  /**
   * One wake. A task with a session at work keeps what a person wrote until
   * that run ends. One that waits for a slot stays one job: an assignment
   * turns a mention or a refine into the assigned job.
   * @param {{ at: string; human: boolean }} [heard]
   */
  function wake(taskId, key, event, place, heard) {
    const running = active.get(taskId) ?? parked.get(taskId);
    if (running) return keep(running, event, place, heard);
    if (queue.some((job) => job.taskId === taskId)) return void upgrade(taskId, event);
    say(place ? `${key}: ${event} in the ${place}` : `${key}: ${event}`);
    enqueue({ taskId, key, event, place });
  }

  function upgrade(taskId, event) {
    const waiting = queue.find((job) => job.taskId === taskId);
    if (!waiting || event !== "assigned") return;
    if (waiting.event !== "mention" && waiting.event !== "created") return;
    say(`${waiting.key}: assigned, so the ${waiting.event} that waits is assigned now`);
    waiting.event = "assigned";
    saveState();
  }

  function enqueue(job) {
    if (queue.some((j) => j.taskId === job.taskId)) return void upgrade(job.taskId, job.event);
    queue.push(job);
    saveState();
    pump();
  }

  /* Words heard before the session's command started are not kept: the
     session reads the whole task after that. Only a person's are kept, and
     an assignment only when an assignment did not start the session. */
  /** @param {{ at: string; human: boolean }} [heard] */
  function keep(job, event, place, heard) {
    if (!heard?.human || !job.started) return;
    if (event !== "mention" && event !== "assigned") return;
    if (event === "assigned" && job.event === "assigned") return;
    (job.kept ??= []).push({ what: event, place: place ?? null, at: heard.at });
    say(
      event === "mention"
        ? `${job.key}: mention in the ${place}, kept until this run ends`
        : `${job.key}: assigned, kept until this run ends`,
    );
    saveState();
  }

  /* A run ended: what was kept during it wakes the agent once. A question
     lets it go, because the answer wakes the agent and that session reads
     the comments. A Stop or a Take over lets go of what was written before
     it, or a session that starts seconds later would undo the press. */
  function followUp(job) {
    const kept = job.kept ?? [];
    job.kept = [];
    if (!kept.length) return;
    const { status, endedAt } = job.closedAs ?? {};
    if (status === "waiting") {
      return say(
        `${job.key}: it waits for an answer, so the answer wakes me and not what was kept`,
      );
    }
    let left = kept;
    if (status === "stopped" || status === "taken_over") {
      const end = endedAt ? Date.parse(endedAt) : Infinity;
      left = kept.filter((k) => Date.parse(k.at) > end);
      if (left.length < kept.length) {
        const who = status === "stopped" ? "stopped" : "taken over";
        say(`${job.key}: ${who} by a person, so what was written before that is let go`);
      }
    }
    if (!left.length) return;
    const mentions = left.filter((k) => k.what === "mention");
    const newest = mentions.sort((a, z) => Date.parse(a.at) - Date.parse(z.at)).at(-1);
    const assigned = left.some((k) => k.what === "assigned");
    const event = assigned ? "assigned" : "mention";
    say(`${job.key}: ${event}, kept while the run was on`);
    // An assigned one starts only if the task still names the agent.
    enqueue({
      taskId: job.taskId,
      key: job.key,
      event,
      place: newest?.place ?? null,
      vet: assigned,
    });
  }

  /* A report's answer hands the session what people wrote since the one
     before, so a comment's mention that a report of the still open run came
     after has been read. It wakes no second session. A close is not looked
     at here: a mention it handed over first still wakes the agent once,
     since nobody may have read that answer. Equal moments cannot tell, so
     they keep it. */
  /** @param {RunDetail} run */
  function handedOver(job, run) {
    if (!job.kept?.length || run.endedAt || WAITING.has(run.status)) return;
    const reported = Date.parse(run.updatedAt);
    // The claim stamps the same moment, and a claim hands over nothing.
    if (!(reported > Date.parse(run.startedAt))) return;
    const read = (k) =>
      k.what === "mention" && k.place === "comment" && reported > Date.parse(k.at);
    const left = job.kept.filter((k) => !read(k));
    if (left.length === job.kept.length) return;
    job.kept = left;
    say(`${job.key}: a report handed the comment over, so it wakes nobody`);
    saveState();
  }

  function pump() {
    // With --once, nothing new starts after the first piece of work.
    while (!stopping && !(once && finishedOne) && active.size < jobs && queue.length)
      start(queue.shift());
  }

  function start(job) {
    active.set(job.taskId, job);
    // What the session writes is its own, so the stamp is taken after it.
    const before = setAside.get(job.taskId);
    if (before) before.updatedAt = null;
    void work(job).finally(() => {
      active.delete(job.taskId);
      /* What the run came to, for a task the view's pass set aside: a reply
         resumes the same run, so it counts too. */
      const aside = setAside.get(job.taskId);
      if (aside && job.end && job.runId === aside.runId) Object.assign(aside, job.end);
      if (stopping) {
        // The file keeps it: the next start reads how its run ended.
        if (!job.dropped) cut.set(job.taskId, job);
        return;
      }
      followUp(job);
      // A session that ended by itself leaves the file.
      saveState();
      if (once && finishedOne) return void leave(0);
      if (job.asked) void answered(job);
      pump();
      // A free slot is a reason to look at the view again.
      if (levels) rang();
    });
  }

  /** The work in hand, in the order it came, as the file keeps it. */
  function savedWork() {
    const entries = new Map();
    const add = (job, running) => {
      if (entries.has(job.taskId) || job.dropped) return;
      const kept = job.kept ?? [];
      let event = job.event ?? null;
      if (levels && event === "assigned") {
        if (!running || !kept.length) return;
        event = null;
      }
      entries.set(job.taskId, {
        taskId: job.taskId,
        key: job.key,
        event,
        place: job.place ?? null,
        running,
        runId: running || event === "reply" ? (job.runId ?? null) : null,
        kept,
        ...(job.reclaim ? { reclaim: true } : {}),
        ...(job.cutRun ? { cutRun: job.cutRun, cutAt: job.cutAt ?? null } : {}),
      });
    };
    if (settling) add(settling, true);
    for (const job of parked.values()) add(job, true);
    for (const job of [...active.values(), ...cut.values()]) add(job, Boolean(job.opened));
    for (const job of queue) add(job, false);
    // A stop while a start still reads the first of them keeps the rest.
    for (const job of savedJobs) add(job, job.running);
    return [...entries.values()];
  }

  /* --- a write that must land ------------------------------------- */

  /* A claim or a reply that failed for any reason but a refusal is tried
     again after a pause: one 503 used to forget a mention for good. A 4xx is
     the board's answer, and a gateway's page is not the board, so neither is
     asked again. A proxy's 502 or 503 is a board that restarts, and is. */
  const RETRY_MS = Number(process.env.USHABTI_WATCH_RETRY_MS) || 2_000;
  const TRIES = 6;
  /** @type {() => void} */
  let wakeStopped = () => {};
  const stopped = new Promise((done) => (wakeStopped = () => done(undefined)));
  /** A pause that a stop cuts short. */
  const pause = (ms) => Promise.race([sleep(ms), stopped]);
  /** @param {WireError} err */
  const refusal = (err) =>
    (Boolean(err.gateway) && !err.restarting) ||
    ((err.status ?? 0) >= 400 && (err.status ?? 0) < 500);
  /** @param {WireError} err @param {number} tries */
  const retryIn = (err, tries) => {
    const seconds = err.retryAfter == null || err.retryAfter === "" ? NaN : Number(err.retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60_000);
    return Math.min(RETRY_MS * 2 ** tries, 30_000);
  };

  /**
   * Sends until it lands. After a try whose answer never came, a refusal may
   * be that try having landed: `landed()` then says whether it did.
   * @template T
   * @param {string} key @param {string} what
   * @param {() => Promise<T>} send @param {() => Promise<T | null>} [landed]
   * @returns {Promise<T>}
   */
  async function persist(key, what, send, landed) {
    let unsure = false;
    for (let tries = 0; ; tries++) {
      try {
        return await send();
      } catch (err) {
        if (refusal(err)) {
          const mine = unsure && landed ? await landed().catch(() => null) : null;
          if (mine) return mine;
          throw err;
        }
        if (stopping || tries + 1 >= TRIES) throw err;
        unsure = true;
        const ms = retryIn(err, tries);
        say(`${key}: could not ${what} (${err.message}); trying again in ${ms / 1000}s`);
        await pause(ms);
        if (stopping) {
          // A try whose answer never came may have landed: the caller closes it.
          const mine = landed ? await landed().catch(() => null) : null;
          if (mine) return mine;
          throw err;
        }
      }
    }
  }

  /* What is being claimed or reopened right now. A watcher that is stopping
     waits for it, so a run that lands as it leaves is closed and not left
     open with nobody at work on it. */
  const opening = new Set();
  /** @template T @param {Promise<T>} promise @returns {Promise<T>} */
  const opened = (promise) => {
    const settled = promise.catch(() => {});
    opening.add(settled);
    void settled.finally(() => opening.delete(settled));
    return promise;
  };

  /** A stop closes the run of this answer, so the next start claims anew for it. */
  const cutShort = (job, run) =>
    Object.assign(job, { runId: undefined, reclaim: true, cutRun: run.id, cutAt: run.startedAt });

  /** A run a watcher that is stopping got anyway: closed as lost at once. */
  const letGo = async (runId, job) => {
    const now = await tryRead(`/api/runs/${runId}`);
    if (now?.run?.status !== "running") return;
    // Before the close, whose answer may never come: the next start reads how it went.
    if (job.event === "reply") cutShort(job, now.run);
    await trySend("PATCH", `/api/runs/${runId}`, {
      status: "lost",
      log: "the watcher was stopped as it claimed the task",
    });
  };

  /** @returns {Promise<Claimed>} */
  const claim = (job, goal) => {
    const { taskId, key } = job;
    return opened(
      (async () => {
        const claimed = await persist(
          key,
          "claim it",
          () =>
            request("POST", `/api/tasks/${taskId}/run`, {
              goal: runGoal(goal),
              step: "Starting",
            }),
          // A claim whose answer was lost and that landed: the open run is this agent's.
          async () => {
            /** @type {TaskAnswer} */
            const { task } = await request("GET", `/api/tasks/${taskId}`);
            const run = task.run;
            if (run?.agent?.id !== agentId || run.status !== "running") return null;
            return /** @type {Claimed} */ ({ run, rules: undefined });
          },
        );
        if (stopping) {
          // The next start must not read this run as somebody else's.
          if (job.event === "reply") cutShort(job, claimed.run);
          await letGo(claimed.run.id, job);
          throw new Error("the watcher is stopping");
        }
        return claimed;
      })(),
    );
  };

  /* Wakes a waiting run for its answer. It sends no goal: the run keeps the
     one it was claimed with, which says whose question was answered. */
  /** @returns {Promise<string>} the goal of that run */
  const reopen = (runId, job) =>
    opened(
      (async () => {
        /** @type {Reported} */
        const answer = await persist(
          job.key,
          "say it reads the answer",
          () =>
            request("PATCH", `/api/runs/${runId}`, {
              status: "running",
              step: "Reading the answer",
            }),
          // A wake whose answer was lost and that landed: the run is at work.
          async () => {
            const read = await request("GET", `/api/runs/${runId}`);
            return read.run.status === "running" ? read : null;
          },
        );
        if (stopping) {
          await letGo(runId, job);
          throw new Error("the watcher is stopping");
        }
        return (answer?.run?.goal ?? "").trim();
      })(),
    );

  /* The run that was cut short, which the server keeps with its goal after it
     closed. Sent once a try, so that each retry is said, as a claim's is. */
  const readCut = async (job) => {
    /** @type {RunAnswer} */
    const { run } = await persist(job.key, "read the goal of the run that was cut short", () =>
      requestOnce("GET", `/api/runs/${job.cutRun}`),
    );
    return run;
  };

  async function work(job) {
    if (job.vet) {
      job.vet = false;
      if (!(await vet(job))) return void (job.dropped = true);
    }
    if (stopping) return;
    let runId;
    let goal = jobFor(job.event);
    try {
      if (job.event === "reply" && !job.reclaim) {
        runId = job.runId;
        goal = replyJob(await reopen(runId, job));
      } else if (job.event === "reply") {
        // A reply that was cut short claims anew: its waiting run is over.
        const before = await readCut(job);
        if (stopping) return;
        if (!before.endedAt) {
          // The stop could not close it, so it is woken as a run that waits is.
          runId = before.id;
          goal = replyJob(await reopen(runId, job));
        } else if (before.status !== "lost") {
          // A person ended it before the stop did.
          throw new Error(`its run ended as ${before.status}`);
        } else {
          const asked = (before.goal ?? "").trim();
          const { run, rules } = await claim(job, asked || JOBS.reply);
          runId = run.id;
          job.rules = rules;
          goal = replyJob(asked);
        }
      } else if (job.runId) {
        // The view's pass claimed it already, at the moment it read the view.
        runId = job.runId;
      } else {
        const { run, rules } = await claim(job, goal);
        runId = run.id;
        job.rules = rules;
      }
    } catch (err) {
      // 409: somebody else holds it, or the run closed. Either way, not ours.
      say(`${job.key}: left alone (${err.message})`);
      if (!stopping) job.dropped = true;
      return;
    }
    // A watcher that is stopping starts nothing: its claims are closed as lost.
    if (stopping) return void (await opened(letGo(runId, job)));
    job.runId = runId;
    job.opened = true;
    finishedOne = true;

    const prompt = promptFor(job.event, job.key, goal, job.place, job.rules);
    const command = fillCommand(template, {
      key: job.key,
      id: job.taskId,
      event: job.event,
      prompt,
      skill: SKILL_DIR,
    });

    const child = spawn(command, {
      shell: true,
      // Its own process group, so that stopping it stops the harness under
      // the shell too, and not only the shell.
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        USHABTI_URL: BASE,
        USHABTI_TOKEN: TOKEN,
        USHABTI_TASK: job.key,
        USHABTI_RUN: runId,
        USHABTI_EVENT: job.event,
        // The prompt as data, for a command that would rather not take it
        // through the shell at all.
        USHABTI_PROMPT: prompt,
      },
    });
    job.child = child;
    // From here on, what a person writes is kept until the run ends.
    job.started = true;
    saveState();
    const prefix = (stream, out) => {
      let rest = "";
      stream.on("data", (chunk) => {
        const lines = (rest + chunk).split("\n");
        rest = lines.pop();
        for (const line of lines) out.write(`[${job.key}] ${line}\n`);
      });
      stream.on("end", () => rest && out.write(`[${job.key}] ${rest}\n`));
    };
    prefix(child.stdout, process.stdout);
    prefix(child.stderr, process.stderr);

    const exited = new Promise((done) => {
      child.on("exit", (code, signal) => done({ code, signal }));
      child.on("error", (err) => done({ code: 127, signal: null, error: err }));
    });

    /* While the harness works: a beat every two minutes, and a look at the
       run every ten seconds, so a Take over or a Stop ends the work within
       seconds and not at the harness's next report. */
    /** @type {{ status: string; log?: string; closed?: boolean; endedAt?: string | null } | null} */
    let why = null;
    let beatDue = Date.now() + 120_000;
    const deadline = Date.now() + timeout;
    // A slow look must not overlap the next one: they would race on `why`.
    let looking = false;
    const watcher = setInterval(async () => {
      if (why) return;
      if (Date.now() > deadline) {
        why = { status: "failed", log: `ran past --timeout, so the watcher stopped it` };
        return stop(child);
      }
      if (looking) return;
      looking = true;
      try {
        /** @type {RunAnswer} */
        const { run } = await request("GET", `/api/runs/${runId}`);
        if (run.endedAt) {
          why = { closed: true, status: run.status, endedAt: run.endedAt };
          say(`${job.key}: the run ended (${run.status}), so the harness is stopped`);
          return stop(child);
        }
        if (run.control === "stop") {
          why = { status: "stopped", log: "stopped, as asked" };
          return stop(child);
        }
        handedOver(job, run);
        if (Date.now() > beatDue) {
          beatDue = Date.now() + 120_000;
          await request("PATCH", `/api/runs/${runId}`, { beat: true });
        }
      } catch {
        // The board is away for a moment. The lease is there for longer.
      } finally {
        looking = false;
      }
    }, LOOK_MS);

    const { code, signal, error } = await exited;
    clearInterval(watcher);
    if (error) say(`${job.key}: could not start the command: ${error.message}`);
    // A watcher that is leaving closes its runs itself, as lost.
    if (stopping) return;

    /* Whatever the harness left open, the watcher closes. A run that waits is
       not left open by accident: it asked a person, or it handed the task on,
       and either way it stays until somebody moves it. */
    try {
      if (why?.closed) {
        job.end = { runOpen: false, ended: why.status };
        job.closedAs = { status: why.status, endedAt: why.endedAt ?? null };
        return;
      }
      /** @type {RunAnswer} */
      const { run } = await request("GET", `/api/runs/${runId}`);
      if (run.endedAt || WAITING.has(run.status)) {
        say(`${job.key}: ${run.endedAt ? run.status : waitingWord(run)}`);
        job.end = run.endedAt ? { runOpen: false, ended: run.status } : { runOpen: true };
        job.closedAs = { status: run.status, endedAt: run.endedAt };
        // An answer can come while the session is still ending, and its line was skipped then.
        if (!run.endedAt && run.status === "waiting") job.asked = true;
        return;
      }
      const close =
        why ??
        (code === 0
          ? { status: "done", log: "the session ended without closing the run" }
          : { status: "failed", log: `the session exited with ${signal ?? `code ${code}`}` });
      await request("PATCH", `/api/runs/${runId}`, close);
      job.end = { runOpen: false, ended: close.status };
      // A Stop lets go of what was written before the run ended, by the board's clock.
      const ended = job.kept?.length
        ? /** @type {RunAnswer | null} */ (await tryRead(`/api/runs/${runId}`))?.run?.endedAt
        : null;
      job.closedAs = { status: close.status, endedAt: ended ?? new Date().toISOString() };
      say(`${job.key}: ${close.status}`);
    } catch (err) {
      say(`${job.key}: could not close the run: ${err.message}`);
      job.closedAs = { status: "unknown", endedAt: null };
    }
  }

  /* A harness that ignores SIGTERM would hold its slot for ever, and outlive
     the watcher with the token in its env. So the whole group gets SIGKILL
     once the grace is over. The promise ends when the group is gone. */
  function stop(child) {
    const signal = (name) => {
      try {
        process.kill(-child.pid, name);
        return true;
      } catch (err) {
        // EPERM: a member is there, but not ours to signal.
        return err.code === "EPERM";
      }
    };
    child.stopped ??= (async () => {
      if (!signal("SIGTERM")) return;
      const until = Date.now() + GRACE_MS;
      while (Date.now() < until) {
        await sleep(100);
        if (!signal(0)) return;
      }
      say(`the command did not end ${GRACE_MS / 1000}s after SIGTERM, so it gets SIGKILL`);
      signal("SIGKILL");
      for (let i = 0; i < 20 && signal(0); i++) await sleep(50);
    })();
    return child.stopped;
  }

  /* --- reading what the stream rang about --------------------------- */

  /** @type {BoardAnswer | null} */
  let board = null;
  /** @returns {Promise<BoardAnswer>} */
  const freshBoard = async () => {
    if (board) return board;
    const held = archivedStamp ? `?archivedStamp=${encodeURIComponent(archivedStamp)}` : "";
    board = await request("GET", `/api/projects/${projectId}/board${held}`);
    archivedStamp = board.archivedStamp ?? archivedStamp;
    return board;
  };

  /** @param {BoardAnswer} b @param {string} taskId */
  const assignedToMe = (b, taskId) => {
    const task = b.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    return b.properties.some((p) => p.type === "person" && task.values[p.id] === agentId);
  };

  /* The view's queue, read once per pass like the board: { ids, order }, or
     null when it could not be read this time. A view that is gone stops the
     watcher, because taking everything is the one answer it must not give. */
  /**
   * @typedef {Queue["tasks"][number]} QueueRow
   * @typedef {{ rows: QueueRow[]; byId: Map<string, QueueRow>; order: Map<string, number> }} Shown
   * @typedef {{ assigneeIds: string[]; run: QueueRun; updatedAt: string | null }} Facts
   */
  /** @type {Shown | null} */
  let viewQueue = null;
  /** @returns {Promise<Shown | null>} */
  const freshQueue = async () => {
    if (viewQueue) return viewQueue;
    try {
      /** @type {Queue} */
      const { tasks } = await request("GET", `/api/views/${view.id}/tasks`);
      viewQueue = {
        rows: tasks,
        byId: new Map(tasks.map((t) => [t.id, t])),
        order: new Map(tasks.map((t, i) => [t.id, i])),
      };
      return viewQueue;
    } catch (err) {
      if (err.status === 404) {
        console.error(
          `[watch] the view "${view.name}" was deleted, so I stop rather than take work it does not show.`,
        );
        await leave(1);
      }
      say(`could not read the view "${view.name}": ${err.message}`);
      return null;
    }
  };

  /** One comment per hold, so the person who gave the task knows why it sits. */
  async function tell(hold) {
    try {
      await request("POST", `/api/tasks/${hold.taskId}/comments`, {
        body: `I wait until this task is in the view "${view.name}", then I start on it.`,
      });
      hold.told = true;
    } catch (err) {
      say(`${hold.key}: could not say it waits: ${err.message}`);
    }
  }

  /** A created task: started when the view shows it, held when not. An
      assigned one is the view's pass to start; a line only says, once, that
      it waits for the view. */
  /** @param {{ at: string; human: boolean }} [heard] */
  async function take(taskId, key, event, heard) {
    if (!view) return wake(taskId, key, event, undefined, heard);
    const queue = await freshQueue();
    if (queue?.order.has(taskId)) {
      if (event === "assigned") return;
      held.delete(taskId);
      return wake(taskId, key, event, undefined, heard);
    }
    if (held.has(taskId)) return;
    const hold = { taskId, key, event, told: false };
    held.set(taskId, hold);
    say(`${key}: ${event}, held until it is in the view "${view.name}"`);
    // A queue that could not be read says nothing yet; the next pass decides.
    if (queue) await tell(hold);
  }

  /* On every ring and every `ready`: start what the view now shows, let go
     of what can never start, and tell what waits and was not told yet. */
  async function review() {
    if (!view) return;
    const queue = await freshQueue();
    if (!queue || !held.size) return;
    /* A hold the view shows is judged from its row. The board is read only
       for one it does not show, or for rows from a board too old to name. */
    const rowsName = queue.rows.every((t) => Array.isArray(t.assigneeIds));
    const needsBoard = [...held.values()].some(
      (h) => !queue.order.has(h.taskId) || (h.event === "assigned" && !rowsName),
    );
    const b = needsBoard ? await freshBoard() : null;
    const place = (h) => queue.order.get(h.taskId) ?? Infinity;
    for (const hold of [...held.values()].sort((a, z) => place(a) - place(z))) {
      const row = queue.byId.get(hold.taskId);
      if (row && hold.event === "created") {
        held.delete(hold.taskId);
        wake(hold.taskId, row.key ?? hold.key, hold.event);
        continue;
      }
      if (row) {
        // An assigned hold only remembers who was told; the pass takes it.
        const mine = rowsName ? row.assigneeIds.includes(agentId) : assignedToMe(b, hold.taskId);
        if (!mine) {
          held.delete(hold.taskId);
          say(`${hold.key}: no longer mine, so it no longer waits`);
        }
        continue;
      }
      const task = b.tasks.find((t) => t.id === hold.taskId);
      if (!task) {
        held.delete(hold.taskId);
        say(`${hold.key}: archived or deleted, so it no longer waits`);
      } else if (hold.event === "assigned" && !assignedToMe(b, hold.taskId)) {
        held.delete(hold.taskId);
        say(`${hold.key}: no longer mine, so it no longer waits`);
      } else if (!hold.told) {
        await tell(hold);
      }
    }
  }

  /* Whom each task names and its open run, by task id. A board with the
     queue's own facts answers from the rows; an older one is read once. */
  /** @param {Shown} queue @returns {Promise<Map<string, Facts>>} */
  async function factsOf(queue) {
    /** @type {Map<string, Facts>} */
    const facts = new Map();
    if (queue.rows.every((t) => Array.isArray(t.assigneeIds) && "run" in t)) {
      for (const t of queue.rows)
        facts.set(t.id, { assigneeIds: t.assigneeIds, run: t.run, updatedAt: t.updatedAt ?? null });
      return facts;
    }
    const b = await freshBoard();
    const people = b.properties.filter((p) => p.type === "person");
    const runs = new Map(
      (b.runs ?? []).map((r) => [
        r.taskId,
        { id: r.id, agentId: r.agent?.id ?? /** @type {any} */ (r).agentId, status: r.status },
      ]),
    );
    for (const t of b.tasks) {
      const assigneeIds = people.map((p) => t.values[p.id]).filter((v) => typeof v === "string");
      facts.set(t.id, { assigneeIds, run: runs.get(t.id) ?? null, updatedAt: t.updatedAt ?? null });
    }
    return facts;
  }

  /** Free: no open run, or another agent's hand-over, which a claim closes. */
  /** @param {QueueRun} run */
  const isFree = (run) => !run || (run.status === "handed_over" && run.agentId !== agentId);

  /* The view's pass: lets go of what was seen outside, says once why a task
     left in the view sits, and takes what the view shows, names this agent
     and is free, in the view's order, as many as there are free slots. */
  async function level() {
    if (!levels || stopping) return;
    const shown = await freshQueue();
    if (!shown) return;
    const facts = await factsOf(shown);
    const inside = (id) =>
      shown.order.has(id) && Boolean(facts.get(id)?.assigneeIds.includes(agentId));
    const stampOf = (id) => facts.get(id)?.updatedAt ?? null;

    if (firstPass) {
      firstPass = false;
      for (const aside of [...setAside.values()]) {
        const id = aside.taskId;
        if (active.has(id) || !inside(id) || facts.get(id)?.run?.agentId === agentId) continue;
        const now = stampOf(id);
        if (aside.updatedAt && now && Date.parse(now) > Date.parse(aside.updatedAt)) {
          setAside.delete(id);
          say(`${aside.key}: changed while I was away, so I take it again`);
        }
      }
    }

    for (const aside of [...setAside.values()]) {
      const id = aside.taskId;
      if (active.has(id)) continue;
      // The last stamp seen while no session of this watcher was working.
      if (inside(id) && stampOf(id)) aside.updatedAt = stampOf(id);
      if (aside.runOpen && facts.get(id)?.run?.agentId !== agentId) {
        // The run that was open is not on the task any more, or not known here.
        const now = /** @type {RunAnswer | null} */ (await tryRead(`/api/runs/${aside.runId}`));
        if (now?.run?.endedAt) Object.assign(aside, { runOpen: false, ended: now.run.status });
      }
      if (aside.runOpen) continue;
      if (!inside(id)) {
        setAside.delete(id);
        say(`${aside.key}: left the view, so I take it again when it is back`);
        continue;
      }
      if (aside.ended && !aside.noted) {
        aside.noted = true;
        // A person who took it over knows why it sits.
        if (aside.ended === "taken_over") continue;
        try {
          await request("POST", `/api/tasks/${id}/comments`, {
            body:
              `My run ended and this task is still in the view "${view.name}". ` +
              `I start it again once it has left the view and come back.`,
          });
          // The comment moved updatedAt; the next pass stamps it again.
          aside.updatedAt = null;
        } catch (err) {
          say(`${aside.key}: could not say it stays: ${err.message}`);
        }
      }
    }

    let free = jobs - active.size - queue.length;
    for (const row of shown.rows) {
      if (free <= 0 || stopping) break;
      const id = row.id;
      if (!inside(id) || setAside.has(id) || active.has(id)) continue;
      if (queue.some((job) => job.taskId === id)) continue;
      const run = facts.get(id).run;
      const before = refused.get(id);
      if (!isFree(run)) {
        if (before) before.sawRun = true;
        continue;
      }
      if (before) {
        // A 409 is somebody's run: it is tried again once that run was seen.
        if (Date.now() - before.at < PASS_MS && !(before.conflict && before.sawRun)) continue;
        refused.delete(id);
      }
      /** @type {Claimed} */
      let claimed;
      try {
        claimed = await claim({ taskId: id, key: row.key, event: "assigned" }, jobFor("assigned"));
      } catch (err) {
        say(`${row.key}: left alone (${err.message})`);
        refused.set(id, { at: Date.now(), conflict: err.status === 409, sawRun: false });
        continue;
      }
      held.delete(id);
      setAside.set(id, {
        taskId: id,
        key: row.key,
        runId: claimed.run.id,
        runOpen: true,
        ended: null,
        noted: false,
        updatedAt: null,
      });
      // Written now, so a watcher killed a moment after the claim remembers it.
      saveState();
      say(`${row.key}: assigned`);
      start({
        taskId: id,
        key: row.key,
        event: "assigned",
        runId: claimed.run.id,
        rules: claimed.rules,
      });
      free--;
    }
  }

  /* --- an answer ----------------------------------------------------- */

  /**
   * When this agent's run on the task began to wait for an answer, or null
   * when it does not wait for one. An answer comes after the question. The
   * question is the agent's newest comment, which `ask` writes just before
   * the run waits, so an answer quicker than that wait still counts.
   * @param {TaskDetail} task
   */
  const askedAt = (task) => {
    const run = task.run;
    if (run?.agent?.id !== agentId || run.status !== "waiting") return null;
    const waited = Date.parse(run.updatedAt);
    const own = task.comments
      .filter((c) => c.author?.id === agentId)
      .map((c) => Date.parse(c.createdAt));
    return own.length ? Math.min(waited, Math.max(...own)) : waited;
  };

  /** Two answers while every slot is busy are one session, as a wake is. */
  const replyTo = (taskId, key, runId) => {
    if (stopping || active.has(taskId) || queue.some((job) => job.taskId === taskId)) return;
    queue.push({ taskId, key, event: "reply", runId });
    say(`${key}: reply`);
    saveState();
    pump();
  };

  /* A session ended on a question. An answer that came while it was still
     ending found the task busy and was passed over, so it is looked for now. */
  async function answered(job) {
    try {
      /** @type {TaskAnswer} */
      const { task } = await persist(job.key, "read the task", () =>
        request("GET", `/api/tasks/${job.taskId}`),
      );
      const asked = askedAt(task);
      if (asked === null) return;
      const answer = task.comments.some(
        (c) => c.author?.kind === "human" && Date.parse(c.createdAt) >= asked,
      );
      if (answer) replyTo(job.taskId, job.key, task.run.id);
    } catch (err) {
      say(`${job.key}: could not look for an answer: ${err.message}`);
    }
  }

  /* --- work from before a restart ---------------------------------- */

  /**
   * Read before a job from the file, or an assignment kept during a run,
   * starts: false lets it go, and says why. A read that fails goes on, since
   * the claim is the lock anyway.
   */
  async function vet(job) {
    /** @type {TaskDetail} */
    let task;
    try {
      ({ task } = /** @type {TaskAnswer} */ (await request("GET", `/api/tasks/${job.taskId}`)));
    } catch (err) {
      if (err.status !== 404) return true;
      say(`${job.key}: archived or deleted, so I let it go`);
      return false;
    }
    if (task.archivedAt) {
      say(`${job.key}: archived or deleted, so I let it go`);
      return false;
    }
    if (job.cutRun) {
      const cutAt = job.cutAt ? Date.parse(job.cutAt) : -Infinity;
      const since =
        (task.run && task.run.id !== job.cutRun) ||
        (task.pastRuns ?? []).some((r) => r.id !== job.cutRun && Date.parse(r.startedAt) > cutAt);
      if (since) {
        say(`${job.key}: somebody had a run on it after mine was cut short, so I let it go`);
        return false;
      }
    }
    if (job.event === "assigned") {
      /** @type {BoardAnswer | null} */
      const b = await tryRead(`/api/projects/${projectId}/board`);
      if (b && !assignedToMe(b, job.taskId)) {
        if (!job.place) {
          say(`${job.key}: it no longer names me, so I let it go`);
          return false;
        }
        say(`${job.key}: it no longer names me, so I answer the mention`);
        job.event = "mention";
      }
    }
    if (job.event === "created" && view) {
      /** @type {Queue | null} */
      const shown = await tryRead(`/api/views/${view.id}/tasks`);
      if (shown && !shown.tasks.some((t) => t.id === job.taskId)) {
        const hold = { taskId: job.taskId, key: job.key, event: "created", told: false };
        held.set(job.taskId, hold);
        say(`${job.key}: created, held until it is in the view "${view.name}"`);
        await tell(hold);
        return false;
      }
    }
    return true;
  }

  /* A session the file says was at work. Its run decides: one a clean stop
     closed as lost starts again; one still open is left alone, since the old
     harness may still be at work, and looked at again on each pass; one
     that ended any other way does not start again, and what was kept during
     it is weighed as at the end of any run. The task is read first, because
     that read closes a run that is past its lease. */
  async function settle(job) {
    const letItGo = (why) => {
      settling = null;
      parked.delete(job.taskId);
      say(`${job.key}: ${why}, so I let it go`);
      saveState();
    };
    try {
      const { task } = /** @type {TaskAnswer} */ (await request("GET", `/api/tasks/${job.taskId}`));
      if (task.archivedAt) return letItGo("archived or deleted");
    } catch (err) {
      if (err.status === 404) return letItGo("archived or deleted");
      return park(job);
    }
    /** @type {RunDetail} */
    let run;
    try {
      ({ run } = /** @type {RunAnswer} */ (await request("GET", `/api/runs/${job.runId}`)));
    } catch (err) {
      if (err.status === 404) return letItGo("its run is gone");
      return park(job);
    }
    if (!run.endedAt && !WAITING.has(run.status)) return park(job);
    settling = null;
    parked.delete(job.taskId);
    if (run.endedAt && run.status === "lost" && job.event) {
      say(`${job.key}: my run from before was cut short, so I take it up again`);
      let event = job.event;
      const assigned = job.kept?.some((k) => k.what === "assigned");
      if (assigned && !levels && (event === "mention" || event === "created")) event = "assigned";
      enqueue({
        taskId: job.taskId,
        key: job.key,
        event,
        place: job.place,
        vet: true,
        cutRun: run.id,
        cutAt: run.startedAt,
        reclaim: event === "reply",
      });
      return;
    }
    say(
      `${job.key}: my run from before ${run.endedAt ? `ended (${run.status})` : `is ${waitingWord(run)}`}, so I do not start it again`,
    );
    job.closedAs = { status: run.status, endedAt: run.endedAt };
    followUp(job);
    saveState();
  }

  function park(job) {
    settling = null;
    if (!parked.has(job.taskId)) {
      parked.set(job.taskId, job);
      say(`${job.key}: my run from before is still open, so I leave it alone and look again`);
    }
    saveState();
  }

  /* Before new work, in their old order: what the file kept. */
  async function resume() {
    while (savedJobs.length) {
      if (stopping) return;
      const s = savedJobs.shift();
      const job = {
        taskId: s.taskId,
        key: s.key,
        event: s.event,
        place: s.place,
        kept: s.kept,
        vet: true,
        reclaim: s.reclaim,
        cutRun: s.cutRun,
        cutAt: s.cutAt,
      };
      if (s.running) {
        settling = { ...job, runId: s.runId, started: true };
        await settle(settling);
        continue;
      }
      say(`${s.key}: ${s.event}, from before the restart`);
      enqueue(s.event === "reply" ? { ...job, runId: s.runId } : job);
    }
  }

  /* Once a start: the tasks that name this agent and that nobody works on.
     It names them and starts none: one that is finished but still assigned
     would start again. The board is read before the first pass, and what
     that pass took is left out after it. */
  /** @type {Promise<BoardAnswer | null> | null} */
  let namedRead = null;
  function sayNamed(/** @type {BoardAnswer | null} */ b) {
    // A board that answers only part of the shape names nobody: the line is a hint.
    if (!b || !Array.isArray(b.properties) || !Array.isArray(b.tasks)) return;
    const people = b.properties.filter((p) => p.type === "person");
    const over = b.project?.doneWhen ?? null;
    const open = new Set((b.runs ?? []).map((r) => r.taskId));
    const busy = (id) =>
      active.has(id) || parked.has(id) || held.has(id) || queue.some((j) => j.taskId === id);
    const idle = b.tasks.filter(
      (t) =>
        Boolean(t.values) &&
        people.some((p) => t.values[p.id] === agentId) &&
        !open.has(t.id) &&
        !busy(t.id) &&
        !t.archivedAt &&
        !(over && over.optionIds.includes(/** @type {string} */ (t.values[over.propertyId]))),
    );
    if (!idle.length) return;
    const n = idle.length;
    const keys = idle.slice(0, 10).map((t) => t.key);
    const list = keys.join(", ") + (n > 10 ? ` and ${n - 10} more` : "");
    say(
      `${n} ${n === 1 ? "task names me and nobody works on it" : "tasks name me and nobody works on them"}: ` +
        `${list}. I start one when it is assigned again` +
        `${triggers.has("mention") ? " or somebody mentions me on it" : ""}.`,
    );
  }

  /** @param {FeedEntry} entry */
  async function consider(entry) {
    const actor = entry.actor;
    if (!entry.taskId || !actor || actor.id === agentId) return;
    const key = entry.taskKey ?? entry.taskId;
    /** Only a person's words are kept during a run. */
    const heard = { at: entry.createdAt, human: actor.kind === "human" };

    if (entry.kind === "created") {
      // A task an agent wrote is not a reason for another agent to wake:
      // two watchers would otherwise refine each other's work for ever.
      const byPerson = actor.kind === "human";
      /* A name in the title asks for this agent and not for any agent, so it
         wins over the plain `created` wake: the prompt then says where the
         name is and that the agent may take it out when it is done. */
      if (byPerson && triggers.has("mention") && mention.test(String(entry.data.title ?? "")))
        return wake(entry.taskId, key, "mention", "title", heard);
      if (byPerson && triggers.has("created")) return take(entry.taskId, key, "created", heard);
      if (!triggers.has("assigned")) return;
      /* A newer board names the assignees on the line; an older one does
         not, and then the board is read to find out. */
      const named = Array.isArray(entry.data?.assigneeIds)
        ? entry.data.assigneeIds.includes(agentId)
        : assignedToMe(await freshBoard(), entry.taskId);
      if (named) return take(entry.taskId, key, "assigned", heard);
      return;
    }

    /* A person wrote the name where the task is born. The line says that the
       title or the description changed and never the words, so the task is
       read once and both places are tested: an edit of either can be the one
       that put the name there. An agent's own edit wakes nobody, which is
       what lets an agent take its own name out again. */
    if ((entry.kind === "title" || entry.kind === "description") && triggers.has("mention")) {
      if (actor.kind !== "human") return;
      /** @type {TaskAnswer} */
      const { task } = await request("GET", `/api/tasks/${entry.taskId}`);
      if (mention.test(task.title ?? "")) return wake(entry.taskId, key, "mention", "title", heard);
      if (mention.test(task.description ?? ""))
        return wake(entry.taskId, key, "mention", "description", heard);
      return;
    }

    if (entry.kind === "value" && triggers.has("assigned")) {
      // A value a change hid is taken away, and taking away assigns nobody.
      if (entry.data?.dropped) return;
      /* A newer board says on the line what the property is and whom a
         person value names, so a card dragged across a column reads nothing.
         A line without them comes from an older board, which is asked. */
      if (typeof entry.data?.type === "string") {
        if (entry.data.type !== "person") return;
        if ("personId" in entry.data) {
          if (entry.data.personId === agentId) return take(entry.taskId, key, "assigned", heard);
          return;
        }
      }
      const b = await freshBoard();
      const property = b.properties.find((p) => p.id === entry.data.propertyId);
      if (property?.type !== "person") return;
      const task = b.tasks.find((t) => t.id === entry.taskId);
      if (task?.values[property.id] === agentId) return take(entry.taskId, key, "assigned", heard);
      return;
    }

    /* An edit or a delete of a comment wakes nobody. The words were read when
       they were written, and the line cannot say what the edit changed, so
       waking on it answers the same question twice or starts a second run for
       one mention. */
    if (
      entry.kind === "comment" &&
      (entry.data?.action === "edited" || entry.data?.action === "deleted")
    )
      return;

    if (entry.kind === "comment" && actor.kind === "human") {
      /** @type {TaskAnswer} */
      const { task } = await request("GET", `/api/tasks/${entry.taskId}`);
      const comment = task.comments.find((c) => c.id === entry.data.commentId);
      if (!comment) return;
      const asked = askedAt(task);
      // A session that is still ending reads the answer itself once it has ended.
      if (asked !== null && Date.parse(comment.createdAt) >= asked)
        return replyTo(entry.taskId, key, task.run.id);
      if (triggers.has("mention") && mention.test(comment.body)) {
        /* The comment's own moment, which the run's reports are measured
           against: the line's is taken earlier in the same write. */
        return wake(entry.taskId, key, "mention", "comment", { ...heard, at: comment.createdAt });
      }
    }
  }

  let syncing = null;
  let again = false;
  let idlePass = null;
  let owedPass = null;

  /* A line counts as read once it was handled. One whose task could not be
     read is owed: kept, in the state file too, and tried again on the next
     passes, while the lines after it go on. After OWED_TRIES it is let go,
     so one line that always fails cannot hold the watcher for ever. */
  /* A try counts only when the board answered it: a board that cannot be
     reached, as during a deploy, spends nothing, however long it is away.
     A 4xx will never change, so it lets the line go at once. And the tries
     back off as a claim's do, so five of them span about a minute. */
  async function handle(entry, before = { tries: 0, rounds: 0 }) {
    const what = entry.taskKey ?? "a task";
    try {
      await consider(entry);
    } catch (err) {
      const answered = typeof err.status === "number";
      const tries = before.tries + (answered ? 1 : 0);
      if (answered && refusal(err)) {
        say(`could not read ${what}, and never will (${err.message}), so I let it go`);
      } else if (tries < OWED_TRIES) {
        const rounds = before.rounds + 1;
        const due = Date.now() + Math.min(RETRY_MS * 2 ** (rounds - 1), 30_000);
        owed.set(entry.id, { entry, tries, rounds, due });
        say(`could not read ${what}: ${err.message}; I try again`);
        return;
      } else {
        say(`could not read ${what} ${OWED_TRIES} times, so I let it go: ${err.message}`);
      }
    }
    remember(entry.id);
  }

  /** The owed pass comes when the first owed line is due. */
  const owedSoon = () => {
    clearTimeout(owedPass);
    if (!owed.size || stopping) return;
    const due = Math.min(...[...owed.values()].map((o) => o.due));
    owedPass = setTimeout(() => void sync(), Math.max(0, due - Date.now()));
  };

  async function sync() {
    if (syncing) {
      again = true;
      return syncing;
    }
    syncing = (async () => {
      do {
        again = false;
        board = null;
        viewQueue = null;
        try {
          // What failed before and is due is tried first, in the order it came.
          for (const o of [...owed.values()]) {
            if (stopping) break;
            if (o.due > Date.now()) continue;
            owed.delete(o.entry.id);
            await handle(o.entry, o);
          }
          /* A page goes on from the last line read, by its moment and its id.
             One write stamps all its lines alike, so a moment alone would read
             the first page of a long burst again and never get past it. */
          let after = new Date(Date.parse(cursor) - OVERLAP_MS).toISOString();
          let afterId = null;
          for (;;) {
            const page = afterId ? `&afterId=${afterId}` : "";
            /** @type {Feed} */
            const { entries } = await request(
              "GET",
              `/api/projects/${projectId}/activity?after=${encodeURIComponent(after)}${page}&limit=200`,
            );
            for (const entry of entries) {
              if (seen.has(entry.id) || owed.has(entry.id)) continue;
              await handle(entry);
              if (entry.createdAt > cursor) cursor = entry.createdAt;
            }
            if (entries.length < 200) break;
            const last = entries[entries.length - 1];
            // A board too old to read afterId answers the same page again.
            if (last.id === afterId) break;
            after = last.createdAt;
            afterId = last.id;
          }
          await review().catch((err) => say(`could not look at what waits: ${err.message}`));
          await level().catch((err) => say(`could not take from the view: ${err.message}`));
          // A job whose own run was still open is looked at again on each pass.
          for (const job of [...parked.values()]) {
            if (stopping) break;
            await settle(job).catch((err) => say(`${job.key}: could not look: ${err.message}`));
          }
          if (namedRead) {
            const read = namedRead;
            namedRead = null;
            try {
              sayNamed(await read);
            } catch (err) {
              say(`could not say which tasks name me: ${err.message}`);
            }
          }
          saveState();
        } catch (err) {
          say(`could not read the feed: ${err.message}`);
          saveState();
        }
      } while (again);
      syncing = null;
      // A line that failed is tried again without waiting for the next ring.
      owedSoon();
      /* A rule that flips with the clock lets a task in with no ring, and a
         run left open by a killed watcher ends with none. */
      if (levels || parked.size) {
        clearTimeout(idlePass);
        idlePass = setTimeout(() => void sync(), PASS_MS);
      }
    })();
    return syncing;
  }

  let ring = null;
  const rang = () => {
    clearTimeout(ring);
    ring = setTimeout(() => void sync(), 250);
  };

  /* --- the stream ---------------------------------------------------- */

  const aborter = new AbortController();

  /* The server writes a ping every 25 s. A connection that died without a
     word (a laptop that slept, a NAT that forgot it) gives no error, and the
     read would wait minutes for the body timeout while the board still shows
     this watcher as listening. So a connection that is quiet for two pings
     and a margin is dropped here and made again. */
  const idleMs = Number(process.env.USHABTI_STREAM_IDLE_MS) || 70_000;

  async function listen() {
    let backoff = 1_000;
    let stranded = false;
    while (!stopping) {
      const conn = new AbortController();
      const quit = () => conn.abort();
      aborter.signal.addEventListener("abort", quit, { once: true });
      let silent = false;
      let idle = null;
      const heard = () => {
        clearTimeout(idle);
        idle = setTimeout(() => {
          silent = true;
          conn.abort();
        }, idleMs);
      };
      try {
        heard();
        const res = await fetch(`${BASE}/api/projects/${projectId}/stream`, {
          headers: {
            ...headersFor(`${BASE}/api/projects/${projectId}/stream`),
            Authorization: `Bearer ${TOKEN}`,
            Accept: "text/event-stream",
          },
          redirect: "manual",
          signal: conn.signal,
        });
        const text = res.ok ? "" : await res.text();
        const stranger = notTheBoard(res, "stream", text);
        if (stranger) throw stranger;
        if (res.status === 401 || res.status === 403) {
          say(`the board refused the token (${res.status}). Stopping.`);
          return leave(1);
        }
        if (!res.ok || !res.body) throw new Error(`status ${res.status}`);
        backoff = 1_000;
        stranded = false;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          heard();
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop();
          for (const block of blocks) {
            const event = /^event:\s*(\S+)/m.exec(block)?.[1];
            if (event === "ready") {
              await rereadMe();
              say(
                `listening on ${me.project.name} (${me.project.key}) as ${me.agent.name}${mayNot(me)}`,
              );
              rang();
            } else if (event === "change") {
              if (renames(block)) await rereadMe();
              rang();
            }
          }
        }
      } catch (err) {
        if (stopping) return;
        if (silent) say(`the stream was silent for ${idleMs / 1000}s; dropping it`);
        // Once per run of failures: a gateway says the same thing every time.
        else if (err.gateway) {
          if (!stranded) say(err.message);
          stranded = true;
        } else if (err.headers) say(err.message);
        else say(`the stream broke: ${err.message}`);
      } finally {
        clearTimeout(idle);
        aborter.signal.removeEventListener("abort", quit);
      }
      if (stopping) return;
      say(`reconnecting in ${backoff / 1000}s`);
      await sleep(backoff);
      backoff = Math.min(backoff * 2, 30_000);
    }
  }

  /* --- leaving ------------------------------------------------------- */

  async function leave(code) {
    if (stopping) return;
    stopping = true;
    leavingNow = true;
    wakeStopped();
    aborter.abort();
    clearTimeout(owedPass);
    // A claim on its way can still land: it closes its own run, and is waited for.
    // What one of them starts as it ends, as a run it lets go, is waited for too.
    const until = Date.now() + REQUEST_MS + 5_000;
    while (opening.size && Date.now() < until)
      await Promise.race([Promise.all([...opening]), sleep(until - Date.now())]);
    // The children are asked to end at once, and waited for at the end.
    // A child that ends leaves `active` meanwhile, and its run is still ours.
    const working = [...active.values()];
    for (const job of working) cut.set(job.taskId, job);
    const gone = working.filter((job) => job.child).map((job) => stop(job.child));
    /** What this stop leaves undone. */
    const undone = [];
    const waiting = queue.map((job) => job.key);
    for (const job of working) {
      if (job.kept?.length || !job.runId) undone.push(job.key);
      if (!job.runId) continue;
      // The same rule as the heartbeat's: a run the harness finished, handed
      // over or left waiting for an answer is not this watcher's to close.
      const now = await tryRead(`/api/runs/${job.runId}`);
      if (now?.run?.status !== "running") continue;
      // A wake that landed and never answered: no session started for it.
      const { runId } = job;
      if (job.event === "reply" && !job.opened) cutShort(job, now.run);
      await trySend("PATCH", `/api/runs/${runId}`, {
        status: "lost",
        log: "the watcher was stopped",
      });
      // The watcher cut the work short, so the next start takes it again.
      setAside.delete(job.taskId);
      // The view's pass takes an assigned one again by itself.
      if (!(levels && job.event === "assigned")) undone.push(job.key);
    }
    if (!flags.state && (undone.length || waiting.length)) {
      const keys = [...new Set([...undone, ...waiting])].join(", ");
      say(`not finished: ${keys}. With --state <file> I take them up on the next start.`);
    }
    saveState();
    await Promise.all(gone);
    process.exit(code);
  }
  process.on("SIGINT", () => void leave(0));
  process.on("SIGTERM", () => void leave(0));

  say(`on ${[...triggers].join(", ")}, up to ${jobs} at a time: ${template}`);
  if (view) say(`takes only what the view "${view.name}" shows; ${held.size} held`);
  if (triggers.has("assigned") && !view) {
    namedRead = /** @type {Promise<BoardAnswer | null>} */ (
      tryRead(`/api/projects/${projectId}/board`)
    );
    // Read before the first pass, so that one is the only read a start adds.
    await namedRead;
  }
  await resume();
  await listen();
};

const run = commands[command];
if (!run) fail(`No command "${command}". Try: node board.mjs help`);
refuseStrayFlags();
if (needsAgentToken()) fail("A run needs an agent token. Make one in Settings → People.");
await run();
