import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat, type FileHandle } from "node:fs/promises";
import path from "node:path";
import {
  attachmentConfig,
  disposition,
  putHeaders,
  READ_TTL_SECONDS,
  readRange,
} from "./attachments";
import { HttpError } from "./auth";
import { log } from "./log";
import type { FileStore } from "./storage";
import { giveUploadsTime } from "./upload-time";
import { requestId } from "./via";

/**
 * The files in a folder on the server, and one of the stores behind
 * `storage.ts`, which is the only module that loads it.
 *
 * `projects/` in the folder has the bucket's own layout, one file per key, so
 * copying it into a bucket is the whole move to S3. A body that is still
 * arriving is written in `uploads/`, and gets its key only when it is whole.
 *
 * The folder is known only when the server runs. `turbopackIgnore` says so to
 * the build, which would otherwise trace the whole repository into the image.
 */

function dir(): string {
  const config = attachmentConfig();
  if (!config.on || config.store !== "folder") throw new Error("No files folder is set.");
  return config.dir;
}

/* A key is made of ids alone, by `objectKey`. Anything else is no key, and
   must not become a path. */
const KEY = /^projects\/[0-9a-f-]{36}\/([0-9a-f-]{36})$/;

function idOf(key: string): string {
  const id = KEY.exec(key)?.[1];
  if (!id) throw new Error("That is not the key of a file.");
  return id;
}

function finalPath(key: string): string {
  idOf(key);
  return path.join(/* turbopackIgnore: true */ dir(), key);
}

const uploadsDir = () => path.join(/* turbopackIgnore: true */ dir(), "uploads");

const codeOf = (err: unknown) => (err as { code?: unknown } | null)?.code;
const isMissing = (err: unknown) => codeOf(err) === "ENOENT" || codeOf(err) === "ENOTDIR";

const FULL = new Set<unknown>(["ENOSPC", "EDQUOT"]);
const NOT_WRITABLE = new Set<unknown>(["EACCES", "EPERM", "EROFS", "ENOENT", "ENOTDIR"]);

/** Runs a write to the folder, and says in one sentence why the disk refused it. */
async function onDisk<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    const full = FULL.has(codeOf(err));
    if (!full && !NOT_WRITABLE.has(codeOf(err))) throw err;
    log("error", "files-folder", { id: requestId(), dir: dir(), error: err as Error });
    throw full
      ? new HttpError(507, "The server has no room left for this file.")
      : new HttpError(503, "The server cannot write to its files folder.");
  }
}

function tooMany(size: number): HttpError {
  return new HttpError(413, `The file is larger than the ${size} bytes the upload said.`);
}

function tooFew(got: number, size: number): HttpError {
  return new HttpError(400, `The file is ${got} bytes, but the upload said ${size}.`);
}

/** Writes a body to an open file as it arrives, and stops at the first byte too many. */
async function writeBody(req: Request, file: FileHandle, size: number): Promise<void> {
  const reader = req.body?.getReader();
  let got = 0;
  while (reader) {
    let part: ReadableStreamReadResult<Uint8Array>;
    try {
      part = await reader.read();
    } catch {
      throw new HttpError(400, "The upload broke off before the file was whole.");
    }
    if (part.done) break;
    const bytes = part.value;
    got += bytes.byteLength;
    if (got > size) {
      /* Not waited for: a cancelled body may never say that it is over. */
      void reader.cancel().catch(() => {});
      throw tooMany(size);
    }
    await onDisk(() => file.writeFile(bytes));
  }
  if (got < size) throw tooFew(got, size);
}

const takeUpload: FileStore["takeUpload"] = async (row, req, land) => {
  const type = (req.headers.get("content-type") ?? "").trim().toLowerCase();
  if (type !== row.mime) {
    throw new HttpError(415, `The file is ${type || "untyped"}, but the upload said ${row.mime}.`);
  }
  /* A length is a claim, so the bytes are counted too. A wrong one is refused
     before anything is written. */
  const said = req.headers.get("content-length");
  if (said !== null && Number(said) > row.size) throw tooMany(row.size);
  if (said !== null && Number(said) < row.size) throw tooFew(Number(said), row.size);

  const target = finalPath(row.key);
  /* A name of its own for each try, so two at once never write one file. It
     starts with the id, which is how `removeFile` finds what a killed server
     left. */
  const partial = path.join(
    /* turbopackIgnore: true */ uploadsDir(),
    `${idOf(row.key)}.${randomUUID()}`,
  );
  const file = await onDisk(async () => {
    await mkdir(/* turbopackIgnore: true */ uploadsDir(), { recursive: true });
    return open(/* turbopackIgnore: true */ partial, "wx");
  });
  try {
    try {
      await writeBody(req, file, row.size);
      // On the disk before the row can say ready, or a power cut empties a ready file.
      await onDisk(() => file.sync());
    } finally {
      await file.close();
    }
    await land(() =>
      onDisk(async () => {
        await mkdir(/* turbopackIgnore: true */ path.dirname(target), { recursive: true });
        await rename(/* turbopackIgnore: true */ partial, target);
      }),
    );
  } finally {
    // Nothing is there after a rename. What will not go waits for its row's sweep.
    await rm(/* turbopackIgnore: true */ partial, { force: true }).catch(() => {});
  }
};

