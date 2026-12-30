import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";

/*
 * The attachment routes over a real folder and real rows, in PGlite. Only the
 * disk's own refusals are faked, where a test asks for one.
 */
const disk = vi.hoisted(() => ({ refuses: null as null | string }));

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));
vi.mock("@/lib/events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/events")>()),
  publish: vi.fn(async () => {}),
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    open: async (...args: Parameters<typeof real.open>) => {
      const file = await real.open(...args);
      if (disk.refuses && args[1] === "wx") {
        file.writeFile = async () => {
          throw Object.assign(new Error("the disk said no"), { code: disk.refuses });
        };
      }
      return file;
    },
  };
});

const { db } = await import("@/test/db");
const { attachments, tasks } = await import("@/db/schema");
const { agent, api, join, ok, person, project, task } = await import("@/test/route");
const { requests } = await import("@/test/headers");
const { PUT } = await import("@/app/api/attachments/[id]/bytes/route");
const { GET } = await import("@/app/api/attachments/[id]/route");
const { sweepFiles } = await import("@/lib/file-sweep");
const { sweepUnready } = await import("@/lib/attachment-rows");
const { prepareStore, removeFile } = await import("@/lib/storage");
type Caller = Awaited<ReturnType<typeof person>>;

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 128, 0, 0,
  1, 224, 8, 6, 0, 0, 0,
]);

let dir: string;
let ada: Caller;
let projectId: string;
let taskId: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "ushabti-files-"));
  for (const name of ["S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY"]) vi.stubEnv(name, "");
  vi.stubEnv("ATTACHMENT_MAX_BYTES", "");
  vi.stubEnv("ATTACHMENT_MIMES", "");
  vi.stubEnv("FILES_DIR", dir);
  disk.refuses = null;
  ada = await person("Ada Lovelace");
  projectId = (await project(ada)).id;
  taskId = (await task(ada, projectId, "Has a file")).id;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

type Asked = { id: string; uploadUrl: string; headers: Record<string, string> };

const ask = (who: Caller, size = PNG.length, mime = "image/png", name = "shot.png") =>
  ok<Asked>(api(who).post(`/api/tasks/${taskId}/attachments`, { name, mime, size }));

/** The PUT of an upload, by anybody and with any body. */
function send(
  who: Caller | null,
  id: string,
  body: BodyInit | null = PNG,
  headers: Record<string, string> = { "Content-Type": "image/png" },
) {
  const req = new Request(`http://localhost/api/attachments/${id}/bytes`, {
    method: "PUT",
    headers: { ...headers, ...who?.headers },
    body,
    duplex: "half",
  } as RequestInit);
  return requests.run(req, () => PUT(req, { params: Promise.resolve({ id }) }));
}

/** A body that arrives in parts, with no length, and may break at its end. */
function arriving(parts: Uint8Array[], broken = false): ReadableStream<Uint8Array> {
  return new ReadableStream({
    pull(c) {
      const next = parts.shift();
      if (next) c.enqueue(next);
      else if (broken) c.error(new Error("aborted"));
      else c.close();
    },
  });
}

async function upload(who: Caller): Promise<string> {
  const { id } = await ask(who);
  await ok(send(who, id));
  await ok(api(who).post(`/api/attachments/${id}/ready`));
  return id;
}

const fileOf = (id: string) => path.join(dir, "projects", projectId, id);
const saidBy = async (res: Response) => ((await res.json()) as { error: string }).error;
const halves = () => {
  const at = path.join(dir, "uploads");
  return existsSync(at) ? readdirSync(at) : [];
};

