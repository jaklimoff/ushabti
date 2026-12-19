import { describe, expect, it } from "vitest";
import { markdownHtml } from "./markdown-html";
import type { MentionChip } from "@/lib/mention-chips";

/* What reaches the page of a text somebody wrote: no image of another site
   is loaded, and no `data-*` attribute of theirs fakes one of the board's. */
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const IMAGE = { id: ID, name: "shot.png", mime: "image/png", size: 10 };
const links = { projectId: "p1", projectKey: "USH", keys: ["USH-12"] };

const ANA: Omit<MentionChip, "index"> = {
  id: "u1",
  name: "Ana Lee",
  written: "@Ana",
  color: "#336699",
  emoji: null,
  kind: "human",
  tone: "member",
};

const drawn = (html: string) => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return box;
};

describe("markdownHtml", () => {
  it("draws a known key as a chip with its title, and each state", () => {
    const facts = new Map([
      [
        "USH-12",
        { title: "New folder <is> not obvious", state: "open" as const, accent: "#e0574d" },
      ],
      ["USH-13", { title: "Sign-up asks last", state: "over" as const, accent: "#4f8a5b" }],
      ["USH-14", { title: "Five questions", state: "archived" as const, accent: null }],
    ]);
    const known = { ...links, keys: ["USH-12", "USH-13", "USH-14"], facts };
    const box = drawn(
      markdownHtml("see ush-12, USH-13, USH-14, USH-99, `USH-12` and [x](/USH-12)", known, null),
    );
    const chips = [...box.querySelectorAll<HTMLElement>("a[data-key-chip]")];
    expect(chips.map((c) => [c.dataset.taskKey, c.dataset.keyChip])).toEqual([
      ["USH-12", "open"],
      ["USH-13", "over"],
      ["USH-14", "archived"],
    ]);
    const [open, , archived] = chips;
    expect(open.getAttribute("href")).toBe("/p/p1?task=USH-12");
    expect(open.title).toBe("USH-12 New folder <is> not obvious");
    // The key as the board writes it; a copy carries the words as written.
    expect(open.querySelector("[data-key-code]")!.textContent).toBe("USH-12");
    expect(open.dataset.written).toBe("ush-12");
    expect(open.querySelector("[data-key-title]")!.textContent).toBe("New folder <is> not obvious");
    expect(open.querySelector("[data-key-square]")).not.toBeNull();
    // No colour, no square; the colour itself is painted from the board.
    expect(archived.querySelector("[data-key-square]")).toBeNull();
    expect(archived.querySelector("[data-key-archived]")!.textContent).toBe("archived");
    expect(box.querySelector("code")!.textContent).toBe("USH-12");
    expect(box.textContent).toContain("USH-99");
  });

  it("keeps no chip a text wrote by hand", () => {
    const box = drawn(
      markdownHtml(
        '<a href="/x" data-key-chip="open" data-task-key="USH-12">USH-12</a>',
        links,
        null,
      ),
    );
    expect(box.querySelector("[data-key-chip]")).toBeNull();
    expect(box.querySelector("[data-task-key]")).toBeNull();
  });

  it("draws an outside image as a link to it, with its alt text or its address", () => {
    const box = drawn(
      markdownHtml(
        '![a cat](https://evil.example/cat.png)\n\n<img src="https://evil.example/x.png" width="20">',
        null,
        null,
      ),
    );
    expect(box.querySelector("img")).toBeNull();
    const [named, bare] = box.querySelectorAll("a");
    expect(named.getAttribute("href")).toBe("https://evil.example/cat.png");
    expect(named.textContent).toBe("a cat");
    expect(bare.getAttribute("href")).toBe("https://evil.example/x.png");
    expect(bare.textContent).toBe("https://evil.example/x.png");
  });

  it("draws an image of any other scheme as its words and no link", () => {
    const box = drawn(
      markdownHtml(
        '<img src="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==" alt="a page">\n\n<img src="data:image/png;base64,iVBORw0KGgo=">\n\n<img src="HTTP://ok.example/a.png" alt="up">',
        null,
        null,
      ),
    );
    expect(box.querySelector("img")).toBeNull();
    const a = box.querySelectorAll("a");
    expect(a).toHaveLength(1);
    expect(a[0].getAttribute("href")).toBe("HTTP://ok.example/a.png");
    expect(box.textContent).toContain("a page");
    expect(box.textContent).toContain("data:image/png;base64,iVBORw0KGgo=");
    expect(box.innerHTML).not.toContain('href="data:');
  });

  it("draws an image of this board, plain or sized", () => {
    const box = drawn(
      markdownHtml(
        `![shot](/api/attachments/${ID})\n\n<img src="/api/attachments/${ID}" alt="s" width="300">`,
        null,
        [IMAGE],
      ),
    );
    const imgs = box.querySelectorAll("img");
    expect(imgs).toHaveLength(2);
    expect(imgs[1].getAttribute("width")).toBe("300");
    expect(box.querySelector("a")).toBeNull();
  });

  it("lets no srcset and no background through", () => {
    const html = markdownHtml(
      `<img src="/api/attachments/${ID}" srcset="https://evil.example/a.png 2x">\n\n<table><tr><td background="https://evil.example/b.png">x</td></tr></table>`,
      null,
      [IMAGE],
    );
    expect(html).not.toContain("srcset");
    expect(html).not.toContain("background");
    expect(html).not.toContain("evil.example");
  });

  it("drops every data attribute somebody wrote, and keeps the renderer's", () => {
    const box = drawn(
      markdownHtml(
        [
          '<a href="https://evil.example" data-task-key="USH-12">fake</a>',
          '<span data-mention="u1" data-own="guess"><span data-mention-face="">AL</span>Ana</span>',
          "Waits on USH-12, @Ana",
          "",
          "- [x] done",
        ].join("\n"),
        links,
        null,
        (text) => (text.includes("@Ana") ? [{ ...ANA, index: text.indexOf("@Ana") }] : []),
      ),
    );
    const keys = box.querySelectorAll("[data-task-key]");
    expect(keys).toHaveLength(1);
    expect(keys[0].textContent).toBe("USH-12");
    const fake = Array.from(box.querySelectorAll("a")).find((a) => a.textContent === "fake")!;
    expect(fake.getAttribute("href")).toBe("https://evil.example");
    expect(fake.attributes).toHaveLength(1);
    expect(box.querySelectorAll("[data-mention]")).toHaveLength(1);
    expect(box.querySelectorAll("[data-mention-face]")).toHaveLength(1);
    expect(box.querySelectorAll("[data-task-box]")).toHaveLength(1);
    expect(box.querySelector("[data-own]")).toBeNull();
  });

  /* A tag the text left open, where marked passes the text raw, swallows the
     tag the renderer draws after it, mark and all. The open tag's own
     attributes come first, so it is still not the renderer's. */
  const who = (text: string) =>
    text.includes("@Ana") ? [{ ...ANA, index: text.indexOf("@Ana") }] : [];

  it("keeps no data-task-key on a tag in a kbd that swallowed a key", () => {
    const box = drawn(
      markdownHtml(
        '<kbd> <a href="//tracker.example/page" data-task-key="USH-1" @ USH-12 >fake</a>',
        links,
        null,
      ),
    );
    const fake = Array.from(box.querySelectorAll("a")).find(
      (a) => a.getAttribute("href") === "//tracker.example/page",
    );
    expect(fake).toBeDefined();
    expect(fake!.hasAttribute("data-task-key")).toBe(false);
    expect(box.querySelector('[data-task-key="USH-1"]')).toBeNull();
  });

  it("keeps no data-mention on a tag in a kbd that swallowed a chip", () => {
    const box = drawn(
      markdownHtml('<kbd> <span data-mention="u9" @ @Ana >fake</span>', links, null, who),
    );
    expect(box.querySelector('[data-mention="u9"]')).toBeNull();
  });

  it("keeps no data-mention on a tag left open across a block", () => {
    const box = drawn(
      markdownHtml('<kbd><span data-mention="u9" x="\n\nHi @Ana', links, null, who),
    );
    expect(box.querySelector('[data-mention="u9"]')).toBeNull();
  });

  it("keeps no data-mention on a div that swallowed a removed file's line", () => {
    const box = drawn(
      markdownHtml(`<div data-mention="u9" <img src="/api/attachments/${ID}"> >`, null, [
        { ...IMAGE, removed: "Removed" },
      ]),
    );
    expect(box.querySelector("[data-mention]")).toBeNull();
    expect(box.querySelector("[data-own]")).toBeNull();
  });

  it("draws an outside image inside a link as its words", () => {
    const box = drawn(
      markdownHtml("[![build](https://x.example/i.png)](https://ci.example)", null, null),
    );
    const a = box.querySelectorAll("a");
    expect(a).toHaveLength(1);
    expect(a[0].getAttribute("href")).toBe("https://ci.example");
    expect(a[0].textContent).toBe("build");
  });

  it("keeps the quiet line of a removed file", () => {
    const box = drawn(
      markdownHtml(`![shot](/api/attachments/${ID})`, null, [{ ...IMAGE, removed: "Removed" }]),
    );
    expect(box.querySelector("[data-file-removed]")?.textContent).toBe("Removed");
  });
});
