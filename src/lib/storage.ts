import "server-only";
import { attachmentConfig } from "./attachments";

/**
 * Where the bytes of a file live, in the app's own words. A route, the sweep
 * and the start of the server ask this module, and none of them knows what
 * kind of store answers.
 *
 * The store is loaded only when somebody asks it something, so a server with
 * files off never loads the S3 client.
 */

/** Where the uploader sends the bytes with a PUT, and the headers it must send. */
export type UploadTarget = { url: string; headers: Record<string, string> };

export type FileStore = {
  /** Where one file is uploaded: another host's URL, or a path on the board. */
  uploadTarget(row: { id: string; key: string; mime: string; size: number }): Promise<UploadTarget>;
  /** The whole answer to a read. The caller has checked who may read. */
  answerRead(
    row: { key: string; mime: string; name: string; size: number },
    req: Request,
  ): Promise<Response>;
  /** What is stored under a row, or null when nothing is. */
  storedFile(row: { key: string; mime: string }): Promise<{ size: number; mime: string } | null>;
  /** The first bytes of a stored file, for the size of an image. */
  firstBytes(row: { key: string }, bytes: number): Promise<Uint8Array>;
  /** Removes a file by its key: its row may be gone. Nothing there is removed already. */
  removeFile(key: string): Promise<void>;
  /** Gets the store ready, once, as the server starts. */
  prepareStore(): Promise<void>;
};

async function store(): Promise<FileStore> {
  if (!attachmentConfig().on) throw new Error("Attachments are off.");
  return (await import("./storage-s3")).s3Store;
}

export const uploadTarget: FileStore["uploadTarget"] = async (row) =>
  (await store()).uploadTarget(row);

export const answerRead: FileStore["answerRead"] = async (row, req) =>
  (await store()).answerRead(row, req);

export const storedFile: FileStore["storedFile"] = async (row) => (await store()).storedFile(row);

export const firstBytes: FileStore["firstBytes"] = async (row, bytes) =>
  (await store()).firstBytes(row, bytes);

export const removeFile: FileStore["removeFile"] = async (key) => (await store()).removeFile(key);

export const prepareStore: FileStore["prepareStore"] = async () => (await store()).prepareStore();