describe("an upload into the folder", () => {
  it("takes the three calls, and answers the bytes to a member", async () => {
    const asked = await ask(ada);
    expect(asked.uploadUrl).toBe(`/api/attachments/${asked.id}/bytes`);
    expect(asked.headers).toEqual({ "Content-Type": "image/png" });

    const early = await api(ada).post(`/api/attachments/${asked.id}/ready`);
    expect(early.status).toBe(409);
    expect(await saidBy(early)).toBe("The file store holds no file for this upload yet.");

    expect((await send(ada, asked.id, arriving([PNG.slice(0, 9), PNG.slice(9)]))).status).toBe(200);
    // The bucket's own layout, and nothing left of the half.
    expect(new Uint8Array(await readFile(fileOf(asked.id)))).toEqual(PNG);
    expect(halves()).toEqual([]);
    expect((await api(ada).get(`/api/attachments/${asked.id}`)).status).toBe(404);

    const { attachment } = await ok(api(ada).post(`/api/attachments/${asked.id}/ready`));
    expect(attachment).toMatchObject({ width: 640, height: 480, size: PNG.length });

    const read = await api(ada).get(`/api/attachments/${asked.id}`);
    expect(read.status).toBe(200);
    expect(read.headers.get("content-type")).toBe("image/png");
    expect(read.headers.get("content-length")).toBe(String(PNG.length));
    expect(read.headers.get("content-disposition")).toMatch(/^inline; filename="shot\.png"/);
    expect(read.headers.get("cache-control")).toBe("private, max-age=300, no-transform");
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(PNG);
  });

  it("caps a file at 8 MiB and takes images and video, unless the environment says otherwise", async () => {
    const post = (mime: string, size: number) =>
      api(ada).post(`/api/tasks/${taskId}/attachments`, { name: "a", mime, size });
    const big = await post("image/png", 8 * 1024 * 1024 + 1);
    expect(big.status).toBe(400);
    expect(await saidBy(big)).toBe("A file is at most 8 MiB.");
    for (const mime of ["video/mp4", "video/webm", "video/quicktime"])
      expect((await post(mime, 10)).status).toBe(201);
    expect((await post("application/pdf", 10)).status).toBe(400);
    vi.stubEnv("ATTACHMENT_MAX_BYTES", String(9 * 1024 * 1024));
    vi.stubEnv("ATTACHMENT_MIMES", "video/mp4");
    expect((await post("video/mp4", 8 * 1024 * 1024 + 1)).status).toBe(201);
  });

  it("gives no bytes to a signed-out caller or a member of another project, and takes them from the uploader only", async () => {
    const grace = await person("Grace Hopper");
    await join(projectId, grace, "admin");
    const mallory = await person("Mallory");
    const elsewhere = await project(mallory);
    const foreign = await agent(mallory, elsewhere.id);
    const builder = await agent(ada, projectId);

    const { id } = await ask(ada);
    for (const [who, status] of [
      [null, 401],
      [mallory, 404],
      [foreign.caller, 403],
      [grace, 403],
      [builder.caller, 403],
    ] as const) {
      expect((await send(who, id)).status).toBe(status);
      // As the ready route refuses the same caller.
      expect((await api(who).post(`/api/attachments/${id}/ready`)).status).toBe(status);
    }
    expect(existsSync(fileOf(id))).toBe(false);
    expect(halves()).toEqual([]);

    // An agent sends its own with its token.
    await upload(builder.caller);

    await ok(send(ada, id));
    await ok(api(ada).post(`/api/attachments/${id}/ready`));
    for (const [who, status] of [
      [null, 401],
      [mallory, 404],
      [foreign.caller, 403],
    ] as const) {
      const res = await api(who).get(`/api/attachments/${id}`);
      expect(res.status).toBe(status);
      expect(Object.keys((await res.json()) as object)).toEqual(["error"]);
    }
    expect((await api(grace).get(`/api/attachments/${id}`)).status).toBe(200);
  });

  it("refuses too many bytes, too few, another type and a broken body, and leaves nothing", async () => {
    const { id } = await ask(ada);
    const more = new Uint8Array([...PNG, 0]);
    const type = { "Content-Type": "image/png" };
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled += 1;
        c.enqueue(new Uint8Array(20));
      },
    });
    const tries: [number, BodyInit | null, Record<string, string>][] = [
      [413, more, { ...type, "Content-Length": String(more.length) }],
      [413, arriving([PNG, new Uint8Array(1)]), type],
      [413, endless, type],
      [400, PNG.slice(1), { ...type, "Content-Length": String(PNG.length - 1) }],
      [400, arriving([PNG.slice(1)]), type],
      [400, null, type],
      [415, PNG, { "Content-Type": "text/html" }],
      [400, arriving([PNG.slice(0, 5)], true), type],
    ];
    for (const [status, body, headers] of tries) {
      const res = await send(ada, id, body, headers);
      expect(res.status).toBe(status);
      expect(await saidBy(res)).toMatch(/\.$/);
      expect(existsSync(fileOf(id))).toBe(false);
      expect(halves()).toEqual([]);
    }
    // It stopped at the first byte too many, with what the stream had ready.
    expect(pulled).toBeLessThan(5);
  });

  it("refuses a second body once the file is ready, before the first byte and after the last", async () => {
    const id = await upload(ada);
    const other = PNG.slice().fill(7, 24);
    expect((await send(ada, id, other)).status).toBe(409);

    // Ready lands while a second body is still arriving.
    const second = (await ask(ada)).id;
    await ok(send(ada, second));
    let finish = () => {};
    const held = new Promise<void>((done) => (finish = done));
    const slow = new ReadableStream<Uint8Array>({
      async start(c) {
        c.enqueue(other.slice(0, 10));
        await held;
        c.enqueue(other.slice(10));
        c.close();
      },
    });
    const late = send(ada, second, slow);
    await vi.waitFor(() => expect(halves()).toHaveLength(1));
    await ok(api(ada).post(`/api/attachments/${second}/ready`));
    finish();
    expect((await late).status).toBe(409);

    for (const one of [id, second])
      expect(new Uint8Array(await readFile(fileOf(one)))).toEqual(PNG);
    expect(halves()).toEqual([]);
  });

  it("counts the hour to confirm from the last byte, so an upload may take most of an hour", async () => {
    const { id } = await ask(ada);
    const asked = sql`now() - interval '59 minutes 59 seconds'`;
    await db.update(attachments).set({ createdAt: asked }).where(eq(attachments.id, id));
    await ok(send(ada, id));
    const [row] = await db.select().from(attachments).where(eq(attachments.id, id));
    expect(Date.now() - row.createdAt.getTime()).toBeLessThan(60_000);
    await ok(api(ada).post(`/api/attachments/${id}/ready`));
  });

  it("puts nothing back for a file that was deleted while its bytes arrived", async () => {
    const { id } = await ask(ada);
    let finish = () => {};
    const held = new Promise<void>((done) => (finish = done));
    const slow = new ReadableStream<Uint8Array>({
      async start(c) {
        await held;
        c.enqueue(PNG);
        c.close();
      },
    });
    const late = send(ada, id, slow);
    await vi.waitFor(() => expect(halves()).toHaveLength(1));
    await ok(api(ada).del(`/api/attachments/${id}`));
    finish();
    expect((await late).status).toBe(404);
    expect(existsSync(fileOf(id))).toBe(false);
    expect(halves()).toEqual([]);
  });

  it("says when the disk is full, and logs one line", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const { id } = await ask(ada);
    disk.refuses = "ENOSPC";
    const res = await send(ada, id);
    expect(res.status).toBe(507);
    expect(await saidBy(res)).toBe("The server has no room left for this file.");
    expect(said).toHaveBeenCalledTimes(1);
    expect(existsSync(fileOf(id))).toBe(false);
    expect(halves()).toEqual([]);
  });

  it("logs the path at start when it cannot write there, and an upload answers 503", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const blocked = path.join(dir, "a-file", "files");
    await writeFile(path.join(dir, "a-file"), "in the way");
    vi.stubEnv("FILES_DIR", blocked);
    await prepareStore();
    expect(said).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(said.mock.calls[0][0])) as Record<string, unknown>;
    expect(line).toMatchObject({ level: "error", dir: blocked });

    const { id } = await ask(ada);
    const res = await send(ada, id);
    expect(res.status).toBe(503);
    expect(await saidBy(res)).toBe("The server cannot write to its files folder.");
  });

  it("makes a folder that is missing, and leaves nothing of its try in it", async () => {
    const fresh = path.join(dir, "not", "yet");
    vi.stubEnv("FILES_DIR", fresh);
    await prepareStore();
    expect(await readdir(path.join(fresh, "uploads"))).toEqual([]);
  });
});

