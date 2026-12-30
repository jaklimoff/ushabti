import "server-only";
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import {
  attachmentConfig,
  getInput,
  putHeaders,
  putInput,
  READ_TTL_SECONDS,
  UPLOAD_TTL_SECONDS,
  type AttachmentConfig,
} from "./attachments";
import { HttpError } from "./auth";
import { log } from "./log";
import type { FileStore } from "./storage";

/**
 * The only module that speaks S3, and one of the stores behind `storage.ts`,
 * which is the only module that loads it. It signs URLs and asks about
 * objects; it never carries a file's bytes, apart from the first few of an
 * image, which hold its width and height.
 */

type On = Extract<AttachmentConfig, { on: true; store: "s3" }>;

let cached: { config: On; client: S3Client } | null = null;

function client(config: On): S3Client {
  if (cached && sameBucket(cached.config, config)) return cached.client;
  const made = new S3Client({
    endpoint: config.endpoint ?? undefined,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    /* The SDK otherwise signs a checksum into every PUT, which a browser
       cannot send and MinIO or Spaces may not check the same way. */
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    /* Both default to none, and a store that takes the socket and says
       nothing held a request for ever. A request timeout only warns unless
       it is told to throw. */
    requestHandler: {
      connectionTimeout: 5_000,
      requestTimeout: 15_000,
      throwOnRequestTimeout: true,
    },
  });
  cached = { config, client: made };
  return made;
}

function sameBucket(a: On, b: On): boolean {
  return (
    a.endpoint === b.endpoint &&
    a.region === b.region &&
    a.bucket === b.bucket &&
    a.accessKey === b.accessKey &&
    a.secretKey === b.secretKey &&
    a.forcePathStyle === b.forcePathStyle
  );
}

function on(): On {
  const config = attachmentConfig();
  if (!config.on || config.store !== "s3") throw new Error("No bucket is set.");
  return config;
}

/* What a store answers when the bucket is there. "Exists" can mean somebody
   else's, but then every PUT fails anyway, and says so better. */
const BUCKET_THERE = new Set(["BucketAlreadyOwnedByYou", "BucketAlreadyExists"]);

/**
 * Makes the bucket, once, as the server starts. A local store starts empty,
 * and a helper container that made the bucket was one more image to pull. A
 * store that does not answer yet, or answers 5xx while it starts, is asked
 * again for about a minute, and never past `deadlineMs`: in Docker it may
 * start after the app. AccessDenied
 * is quiet, because a production key is often scoped to a bucket somebody else
 * made. Any other refusal is logged, a wrong key among them, and the routes still say what is wrong
 * when somebody uploads.
 */
export async function ensureBucket({
  tries = 30,
  waitMs = 2000,
  deadlineMs = 120_000,
}: { tries?: number; waitMs?: number; deadlineMs?: number } = {}): Promise<void> {
  const config = on();
  const deadline = Date.now() + deadlineMs;
  const input = {
    Bucket: config.bucket,
    // us-east-1 is the one region S3 refuses to be named in.
    ...(config.region === "us-east-1"
      ? {}
      : { CreateBucketConfiguration: { LocationConstraint: config.region as never } }),
  };
  for (let attempt = 1; ; attempt++) {
    try {
      await client(config).send(new CreateBucketCommand(input), {
        abortSignal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      });
      return;
    } catch (err) {
      const name = (err as { name?: string }).name ?? "";
      if (BUCKET_THERE.has(name)) return;
      // Only AccessDenied: a wrong key answers 403 too, and must be said.
      if (name === "AccessDenied") return;
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      const final = status !== undefined && status < 500;
      if (final || attempt >= tries || Date.now() + waitMs >= deadline) {
        log("warn", "bucket", { bucket: config.bucket, error: (err as Error).message });
        return;
      }
      await new Promise((done) => setTimeout(done, waitMs));
    }
  }
}

/** A PUT good for ten minutes, bound to the object, its mime and its length. */
async function presignPut(row: { key: string; mime: string; size: number }) {
  const config = on();
  return getSignedUrl(client(config), new PutObjectCommand(putInput(config.bucket, row)), {
    expiresIn: UPLOAD_TTL_SECONDS,
    signableHeaders: new Set(["content-type", "content-length"]),
  });
}

/** A GET good for five minutes, inline or a download by the mime. */
async function presignGet(row: { key: string; mime: string; name: string }) {
  const config = on();
  return getSignedUrl(client(config), new GetObjectCommand(getInput(config.bucket, row)), {
    expiresIn: READ_TTL_SECONDS,
  });
}

/* The SDK tries a timed-out request three times, so a request timeout alone
   still held a route for 45 s. This is the whole call's budget, tries and
   all; the retry policy itself stays the SDK's. */
const CALL_BUDGET_MS = 18_000;
const budget = () => ({ abortSignal: AbortSignal.timeout(CALL_BUDGET_MS) });

/* A store that times out or fails on its side is not an answer about the
   object, so the route says to try again rather than 500. */
function unanswered(err: unknown): unknown {
  const name = (err as { name?: string }).name;
  const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  if (name === "TimeoutError" || name === "AbortError" || (status !== undefined && status >= 500)) {
    return new HttpError(503, "The file store did not answer. Try again in a moment.", {
      "Retry-After": "5",
    });
  }
  return err;
}

/** What the bucket holds under a key, or null when it holds nothing. */
export async function headObject(key: string): Promise<{ size: number; mime: string } | null> {
  const config = on();
  try {
    const head = await client(config).send(
      new HeadObjectCommand({ Bucket: config.bucket, Key: key }),
      budget(),
    );
    return { size: head.ContentLength ?? 0, mime: (head.ContentType ?? "").toLowerCase() };
  } catch (err) {
    const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404 || (err as { name?: string }).name === "NotFound") return null;
    throw unanswered(err);
  }
}

/** The first bytes of an object, for the size of an image. */
async function readHead(key: string, bytes: number): Promise<Uint8Array> {
  const config = on();
  try {
    const answer = await client(config).send(
      new GetObjectCommand({ Bucket: config.bucket, Key: key, Range: `bytes=0-${bytes - 1}` }),
      budget(),
    );
    return answer.Body ? await answer.Body.transformToByteArray() : new Uint8Array();
  } catch (err) {
    throw unanswered(err);
  }
}

/** Removes an object. A key that holds nothing is removed already. */
async function removeObject(key: string): Promise<void> {
  const config = on();
  try {
    await client(config).send(
      new DeleteObjectCommand({ Bucket: config.bucket, Key: key }),
      budget(),
    );
  } catch (err) {
    throw unanswered(err);
  }
}

export const s3Store: FileStore = {
  async uploadTarget(row) {
    return { url: await presignPut(row), headers: putHeaders(row.mime) };
  },
  async takeUpload() {
    throw new HttpError(404, "This server takes a file at the address its upload was given.");
  },
  async answerRead(row) {
    const res = NextResponse.redirect(await presignGet(row), 302);
    // The signed URL is the caller's for five minutes, and nobody else's.
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  },
  storedFile: (row) => headObject(row.key),
  firstBytes: (row, bytes) => readHead(row.key, bytes),
  removeFile: removeObject,
  prepareStore: () => ensureBucket(),
};
