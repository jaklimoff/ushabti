import "server-only";
import { attachmentConfig } from "./attachments";

/**
 * Where the bytes of a file live, in the app's own words. A route, the sweep
 * and the start of the server ask this module, and none of them knows what
 * kind of store answers.
 *
 * The store is loaded only when somebody asks it something, so a server with
 * files off, or in a folder, never loads the S3 client.
 */

/** Where the uploader sends the bytes with a PUT, and the headers it must send. */
export type UploadTarget = { url: string; headers: Record<string, string> };

export type FileStore = {
  /** Where one file is uploaded: another host's URL, or a path on the board. */
  uploadTarget(row: { id: string; key: string; mime: string; size: number }): Promise<UploadTarget>;
  /**
   * Takes the bytes of an upload whose address is a path on the board. It
   * hands `land` the one act that puts them under the file's own name, and
   * `land` runs it only while the file still waits for its bytes.
   */
  takeUpload(
    row: { key: string; mime: string; size: number },
    req: Request,
    land: (put: () => Promise<void>) => Promise<void>,
  ): Promise<void>;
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
  const config = attachmentConfig();
  if (!config.on) throw new Error("Attachments are off.");
  if (config.store === "folder") return (await import("./storage-folder")).folderStore;
  return (await import("./storage-s3")).s3Store;
}

export const uploadTarget: FileStore["uploadTarget"] = async (row) =>
  (await store()).uploadTarget(row);

export const takeUpload: FileStore["takeUpload"] = async (row, req, land) =>
  (await store()).takeUpload(row, req, land);

export const answerRead: FileStore["answerRead"] = async (row, req) =>
  (await store()).answerRead(row, req);

export const storedFile: FileStore["storedFile"] = async (row) => (await store()).storedFile(row);

export const firstBytes: FileStore["firstBytes"] = async (row, bytes) =>
  (await store()).firstBytes(row, bytes);

export const removeFile: FileStore["removeFile"] = async (key) => (await store()).removeFile(key);

export const prepareStore: FileStore["prepareStore"] = async () => (await store()).prepareStore();