describe("a read from the folder", () => {
  const get = (id: string, method = "GET", headers: Record<string, string> = {}) => {
    const req = new Request(`http://localhost/api/attachments/${id}`, {
      method,
      headers: { ...ada.headers, ...headers },
    });
    return requests.run(req, () => GET(req, { params: Promise.resolve({ id }) }));
  };

  /* More than one chunk, and no two bytes in a row the same. */
  const LONG = new Uint8Array(200_000).map((_, i) => i % 251);
  const N = LONG.length;

  it("answers a range from a start, one with an end and the last bytes, each with the 200's headers", async () => {
    const id = await upload(ada);
    await writeFile(fileOf(id), LONG);
    const whole = await get(id);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(whole.headers.get("content-range")).toBeNull();
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(LONG);
    const kept = (res: Response) =>
      [...res.headers].filter(([k]) => !/^(content-(range|length)|x-request-id)$/.test(k));

    for (const [range, start, end] of [
      ["bytes=0-", 0, N - 1],
      ["bytes=1000-", 1000, N - 1],
      [`bytes=${N - 1}-`, N - 1, N - 1],
      ["bytes=0-1", 0, 1],
      ["bytes=70000-140000", 70000, 140000],
      [`bytes=100-${N + 50}`, 100, N - 1],
      ["bytes=-70000", N - 70000, N - 1],
      [`bytes=-${N + 1}`, 0, N - 1],
    ] as const) {
      const part = await get(id, "GET", { Range: range });
      expect(part.status, range).toBe(206);
      expect(part.headers.get("content-range")).toBe(`bytes ${start}-${end}/${N}`);
      expect(part.headers.get("content-length")).toBe(String(end + 1 - start));
      expect(kept(part)).toEqual(kept(whole));
      const bytes = Buffer.from(await part.arrayBuffer());
      expect(Buffer.compare(bytes, LONG.subarray(start, end + 1)), range).toBe(0);
    }
  });

  it("answers 416 to a range outside the file, and says how long the file is", async () => {
    const id = await upload(ada);
    for (const range of [`bytes=${PNG.length}-`, "bytes=5000-6000", "bytes=-0"]) {
      const res = await get(id, "GET", { Range: range });
      expect(res.status, range).toBe(416);
      expect(res.headers.get("content-range")).toBe(`bytes */${PNG.length}`);
    }
  });

  it("answers the whole file to several ranges, to words that are no range, and to a HEAD", async () => {
    const id = await upload(ada);
    for (const range of ["bytes=0-1,4-5", "bytes=5-2", "bytes=-", "bytes=a-b", "lines=0-1"]) {
      const res = await get(id, "GET", { Range: range });
      expect(res.status, range).toBe(200);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    }
    expect((await get(id, "HEAD", { Range: "bytes=0-1" })).status).toBe(200);
    // It names a version, and the board gives none to match.
    expect((await get(id, "GET", { Range: "bytes=0-1", "If-Range": '"a"' })).status).toBe(200);
  });

  it("is 404 when the bytes are not there", async () => {
    const id = await upload(ada);
    await rm(fileOf(id));
    const res = await get(id);
    expect(res.status).toBe(404);
    expect(await saidBy(res)).toBe("File not found.");
  });

  it("hands over an SVG and an HTML file as a download", async () => {
    vi.stubEnv("ATTACHMENT_MIMES", "image/svg+xml,text/html");
    for (const mime of ["image/svg+xml", "text/html"]) {
      const { id } = await ask(ada, PNG.length, mime);
      await ok(send(ada, id, PNG, { "Content-Type": mime }));
      await ok(api(ada).post(`/api/attachments/${id}/ready`));
      expect((await get(id)).headers.get("content-disposition")).toMatch(/^attachment;/);
    }
  });

  /* Every open file of this process is an entry here, on macOS and Linux. */
  const openFiles = () => readdirSync("/dev/fd").length;

  it("leaves no file open when the reader leaves, or never reads", async () => {
    const id = await upload(ada);
    await writeFile(fileOf(id), new Uint8Array(1024 * 1024));
    const before = openFiles();
    for (let i = 0; i < 20; i += 1) {
      await get(id, "HEAD");
      const reader = (await get(id)).body!.getReader();
      expect((await reader.read()).value!.length).toBeGreaterThan(0);
      if (i === 0) expect(openFiles()).toBe(before + 1);
      // Half of them leave while the next part is being read.
      if (i % 2) void reader.read().catch(() => {});
      await reader.cancel();
      // And one leaves before the file is even open.
      const quick = (await get(id)).body!.getReader();
      void quick.read().catch(() => {});
      await quick.cancel();
    }
    await vi.waitFor(() => expect(openFiles()).toBeLessThanOrEqual(before));
    expect((await (await get(id)).arrayBuffer()).byteLength).toBe(1024 * 1024);
  });
});

