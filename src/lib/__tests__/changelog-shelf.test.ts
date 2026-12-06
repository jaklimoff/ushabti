import { describe, expect, it, vi } from "vitest";
import { shownIfWhole } from "../changelog";
import { createShelf, KEEP_MS, KEEP_PAGES } from "../changelog-shelf";

describe("the public changelog's shelf", () => {
  it("builds a page once and hands it to every visit after", async () => {
    const shelf = createShelf<string>();
    const build = vi.fn(async () => "page");
    expect(await shelf.get("p", 10, build, 0)).toBe("page");
    expect(await shelf.get("p", 10, build, 1000)).toBe("page");
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("keeps each length of a project apart", async () => {
    const shelf = createShelf<number>();
    expect(await shelf.get("p", 10, async () => 10, 0)).toBe(10);
    expect(await shelf.get("p", 20, async () => 20, 0)).toBe(20);
    expect(await shelf.get("q", 10, async () => 99, 0)).toBe(99);
  });

  it("builds once for visits that arrive together", async () => {
    const shelf = createShelf<string>();
    let done!: (v: string) => void;
    const build = vi.fn(() => new Promise<string>((r) => (done = r)));
    const first = shelf.get("p", 10, build, 0);
    const second = shelf.get("p", 10, build, 0);
    done("page");
    expect(await Promise.all([first, second])).toEqual(["page", "page"]);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("forgets every length of one project on a write, and no other project", async () => {
    const shelf = createShelf<string>();
    await shelf.get("p", 10, async () => "old", 0);
    await shelf.get("p", 20, async () => "old", 0);
    await shelf.get("q", 10, async () => "kept", 0);
    shelf.forget("p");
    expect(await shelf.get("p", 10, async () => "new", 0)).toBe("new");
    expect(await shelf.get("p", 20, async () => "new", 0)).toBe("new");
    expect(await shelf.get("q", 10, async () => "rebuilt", 0)).toBe("kept");
  });

  /* The read a build made may be older than the write, so a build still on
     its way is forgotten as well, and the next visit does not get it. */
  it("forgets a build still on its way", async () => {
    const shelf = createShelf<string>();
    let done!: (v: string) => void;
    const slow = shelf.get("p", 10, () => new Promise<string>((r) => (done = r)), 0);
    shelf.forget("p");
    done("before the write");
    expect(await slow).toBe("before the write");
    expect(await shelf.get("p", 10, async () => "after the write", 0)).toBe("after the write");
  });

  it("drops a page after the time it is kept", async () => {
    const shelf = createShelf<string>();
    await shelf.get("p", 10, async () => "old", 0);
    expect(await shelf.get("p", 10, async () => "new", KEEP_MS - 1)).toBe("old");
    expect(await shelf.get("p", 10, async () => "new", KEEP_MS)).toBe("new");
  });

  it("keeps no failed build, so the next visit tries again", async () => {
    const shelf = createShelf<string>();
    await expect(
      shelf.get("p", 10, async () => Promise.reject(new Error("down")), 0),
    ).rejects.toThrow("down");
    expect(await shelf.get("p", 10, async () => "up", 0)).toBe("up");
  });

  it("keeps at most so many pages, dropping the oldest", async () => {
    const shelf = createShelf<string>();
    for (let i = 0; i <= KEEP_PAGES; i += 1) await shelf.get(`p${i}`, 10, async () => "page", 0);
    expect(shelf.size()).toBe(KEEP_PAGES);
    expect(await shelf.get("p0", 10, async () => "again", 0)).toBe("again");
  });

  /* A stranger who counts up in `?shown=` used to make a new key, and a new
     build, on every visit, and push other projects off the shelf. */
  describe("asked for more than the project has shipped", () => {
    type Page = { entries: number[]; older: number };
    const whole = shownIfWhole;
    const three = async (): Promise<Page> => ({ entries: [1, 2, 3], older: 0 });

    it("keeps the page of all under one key, whatever the count", async () => {
      const shelf = createShelf<Page>(whole);
      const build = vi.fn(three);
      for (const shown of [999990, 10, 50, 990, 123450]) {
        expect((await shelf.get("p", shown, build, 0)).entries).toEqual([1, 2, 3]);
      }
      expect(build).toHaveBeenCalledTimes(1);
      expect(shelf.size()).toBe(1);
    });

    it("pushes no other project off however many counts are asked", async () => {
      const shelf = createShelf<Page>(whole);
      await shelf.get("other", 10, three, 0);
      for (let i = 1; i <= KEEP_PAGES * 2; i += 1) await shelf.get("p", i * 10, three, 0);
      expect(shelf.size()).toBe(2);
      expect(await shelf.get("other", 10, async () => ({ entries: [], older: 0 }), 0)).toEqual({
        entries: [1, 2, 3],
        older: 0,
      });
    });

    /* Sent together, before any build has said how many there are. Each
       count used to make its own key and push the other project out before
       the first answer came back. */
    it("pushes no other project off with a burst of counts sent together", async () => {
      const shelf = createShelf<Page>(whole);
      await shelf.get("other", 10, three, 0);
      const build = vi.fn(three);
      const burst = Array.from({ length: KEEP_PAGES * 2 }, (_, i) =>
        shelf.get("p", (i + 1) * 10, build, 0),
      );
      for (const page of await Promise.all(burst)) expect(page.entries).toEqual([1, 2, 3]);
      expect(build).toHaveBeenCalledTimes(1);
      expect(shelf.size()).toBe(2);
      const again = vi.fn(three);
      await shelf.get("other", 10, again, 0);
      expect(again).not.toHaveBeenCalled();
    });

    it("builds a longer log one page at a time in a burst, and no more", async () => {
      const shelf = createShelf<Page>(whole);
      const all = Array.from({ length: 25 }, (_, i) => i);
      const built: number[] = [];
      const pageOf = (shown: number) => async (): Promise<Page> => {
        built.push(shown);
        return { entries: all.slice(0, shown), older: Math.max(0, all.length - shown) };
      };
      const burst = Array.from({ length: 50 }, (_, i) =>
        shelf.get("p", (i + 1) * 10, pageOf((i + 1) * 10), 0),
      );
      const pages = await Promise.all(burst);
      // 10 and 20 leave older ones off; 30 holds all 25, and every larger count is that page.
      expect(built).toEqual([10, 20, 30]);
      expect(pages.slice(2).every((p) => p.entries.length === 25)).toBe(true);
      expect(shelf.size()).toBe(3);
    });

    it("tries again after a build that failed in a burst", async () => {
      const shelf = createShelf<Page>(whole);
      const down = shelf.get("p", 10, async () => Promise.reject(new Error("down")), 0);
      const after = shelf.get("p", 20, three, 0);
      await expect(down).rejects.toThrow("down");
      expect((await after).entries).toEqual([1, 2, 3]);
    });

    it("keeps a page that left older ones off under its own count", async () => {
      const shelf = createShelf<Page>(whole);
      const part = async (): Promise<Page> => ({ entries: [1], older: 30 });
      await shelf.get("p", 10, part, 0);
      await shelf.get("p", 20, part, 0);
      expect(shelf.size()).toBe(2);
    });

    it("learns the count afresh after a write", async () => {
      const shelf = createShelf<Page>(whole);
      await shelf.get("p", 50, three, 0);
      shelf.forget("p");
      const more = async (): Promise<Page> => ({
        entries: Array.from({ length: 25 }, (_, i) => i),
        older: 0,
      });
      expect((await shelf.get("p", 50, more, 0)).entries).toHaveLength(25);
      expect((await shelf.get("p", 90, more, 0)).entries).toHaveLength(25);
      expect(shelf.size()).toBe(1);
    });
  });
});
