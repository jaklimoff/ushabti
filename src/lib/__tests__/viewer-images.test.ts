import { describe, expect, it } from "vitest";
import { viewerImages } from "@/lib/viewer-images";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const C = "cccccccc-0000-4000-8000-000000000003";
const V = "dddddddd-0000-4000-8000-000000000004";
const file = (id: string, mime = "image/png") => ({
  id,
  name: `${id.slice(0, 1)}.png`,
  mime,
  url: `/api/attachments/${id}`,
});

describe("viewerImages", () => {
  it("takes the description, then the comments, then the strip, each once", () => {
    const got = viewerImages(
      `see ![b](/api/attachments/${B})`,
      [`![a](/api/attachments/${A}) and ![b](/api/attachments/${B})`],
      [file(C), file(A), file(B)],
    );
    expect(got.map((i) => i.id)).toEqual([B, A, C]);
  });

  it("leaves out a video, an outside address and a file of no task", () => {
    const got = viewerImages(
      `![v](/api/attachments/${V}) ![x](https://example.com/x.png) ![c](/api/attachments/${C})`,
      [],
      [file(V, "video/mp4"), file(A)],
    );
    expect(got.map((i) => i.id)).toEqual([A]);
  });

  it("reads an address in angle brackets and in any case", () => {
    const got = viewerImages(`![a](</api/attachments/${A.toUpperCase()}>)`, [], [file(B), file(A)]);
    expect(got.map((i) => i.id)).toEqual([A, B]);
  });

  it("reads a sized image where it stands among the rest", () => {
    const got = viewerImages(
      `![b](/api/attachments/${B})\n<img src="/api/attachments/${A}" alt="a" width="200">`,
      [],
      [file(A), file(B)],
    );
    expect(got.map((i) => i.id)).toEqual([B, A]);
  });
});