describe("the bytes leave the folder", () => {
  const gone = (id: string) => vi.waitFor(() => expect(existsSync(fileOf(id))).toBe(false));

  it("with a deleted file", async () => {
    const id = await upload(ada);
    await ok(api(ada).del(`/api/attachments/${id}`));
    await gone(id);
  });

  it("with a deleted project", async () => {
    const id = await upload(ada);
    await ok(api(ada).del(`/api/projects/${projectId}`));
    await gone(id);
  });

  it("with the purge of a deleted task", async () => {
    const { sweepDeleted } = await import("@/lib/queries");
    const id = await upload(ada);
    await db
      .update(tasks)
      .set({ deletedAt: new Date(Date.now() - 31 * 86_400_000) })
      .where(eq(tasks.id, taskId));
    expect(await sweepDeleted(projectId)).toBe(1);
    await gone(id);
  });

  it("with an unfinished upload, and the half a killed server left goes too", async () => {
    const { id } = await ask(ada);
    const kept = (await ask(ada)).id;
    await ok(send(ada, id));
    await writeFile(path.join(dir, "uploads", `${id}.half`), "half");
    await writeFile(path.join(dir, "uploads", `${kept}.half`), "half");
    await db
      .update(attachments)
      .set({ createdAt: sql`now() - interval '61 minutes'` })
      .where(eq(attachments.id, id));
    await sweepUnready({ projectId });
    await gone(id);
    await vi.waitFor(() => expect(halves()).toEqual([`${kept}.half`]));
  });

  it("with the sweep of archived tasks", async () => {
    const id = await upload(ada);
    await ok(api(ada).patch(`/api/projects/${projectId}`, { fileRetention: { image: 1 } }));
    await ok(api(ada).post(`/api/tasks/${taskId}/archive`));
    await db
      .update(tasks)
      .set({ archivedAt: new Date(Date.now() - 2 * 86_400_000) })
      .where(eq(tasks.id, taskId));
    expect(await sweepFiles()).toEqual({ swept: true, removed: 1 });
    expect(existsSync(fileOf(id))).toBe(false);
    expect((await api(ada).get(`/api/attachments/${id}`)).status).toBe(410);
  });
});

