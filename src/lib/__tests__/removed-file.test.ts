import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { previewContextFor } from "../live-context";
import { focusIs, livePreview, pieces, previewContext } from "../live-markdown";
import { renderMarkdown } from "../markdown-render";
import { goingLine, removedLine, withRemoved } from "../removed-file";

const ID = "0b6c3d8e-9a41-4f7e-8a39-2c1d5e6f7a80";
const ARCHIVED = "2026-12-13T10:00:00.000Z";
const REMOVED = "2027-01-12T11:00:00.000Z";
const NOW = Date.parse("2027-01-20T00:00:00.000Z");

const video = { id: ID, name: "bug-repro.mov", mime: "video/quicktime", size: 10 };

describe("the line a removed file reads as", () => {
  it("names the file, the days after archive and the day", () => {
    expect(removedLine({ ...video, removedAt: REMOVED }, ARCHIVED, "Europe/Berlin", NOW)).toBe(
      "▶ bug-repro.mov — removed 30 days after archive (12 Jan)",
    );
  });

  it("reads the day in the project's zone", () => {
    const late = "2027-01-12T23:30:00.000Z";
    expect(removedLine({ ...video, removedAt: late }, ARCHIVED, "Asia/Tokyo", NOW)).toContain(
      "(13 Jan)",
    );
  });

  it("says one day, and an image and any other file have their own mark", () => {
    const image = { name: "a.png", mime: "image/png", removedAt: "2026-12-14T11:00:00.000Z" };
    expect(removedLine(image, ARCHIVED, "UTC", NOW)).toBe(
      "▣ a.png — removed 1 day after archive (14 Dec 2026)",
    );
    const pdf = { name: "plan.pdf", mime: "application/pdf", removedAt: REMOVED };
    expect(removedLine(pdf, ARCHIVED, "UTC", NOW)).toMatch(/^▤ plan\.pdf — /);
  });

  it("says only the day for a task that is not archived", () => {
    expect(removedLine({ ...video, removedAt: REMOVED }, null, "UTC", NOW)).toBe(
      "▶ bug-repro.mov — removed on 12 Jan",
    );
  });

  it("is nothing for a file that is there", () => {
    expect(removedLine({ ...video, removedAt: null }, ARCHIVED, "UTC")).toBeNull();
  });
});

describe("a removed file in the markdown", () => {
  const [file] = withRemoved([{ ...video, removedAt: REMOVED }], ARCHIVED, "Europe/Berlin");
  const line = file.removed!;

  it("is one quiet line on the page, never a player", () => {
    const html = renderMarkdown(`![bug-repro.mov](/api/attachments/${ID})`, null, [file]);
    expect(html).toBe(`<p><span data-file-removed="">${line}</span></p>\n`);
    expect(html).not.toContain("<video");
  });

  it("is the same line for a sized image written as a tag", () => {
    const image = withRemoved(
      [{ ...video, name: "a.png", mime: "image/png", removedAt: REMOVED }],
      ARCHIVED,
      "UTC",
    )[0];
    const html = renderMarkdown(`<img src="/api/attachments/${ID}" alt="a" width="300">`, null, [
      image,
    ]);
    expect(html).toContain(`<span data-file-removed="">${image.removed}</span>`);
    expect(html).not.toContain("<img");
  });

  it("reads in the box as it reads on the page", () => {
    const doc = `![bug-repro.mov](/api/attachments/${ID})\n\n`;
    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [livePreview(), previewContext.of(previewContextFor([file], null))],
    }).update({ effects: focusIs.of(true) }).state;
    const drawn = pieces(state).filter((p) => p.kind === "removed");
    expect(drawn).toEqual([{ kind: "removed", from: 0, to: doc.length - 2, words: line }]);
  });

  it("reads the same in the box for a sized tag", () => {
    const image = withRemoved(
      [{ ...video, name: "a.png", mime: "image/png", removedAt: REMOVED }],
      ARCHIVED,
      "UTC",
    )[0];
    const tag = `<img src="/api/attachments/${ID}" alt="a" width="300">`;
    const doc = `${tag}\n\n`;
    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [livePreview(), previewContext.of(previewContextFor([image], null))],
    }).update({ effects: focusIs.of(true) }).state;
    expect(pieces(state).filter((p) => p.kind === "removed" || p.kind === "image")).toEqual([
      { kind: "removed", from: 0, to: tag.length, words: image.removed },
    ]);
  });
});

describe("when an archived task's files go", () => {
  const rules = { video: 25, image: 60, other: "keep" as const };
  const at = Date.parse("2026-12-20T00:00:00.000Z");
  const png = { name: "a.png", mime: "image/png", removedAt: null };
  const pdf = { name: "a.pdf", mime: "application/pdf", removedAt: null };
  const mov = { ...video, removedAt: null };

  it("names each kind on the task and its day, once", () => {
    expect(goingLine([mov, png, pdf], ARCHIVED, rules, "Europe/Berlin", at)).toBe(
      "Videos on this task are removed on 7 Jan 2027, images on 11 Feb 2027.",
    );
    expect(goingLine([pdf, mov], ARCHIVED, rules, "Europe/Berlin", at)).toBe(
      "Videos on this task are removed on 7 Jan 2027.",
    );
  });

  it("says nothing for a task that is not archived, a kind that keeps or a file already gone", () => {
    expect(goingLine([mov], null, rules, "Europe/Berlin", at)).toBeNull();
    expect(goingLine([pdf], ARCHIVED, rules, "Europe/Berlin", at)).toBeNull();
    expect(
      goingLine([{ ...mov, removedAt: REMOVED }], ARCHIVED, rules, "Europe/Berlin", at),
    ).toBeNull();
  });

  it("a day already past says the next pass", () => {
    expect(goingLine([mov], ARCHIVED, rules, "Europe/Berlin", NOW)).toBe(
      "Videos on this task are removed within the hour.",
    );
  });
});
