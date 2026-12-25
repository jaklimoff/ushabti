import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { request as http, type IncomingMessage } from "node:http";
import { createServer } from "node:net";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createProject, inDatabase, register } from "./helpers";

/*
 * A deploy sends SIGTERM. Next closes the server and waits for every request,
 * and a stream never ends, so each deploy waited out its grace period and was
 * killed. The server ends its streams and leaves within a few seconds.
 *
 * It starts a second copy of the very server the image runs, the standalone
 * build, on a port of its own and the same database, so stopping it stops
 * nobody else's test. Only the CI way has that build.
 */

const server = path.join(process.cwd(), ".next/standalone/server.js");

const freePort = () =>
  new Promise<number>((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });

/** Opens a stream with the session cookie and waits for its `ready`. */
function openStream(port: number, at: string, cookie: string) {
  return new Promise<{ ended: Promise<void> }>((done, fail) => {
    const req = http({ host: "127.0.0.1", port, path: at, headers: { cookie } }, (res) => {
      if (res.statusCode !== 200) return fail(new Error(`${at} answered ${res.statusCode}`));
      const ended = new Promise<void>((end) => {
        res.on("end", end);
        res.on("close", end);
      });
      let heard = "";
      const listen = (chunk: Buffer) => {
        heard += chunk.toString();
        if (!heard.includes("event: ready")) return;
        (res as IncomingMessage).off("data", listen);
        res.resume();
        done({ ended });
      };
      res.on("data", listen);
    });
    req.on("error", fail);
    req.end();
  });
}

/** Starts a copy of the standalone server on a free port, and waits for it. */
async function startServer() {
  /* An address and not "localhost": in a Linux container the server takes
     ::1 for that name while fetch dials 127.0.0.1, and nothing answers. */
  const port = await freePort();
  const child = spawn(process.execPath, [server], {
    cwd: path.dirname(server),
    env: { ...process.env, PORT: String(port), HOSTNAME: "127.0.0.1" },
    stdio: "ignore",
  });
  const exited = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
  await expect
    .poll(
      () =>
        fetch(`http://127.0.0.1:${port}/api/health`)
          .then((r) => r.status)
          .catch(() => 0),
      { timeout: 30_000 },
    )
    .toBe(200);
  return { port, child, exited };
}

/** A plain request with the session cookie, on a socket of its own. */
function get(port: number, at: string, cookie: string) {
  return new Promise<number>((done, fail) => {
    const req = http(
      { host: "127.0.0.1", port, path: at, headers: { cookie, connection: "close" } },
      (res) => {
        res.resume();
        res.on("end", () => done(res.statusCode ?? 0));
      },
    );
    req.on("error", fail);
    req.end();
  });
}

test("the server ends its open streams and leaves within a few seconds of SIGTERM", async ({
  page,
}, testInfo) => {
  // eslint-disable-next-line playwright/no-skipped-test -- next dev has no standalone build to stop
  test.skip(!process.env.CI || !existsSync(server), "needs the standalone build the image runs");
  testInfo.setTimeout(90_000);

  await register(page, "Stopper");
  const projectId = await createProject(page, "Stopped");
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");

  const { port, child, exited } = await startServer();
  try {
    const streams = await Promise.all([
      openStream(port, "/api/home/stream", cookie),
      openStream(port, `/api/projects/${projectId}/stream`, cookie),
    ]);

    const sent = Date.now();
    child.kill("SIGTERM");
    await Promise.all(streams.map((s) => s.ended));
    const code = await exited;
    const took = Date.now() - sent;

    /* Under the five seconds after which the server leaves anyway: the streams
       ended, and nothing else held it open. */
    expect(took).toBeLessThan(4_000);
    expect(code).toBe(143);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
});

test("a request running at SIGTERM still answers before the server leaves", async ({
  page,
}, testInfo) => {
  // eslint-disable-next-line playwright/no-skipped-test -- next dev has no standalone build to stop
  test.skip(!process.env.CI || !existsSync(server), "needs the standalone build the image runs");
  testInfo.setTimeout(90_000);

  await register(page, "Stopper");
  const projectId = await createProject(page, "Stopped");
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");

  const { port, child, exited } = await startServer();
  try {
    const stream = await openStream(port, `/api/projects/${projectId}/stream`, cookie);
    await inDatabase(async (holder) => {
      /* The board's read waits on its first query, the session, and asks the
         pool again once that answers: a pause between two queries. */
      await holder.query("begin");
      await holder.query("lock table sessions in access exclusive mode");
      const { rows } = await holder.query<{ pid: number }>("select pg_backend_pid() as pid");
      const answer = get(port, `/api/projects/${projectId}/board`, cookie);
      await inDatabase((watch) =>
        expect
          .poll(async () => {
            const r = await watch.query<{ n: number }>(
              "select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))",
              [rows[0].pid],
            );
            return r.rows[0].n;
          })
          .toBeGreaterThan(0),
      );

      const sent = Date.now();
      child.kill("SIGTERM");
      await stream.ended;
      /* Time for whatever a stop does once the streams are gone. */
      await new Promise((done) => setTimeout(done, 500));
      expect(child.exitCode).toBeNull();
      await holder.query("rollback");

      expect(await answer).toBe(200);
      const code = await exited;
      expect(Date.now() - sent).toBeLessThan(4_000);
      expect(code).toBe(143);
    });
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
});