describe("the one store that is on", () => {
  it("takes no path that is not a key", async () => {
    await mkdir(path.join(dir, "projects"), { recursive: true });
    for (const key of ["../a", "projects/../../a", `projects/${projectId}/../a`, "/etc/passwd"])
      await expect(removeFile(key)).rejects.toThrow("That is not the key of a file.");
  });

  it("is the bucket when it has its keys: FILES_DIR is ignored", async () => {
    vi.stubEnv("S3_BUCKET", "ushabti");
    vi.stubEnv("S3_ACCESS_KEY", "k");
    vi.stubEnv("S3_SECRET_KEY", "s");
    vi.stubEnv("S3_ENDPOINT", "http://localhost:1");
    const { id, uploadUrl } = await ask(ada);
    expect(uploadUrl).toMatch(/^http:\/\/.*X-Amz-Signature=/);
    expect((await send(ada, id)).status).toBe(404);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("is none with a bucket that has no keys", async () => {
    vi.stubEnv("S3_BUCKET", "ushabti");
    expect((await api(ada).get(`/api/tasks/${taskId}/attachments`)).status).toBe(503);
    expect((await send(ada, crypto.randomUUID())).status).toBe(503);
  });

  it("is known to storage.ts alone", () => {
    const src = path.resolve(process.cwd(), "src");
    const asks = /storage-(?:s3|folder)["']|\bconfig\.store\b/;
    const files = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .filter((f) => asks.test(readFileSync(path.join(src, f), "utf8")));
    expect(files.sort()).toEqual(["lib/storage-folder.ts", "lib/storage-s3.ts", "lib/storage.ts"]);
  });
});
