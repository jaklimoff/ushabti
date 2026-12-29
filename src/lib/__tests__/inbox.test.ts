import { describe, expect, it } from "vitest";
import {
  belowGroup,
  cursorAfter,
  excerptOf,
  isNew,
  joinRows,
  newCount,
  plainOf,
  unbold,
  shortAgo,
  waitedFor,
  waitingFirst,
  whyOf,
} from "@/lib/inbox";
import type { InboxRow } from "@/lib/inbox";

const row = (taskId: string, at: string) => ({ taskId, at }) as InboxRow;

describe("an excerpt", () => {
  it("is plain words on one line, with no Markdown marks", () => {
    expect(plainOf("## Plan\n\n- [x] **bold** and _it_ and `code`\n> [a link](http://x)")).toBe(
      "Plan bold and it and code a link",
    );
    expect(plainOf("keep snake_case_words and 2*3*4")).toBe("keep snake_case_words and 2*3*4");
  });

  it("takes bold off as the old pattern did, on every short mix of marks", () => {
    const old = (text: string) => text.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2");
    const letters = ["*", "_", "a", " ", "\n"];
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647);
    for (let n = 0; n < 5000; n++) {
      let text = "";
      for (let k = next() % 12; k > 0; k--) text += letters[next() % letters.length];
      expect(unbold(text)).toBe(old(text));
    }
    expect(unbold("a **bold** and __this__ too")).toBe("a bold and this too");
  });

  it("keeps the words of a link whose URL holds parens", () => {
    expect(plainOf("see [Bar](https://en.wikipedia.org/wiki/Foo_(bar)) here")).toBe("see Bar here");
  });

  it("takes linear time on 48 KB of unclosed **", () => {
    for (const unit of ["**a ", "**", "__a ", "** ", "[", "<a", "[a](", "[a](("]) {
      const text = unit.repeat(Math.ceil(48_000 / unit.length));
      const started = performance.now();
      plainOf(text);
      expect(performance.now() - started).toBeLessThan(50);
    }
  });

  it("starts at the line that names the reader, and is cut with an ellipsis", () => {
    expect(excerptOf("First line\n\nthen @Ada here", "Ada")).toBe("then @Ada here");
    expect(excerptOf("```\ncode\n```\nwords")).toBe("words");
    const long = excerptOf("word ".repeat(100))!;
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith("…")).toBe(true);
    expect(excerptOf("   ")).toBeNull();
  });

  it("leaves a fenced block of any length out, and keeps the words around it", () => {
    const two = "Look at this:\n```ts\nconst a = 1;\nconst b = 2;\n```\nIt fails here.";
    expect(excerptOf(two)).toBe("Look at this: It fails here.");
    expect(excerptOf("Before\n~~~\none\ntwo\nthree\n~~~\nafter")).toBe("Before after");
    expect(excerptOf("Before\n```\nnever\nclosed")).toBe("Before");
    expect(excerptOf("```\n```\nwords")).toBe("words");
  });

  it("finds a mention that comes after a block of code", () => {
    const text = "Logs:\n```\nline one\nline two\n```\nthen @Ada can you look?";
    expect(excerptOf(text, "Ada")).toBe("then @Ada can you look?");
  });
});

describe("the cursor", () => {
  it("moves to the newest line drawn, never back", () => {
    const rows = [row("a", "2026-12-03T10:00:00.000Z"), row("b", "2026-12-03T09:00:00.000Z")];
    expect(cursorAfter(rows, null)).toBe("2026-12-03T10:00:00.000Z");
    expect(cursorAfter(rows, "2026-12-03T10:00:00.000Z")).toBeNull();
    expect(cursorAfter([], null)).toBeNull();
  });

  it("makes a row new when its newest line came after it", () => {
    const rows = [row("a", "2026-12-03T10:00:00.000Z"), row("b", "2026-12-03T09:00:00.000Z")];
    expect(newCount(rows, "2026-12-03T09:30:00.000Z")).toBe(1);
    expect(newCount(rows, null)).toBe(2);
    expect(isNew(rows[1], "2026-12-03T09:00:00.000Z")).toBe(false);
  });
});

describe("rows", () => {
  it("join a fresh read to the earlier rows held, newest first, one per task", () => {
    const held = [row("a", "2026-12-03T09:00:00.000Z"), row("b", "2026-12-03T08:00:00.000Z")];
    const fresh = [row("b", "2026-12-03T11:00:00.000Z"), row("c", "2026-12-03T10:00:00.000Z")];
    expect(joinRows(fresh, held).map((r) => r.taskId)).toEqual(["b", "c", "a"]);
  });

  it("that wait stand apart, the longest wait first, and not in the list", () => {
    const rows = [
      { ...row("a", "2026-12-03T11:00:00.000Z"), waitingSince: null },
      { ...row("b", "2026-12-03T10:00:00.000Z"), waitingSince: "2026-12-03T10:00:00.000Z" },
      { ...row("c", "2026-12-03T09:30:00.000Z"), waitingSince: "2026-12-03T08:00:00.000Z" },
    ];
    const waiting = waitingFirst(rows);
    expect(waiting.map((r) => r.taskId)).toEqual(["c", "b"]);
    expect(belowGroup(rows, waiting).map((r) => r.taskId)).toEqual(["a"]);
  });

  it("say why a comment reaches the reader", () => {
    expect(whyOf({ holds: ["Reviewer"], follows: "commented" })).toBe("You are Reviewer");
    expect(whyOf({ holds: [], follows: "mentioned" })).toBe("You were mentioned");
    expect(whyOf({ holds: [], follows: "commented" })).toBe("You commented");
    expect(whyOf({ holds: [], follows: "set" })).toBeNull();
    expect(whyOf({ holds: [], follows: "followed" })).toBe("You follow this");
    expect(whyOf({ holds: ["Reviewer"], follows: "followed" })).toBe("You are Reviewer");
  });

  it("say how long ago in short words, then the day in the zone", () => {
    // A Thursday.
    const now = Date.parse("2026-12-03T12:00:00.000Z");
    expect(shortAgo("2026-12-03T11:35:00.000Z", now, "UTC")).toBe("25m");
    expect(shortAgo("2026-12-03T09:00:00.000Z", now, "UTC")).toBe("3h");
    expect(shortAgo("2026-12-02T09:00:00.000Z", now, "UTC")).toBe("Yesterday");
    expect(shortAgo("2026-11-30T09:00:00.000Z", now, "UTC")).toBe("Mon");
    expect(shortAgo("2026-11-01T09:00:00.000Z", now, "UTC")).toBe("1 Nov");
    // Yesterday is the project's day: 01:00 in Tokyo on the 3rd is the 3rd there.
    expect(shortAgo("2026-12-02T09:00:00.000Z", now, "Asia/Tokyo")).toBe("Yesterday");
    expect(waitedFor("2026-12-03T11:35:00.000Z", now)).toBe("25m");
    expect(waitedFor("2026-12-01T11:00:00.000Z", now)).toBe("2d");
  });
});
