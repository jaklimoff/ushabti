import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => ({ s3: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/storage-s3", () => {
  loaded.s3 += 1;
  return { s3Store: { removeFile: async () => undefined } };
});

const { removeFile } = await import("@/lib/storage");

/** The seam: the app asks `storage.ts`, and only that loads a store. */
describe("the file store", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("loads the S3 client only when files are on and somebody asks", async () => {
    vi.stubEnv("S3_BUCKET", "");
    vi.stubEnv("FILES_DIR", "");
    await expect(removeFile("a")).rejects.toThrow("Attachments are off.");
    expect(loaded.s3).toBe(0);

    for (const [k, v] of Object.entries({ S3_BUCKET: "b", S3_ACCESS_KEY: "k", S3_SECRET_KEY: "s" }))
      vi.stubEnv(k, v);
    await removeFile("a");
    expect(loaded.s3).toBe(1);
  });

  it("is the only way to S3: nothing else imports its client, signs a URL or loads its module", () => {
    const src = path.resolve(process.cwd(), "src");
    const speaks = /@aws-sdk\/|\bpresign(?:Put|Get)\b|\bgetSignedUrl\b|storage-s3["']/;
    const files = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .filter((f) => speaks.test(readFileSync(path.join(src, f), "utf8")));
    expect(files.sort()).toEqual(["lib/storage-s3.ts", "lib/storage.ts"]);
  });
});
