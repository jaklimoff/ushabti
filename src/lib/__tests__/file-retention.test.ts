import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILE_RETENTION,
  fileKindOf,
  readFileRetention,
  retentionRefused,
} from "@/lib/file-retention";

describe("readFileRetention", () => {
  it("answers the defaults for nothing at all", () => {
    expect(DEFAULT_FILE_RETENTION).toEqual({ video: 30, image: "keep", other: "keep" });
    for (const raw of [null, undefined, "keep", 7, [], {}]) {
      expect(readFileRetention(raw)).toEqual(DEFAULT_FILE_RETENTION);
    }
  });

  it("keeps what it can read and defaults the rest", () => {
    expect(readFileRetention({ video: "keep", image: 14 })).toEqual({
      video: "keep",
      image: 14,
      other: "keep",
    });
    expect(readFileRetention({ other: 3650 })).toEqual({ video: 30, image: "keep", other: 3650 });
  });

  it("reads an unknown word or kind as the default", () => {
    expect(readFileRetention({ video: "forever", image: "delete", audio: 5 })).toEqual(
      DEFAULT_FILE_RETENTION,
    );
    expect(readFileRetention({ video: "30" })).toEqual(DEFAULT_FILE_RETENTION);
  });

  it("reads days out of range as the default", () => {
    for (const days of [0, -1, 3651, 2.5, Number.NaN, Infinity]) {
      expect(readFileRetention({ video: days, image: days, other: days })).toEqual(
        DEFAULT_FILE_RETENTION,
      );
    }
    expect(readFileRetention({ video: 1 }).video).toBe(1);
  });
});

describe("retentionRefused", () => {
  it("takes a rule of the kinds it knows", () => {
    expect(retentionRefused({ video: "keep", image: 1, other: 3650 })).toBeNull();
    expect(retentionRefused({})).toBeNull();
  });

  it("refuses what the reader would forgive", () => {
    expect(retentionRefused(null)).toMatch(/each kind/);
    expect(retentionRefused({ audio: 5 })).toMatch(/no kind of file called audio/);
    expect(retentionRefused({ video: 0 })).toBe(
      "Videos are kept, or deleted 1 to 3650 days after the task is archived.",
    );
    expect(retentionRefused({ image: "forever" })).toMatch(/^Images/);
  });
});

describe("fileKindOf", () => {
  it("says a video, an image or another file", () => {
    expect(fileKindOf("video/mp4")).toBe("video");
    expect(fileKindOf("VIDEO/QuickTime")).toBe("video");
    expect(fileKindOf("image/png")).toBe("image");
    expect(fileKindOf("image/JPEG")).toBe("image");
    /* An SVG is served as a download, so it is not an image here. */
    expect(fileKindOf("image/svg+xml")).toBe("other");
    expect(fileKindOf("application/pdf")).toBe("other");
    expect(fileKindOf("text/plain")).toBe("other");
  });
});
