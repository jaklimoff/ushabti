import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { call, person, project } = await import("@/test/route");
const { requests } = await import("@/test/headers");
const { MAX_BODY_BYTES } = await import("@/lib/api");
const { MAX_FILE_BYTES, TOO_LARGE } = await import("@/lib/import/source");
const login = await import("@/app/api/auth/login/route");
const importing = await import("@/app/api/projects/[projectId]/import/route");

const CHUNK = 64 * 1024;

/** A body of `total` bytes that says nothing of its length, and counts how
 * much of it the server pulled. */
function streamed(total: number, head = "") {
  const start = new TextEncoder().encode(head);
  let sent = 0;
  const seen = { pulled: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= total) return controller.close();
      const size = Math.min(CHUNK, total - sent);
      const chunk = new Uint8Array(size).fill(0x20);
      if (sent === 0) chunk.set(start.subarray(0, size));
      sent += size;
      seen.pulled = sent;
      controller.enqueue(chunk);
    },
  });
  return { stream, seen };
}

function send<P extends Record<string, string>>(
  handler: (req: Request, ctx: { params: Promise<P> }) => Promise<Response>,
  url: string,
  init: RequestInit,
  params = {} as P,
) {
  const req = new Request(new URL(url, "http://localhost"), {
    method: "POST",
    duplex: "half",
    ...init,
  } as RequestInit);
  return requests.run(req, () => handler(req, { params: Promise.resolve(params) }));
}

async function said(res: Response) {
  return ((await res.json()) as { error: string }).error;
}

describe("A body over the cap is refused before it is read whole", () => {
  it("a 2 MiB JSON body to sign-in answers 413 and is not read to the end", async () => {
    const total = 2 * 1024 * 1024;
    const { stream, seen } = streamed(total, '{"email":"');
    const res = await send(login.POST, "/api/auth/login", {
      headers: { "content-type": "application/json" },
      body: stream,
    });
    expect(res.status).toBe(413);
    expect(await said(res)).toBe("That request is larger than 1 MB.");
    expect(seen.pulled).toBeLessThan(total);
    expect(seen.pulled).toBeLessThanOrEqual(MAX_BODY_BYTES + 2 * CHUNK);
  });

  it("a body one byte over the cap answers 413, by its length and by its bytes", async () => {
    const over = '{"email":"' + "x".repeat(MAX_BODY_BYTES - 11) + '"}';
    expect(new TextEncoder().encode(over).length).toBe(MAX_BODY_BYTES + 1);
    const withLength = await send(login.POST, "/api/auth/login", {
      headers: { "content-type": "application/json", "content-length": String(MAX_BODY_BYTES + 1) },
      body: over,
    });
    expect(withLength.status).toBe(413);

    const { stream } = streamed(MAX_BODY_BYTES + 1, '{"email":"');
    const without = await send(login.POST, "/api/auth/login", {
      headers: { "content-type": "application/json" },
      body: stream,
    });
    expect(without.status).toBe(413);
  });

  it("a body at the cap with no length is read and answered as today", async () => {
    const text = '{"email":"' + "x".repeat(MAX_BODY_BYTES - 12) + '"}';
    const bytes = new TextEncoder().encode(text);
    expect(bytes.length).toBe(MAX_BODY_BYTES);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += CHUNK)
          controller.enqueue(bytes.slice(at, at + CHUNK));
        controller.close();
      },
    });
    const res = await send(login.POST, "/api/auth/login", {
      headers: { "content-type": "application/json" },
      body: stream,
    });
    expect(res.status).toBe(400);
    expect(await said(res)).toMatch(/Email is too long/);
  });

  it("a body under the cap that is not JSON, or not an object, answers 400 as today", async () => {
    const bad = await send(login.POST, "/api/auth/login", {
      headers: { "content-type": "application/json" },
      body: '{"email": ',
    });
    expect(bad.status).toBe(400);
    expect(await said(bad)).toBe("The request body must be JSON.");

    const { stream } = streamed(1000, "[1, 2]");
    const list = await send(login.POST, "/api/auth/login", {
      headers: { "content-type": "application/json" },
      body: stream,
    });
    expect(list.status).toBe(400);
    expect(await said(list)).toBe("The body must be a JSON object.");
  });

  it("the sprints set-up takes an empty body as the defaults, and caps a long one", async () => {
    const owner = await person("Body Cap Owner");
    const p = await project(owner);
    expect((await call(owner, "POST", `/api/projects/${p.id}/sprints`)).status).toBe(201);

    const other = await project(owner);
    const big = await call(owner, "POST", `/api/projects/${other.id}/sprints`, {
      length: 14,
      pad: "x".repeat(MAX_BODY_BYTES),
    });
    expect(big.status).toBe(413);
  });

  it("an import body with no length over 5 MB answers 413 with the import's sentence", async () => {
    const owner = await person("Body Cap Importer");
    const p = await project(owner);
    const boundary = "----cap";
    const total = MAX_FILE_BYTES + 1024 * 1024;
    const { stream, seen } = streamed(
      total,
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.json"\r\n` +
        `Content-Type: application/json\r\n\r\n`,
    );
    const res = await send(
      importing.POST,
      `/api/projects/${p.id}/import`,
      {
        headers: { "content-type": `multipart/form-data; boundary=${boundary}`, ...owner.headers },
        body: stream,
      },
      { projectId: p.id },
    );
    expect(res.status).toBe(413);
    expect(await said(res)).toBe(TOO_LARGE);
    expect(seen.pulled).toBeLessThan(total);
  });
});
