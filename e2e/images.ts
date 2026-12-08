import { crc32, deflateSync } from "node:zlib";
import { expect, type APIRequestContext } from "@playwright/test";

/* The images the specs of the viewer and of a sized image upload. */

/* A PNG of one colour, of any size, so one is larger than the window. */
export function png(width: number, height: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Uploads one PNG to the task, or null when this server has no bucket. */
export async function upload(
  request: APIRequestContext,
  taskId: string,
  name: string,
  bytes: Buffer,
): Promise<string | null> {
  const asked = await request.post(`/api/tasks/${taskId}/attachments`, {
    data: { name, mime: "image/png", size: bytes.length },
  });
  if (!process.env.CI && asked.status() === 503) return null;
  expect(asked.status()).toBe(201);
  const { id, uploadUrl, headers } = (await asked.json()) as {
    id: string;
    uploadUrl: string;
    headers: Record<string, string>;
  };
  // A cold store may still be making its bucket.
  await expect
    .poll(
      async () => {
        try {
          return (await request.put(uploadUrl, { headers, data: bytes })).status();
        } catch {
          return 0;
        }
      },
      { timeout: 60_000 },
    )
    .toBe(200);
  expect((await request.post(`/api/attachments/${id}/ready`)).status()).toBe(200);
  return id;
}
