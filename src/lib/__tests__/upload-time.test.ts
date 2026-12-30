import http from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { S3Client } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { prepareStore } = await import("@/lib/storage");

/*
 * A real server whose normal time for a request is short, and uploads that
 * take longer than it. The module subscribes once for the whole process, so
 * the steps are one test, in order.
 */
const NORMAL_MS = 300;
const HEADERS_MS = 200;

const servers: http.Server[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function serve(): Promise<{ server: http.Server; port: number }> {
  const server = http.createServer(
    { requestTimeout: NORMAL_MS, headersTimeout: HEADERS_MS, connectionsCheckingInterval: 20 },
    (req, res) => {
      let got = 0;
      req.on("data", (part: Buffer) => (got += part.length));
      req.on("error", () => {});
      req.on("end", () => res.end(String(got)));
    },
  );
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { server, port: (server.address() as AddressInfo).port };
}

/** Ten bytes, one every 100 ms: about three times the normal time. */
async function slowUpload(port: number): Promise<{ status: number; text: string } | "cut"> {
  return new Promise((done) => {
    let left = 10;
    const req = http.request({ port, host: "127.0.0.1", method: "PUT" }, (res) => {
      let text = "";
      res.on("data", (part) => (text += part));
      res.on("end", () => done({ status: res.statusCode!, text }));
      res.on("error", () => done("cut"));
    });
    req.on("error", () => done("cut"));
    const timer = setInterval(() => {
      if (req.destroyed || left === 0) {
        clearInterval(timer);
        if (!req.destroyed) req.end();
        return;
      }
      left -= 1;
      req.write("x");
    }, 100);
  });
}

/** What a caller that never ends its headers is told. */
async function slowHeaders(port: number): Promise<string> {
  return new Promise((done) => {
    let said = "";
    const socket = net.connect(port, "127.0.0.1", () => socket.write("PUT / HTTP/1.1\r\nHost: a"));
    socket.on("data", (part) => (said += part));
    socket.on("error", () => {});
    socket.on("close", () => done(said));
  });
}

describe("the time an upload has", () => {
  it("goes past the server's normal time only when files live in a folder", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ushabti-time-"));
    vi.stubEnv("S3_BUCKET", "ushabti");
    vi.stubEnv("S3_ACCESS_KEY", "k");
    vi.stubEnv("S3_SECRET_KEY", "s");
    vi.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
    await prepareStore();
    const bucket = await serve();
    const refused = await slowUpload(bucket.port);
    expect(refused === "cut" || refused.status === 408).toBe(true);
    expect(bucket.server.requestTimeout).toBe(NORMAL_MS);

    vi.stubEnv("S3_BUCKET", "");
    vi.stubEnv("FILES_DIR", dir);
    await prepareStore();
    const folder = await serve();
    expect(await slowUpload(folder.port)).toEqual({ status: 200, text: "10" });
    expect(folder.server.requestTimeout).toBe(60 * 60 * 1000);

    // The time for the headers stays.
    expect(folder.server.headersTimeout).toBe(HEADERS_MS);
    expect(await slowHeaders(folder.port)).toMatch(/^HTTP\/1\.1 408 /);
    await rm(dir, { recursive: true, force: true });
  });
});
