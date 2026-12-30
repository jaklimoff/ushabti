import { createServer, type Server, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { HttpError } from "@/lib/auth";
import { headObject } from "@/lib/storage-s3";

/* A store that takes the socket and never says a word: the request must give
   up on its own, and the route must hear "try again", not a 500. */
describe("a file store that never answers", () => {
  let server: Server;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    server = createServer((socket) => {
      sockets.push(socket);
      socket.on("error", () => {});
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number };
    vi.stubEnv("S3_ENDPOINT", `http://127.0.0.1:${port}`);
    vi.stubEnv("S3_REGION", "us-east-1");
    vi.stubEnv("S3_BUCKET", "silent");
    vi.stubEnv("S3_ACCESS_KEY", "ushabti");
    vi.stubEnv("S3_SECRET_KEY", "ushabti-secret");
    vi.stubEnv("S3_FORCE_PATH_STYLE", "true");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    for (const socket of sockets) socket.destroy();
    await new Promise((done) => server.close(done));
  });

  it("makes headObject reject with a 503 in under 20 s", async () => {
    const started = Date.now();
    const err = await headObject("some/key").catch((e: unknown) => e);
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({
      status: 503,
      message: "The file store did not answer. Try again in a moment.",
      headers: { "Retry-After": "5" },
    });
  }, 25_000);
});