const CHUNK_BYTES = 64 * 1024;

/**
 * The bytes of a file from `start` to `end`, both included, as a body. It is opened at the first read and not before, so an
 * answer nobody reads, a HEAD or a reader already gone, opens nothing. The
 * end, a fault and a reader who leaves each close it.
 */
function bodyOf(file: string, start: number, end: number): ReadableStream<Uint8Array> {
  let at = start;
  let handle: FileHandle | undefined;
  const close = async () => {
    const open = handle;
    handle = undefined;
    await open?.close();
  };
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const from = (handle ??= await open(/* turbopackIgnore: true */ file, "r"));
          const part = new Uint8Array(Math.min(CHUNK_BYTES, end + 1 - at));
          const { bytesRead, buffer } = await from.read(part, 0, part.length, at);
          at += bytesRead;
          if (bytesRead === 0) {
            await close();
            controller.close();
          } else {
            // Throws when the reader left meanwhile, and the catch closes the file.
            controller.enqueue(buffer.subarray(0, bytesRead));
          }
        } catch (err) {
          await close();
          throw err;
        }
      },
      cancel: close,
    },
    { highWaterMark: 0 },
  );
}

async function sizeOf(key: string): Promise<number | null> {
  try {
    const found = await stat(/* turbopackIgnore: true */ finalPath(key));
    return found.isFile() ? found.size : null;
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

export const folderStore: FileStore = {
  async uploadTarget(row) {
    return { url: `/api/attachments/${row.id}/bytes`, headers: putHeaders(row.mime) };
  },
  takeUpload,
  /* The Content-Security-Policy and nosniff of this answer are in
     `next.config.mjs`: Next drops the ones a route sets. This Next also takes
     every route's Content-Length away and sends the body in chunks, so the
     length is said here for the day it lets one through. */
  async answerRead(row, req) {
    const size = await sizeOf(row.key);
    if (size === null) throw new HttpError(404, "File not found.");
    /* A range is for a GET alone. `If-Range` names a version of the file, and
       this answer gives none to name, so nothing can match it. */
    const ranged = req.method === "GET" && !req.headers.has("if-range");
    const range = ranged ? readRange(req.headers.get("range"), size) : null;
    if (range === "outside") {
      throw new HttpError(416, `The file is ${size} bytes, and the range is outside it.`, {
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes */${size}`,
      });
    }
    const { start, end } = range ?? { start: 0, end: size - 1 };
    return new Response(bodyOf(finalPath(row.key), start, end), {
      status: range ? 206 : 200,
      headers: {
        ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
        "Accept-Ranges": "bytes",
        "Content-Type": row.mime,
        "Content-Length": String(end + 1 - start),
        "Content-Disposition": disposition(row.mime, row.name),
        /* `no-transform` keeps Next, and a proxy, from packing the body: the
           bytes of a range are counted in the file as it is stored. */
        "Cache-Control": `private, max-age=${READ_TTL_SECONDS}, no-transform`,
      },
    });
  },
  /* A folder keeps no type beside a file. `takeUpload` let in only the type
     the row names, so that is the type. */
  async storedFile(row) {
    const size = await sizeOf(row.key);
    return size === null ? null : { size, mime: row.mime };
  },
  async firstBytes(row, bytes) {
    const file = await open(/* turbopackIgnore: true */ finalPath(row.key), "r");
    try {
      const head = new Uint8Array(bytes);
      let got = 0;
      while (got < bytes) {
        const { bytesRead } = await file.read(head, got, bytes - got);
        if (bytesRead === 0) break;
        got += bytesRead;
      }
      return head.subarray(0, got);
    } finally {
      await file.close();
    }
  },
  async removeFile(key) {
    const id = idOf(key);
    await rm(/* turbopackIgnore: true */ finalPath(key), { force: true });
    const uploads = await readdir(/* turbopackIgnore: true */ uploadsDir()).catch((err) => {
      if (isMissing(err)) return [] as string[];
      throw err;
    });
    for (const name of uploads.filter((n) => n.startsWith(`${id}.`))) {
      await rm(/* turbopackIgnore: true */ path.join(uploadsDir(), name), { force: true });
    }
  },
  /**
   * Gives a slow upload its time, makes the folder and tries a write, so a
   * folder nobody can write to is said at start.
   */
  async prepareStore() {
    giveUploadsTime();
    const probe = path.join(/* turbopackIgnore: true */ uploadsDir(), `probe.${randomUUID()}`);
    try {
      await mkdir(/* turbopackIgnore: true */ uploadsDir(), { recursive: true });
      await (await open(/* turbopackIgnore: true */ probe, "wx")).close();
      await rm(/* turbopackIgnore: true */ probe, { force: true });
    } catch (err) {
      log("error", "files-folder", {
        message: `The server cannot write to FILES_DIR, ${dir()}, so nobody can attach a file.`,
        dir: dir(),
        error: err as Error,
      });
    }
  },
};
