import { describe, expect, it } from "vitest";
import { imageTagsIn, MIN_WIDTH, sizedSource, widthFor } from "../image-size";

const SRC = "/api/attachments/0a1b2c3d-0000-4000-8000-00000000000f";

describe("a sized image", () => {
  it("is written as a tag the first time", () => {
    expect(sizedSource(`![a "shot"](${SRC})`, { src: SRC, alt: 'a "shot"' }, 320)).toBe(
      `<img src="${SRC}" alt="a &quot;shot&quot;" width="320">`,
    );
    expect(sizedSource(`![a \\*b](${SRC})`, { src: SRC, alt: "a \\*b" }, 100)).toBe(
      `<img src="${SRC}" alt="a *b" width="100">`,
    );
  });

  it("changes only its width after that", () => {
    const tag = `<img src="${SRC}" alt="width=9" width="320" />`;
    expect(sizedSource(tag, { src: SRC, alt: "" }, 200)).toBe(
      `<img src="${SRC}" alt="width=9" width="200" />`,
    );
    expect(sizedSource(`<img src="${SRC}">`, { src: SRC, alt: "" }, 90)).toBe(
      `<img src="${SRC}" width="90">`,
    );
  });

  it("stays a tag when the width goes", () => {
    expect(
      sizedSource(`<img src="${SRC}" width='320' alt="a">`, { src: SRC, alt: "a" }, null),
    ).toBe(`<img src="${SRC}" alt="a">`);
    expect(sizedSource(`![a](${SRC})`, { src: SRC, alt: "a" }, null)).toBe(
      `<img src="${SRC}" alt="a">`,
    );
  });

  it("is read back with its words, its address and its width", () => {
    const text = `one <img alt='a &amp; b' src=${SRC} WIDTH="240"> two <img src="${SRC}" width="50%">`;
    expect(imageTagsIn(text)).toEqual([
      {
        index: 4,
        written: `<img alt='a &amp; b' src=${SRC} WIDTH="240">`,
        src: SRC,
        alt: "a & b",
        width: 240,
      },
      // A share is no width the box writes, so it reads as none.
      {
        index: text.indexOf(" two ") + 5,
        written: `<img src="${SRC}" width="50%">`,
        src: SRC,
        alt: "",
        width: null,
      },
    ]);
    expect(imageTagsIn(`<img alt="no source">`)).toEqual([]);
  });

  it("is never narrower than the floor, and goes back past its own width", () => {
    expect(widthFor(10, 1000)).toBe(MIN_WIDTH);
    expect(widthFor(412.6, 1000)).toBe(413);
    expect(widthFor(1000, 1000)).toBe(1000);
    expect(widthFor(1001, 1000)).toBeNull();
    // An image under the floor keeps its own width as the least.
    expect(widthFor(10, 50)).toBe(50);
  });
});
