import { describe, expect, it, vi } from "vitest";
import { keyFactsOf, keyFactsSource, keyTip, readKeyFacts, writeKeyFacts } from "../key-chips";
import { keyLinksIn } from "../task-keys";

const tasks = [
  { key: "USH-1", title: "Open one", over: false, accent: "#e0574d" },
  { key: "USH-2", title: "Done one", over: true, accent: null },
];
const archived = [{ key: "USH-3", title: "Gone one" }];
const facts = () => keyFactsOf(tasks, archived, (t) => ({ over: t.over, accent: t.accent }));

describe("key chips", () => {
  it("reads each task's state, and an archived task as archived with no colour", () => {
    expect([...facts()]).toEqual([
      ["USH-1", { title: "Open one", state: "open", accent: "#e0574d" }],
      ["USH-2", { title: "Done one", state: "over", accent: null }],
      ["USH-3", { title: "Gone one", state: "archived", accent: null }],
    ]);
  });

  it("puts the key and the whole title in the tooltip", () => {
    const all = facts();
    expect(keyTip("USH-1", all.get("USH-1")!)).toBe("USH-1 Open one");
    expect(keyTip("USH-3", all.get("USH-3")!)).toBe("USH-3 Gone one (archived)");
  });

  it("hands a key link its facts, in any letter case", () => {
    const links = { projectId: "p", projectKey: "USH", keys: ["USH-1", "USH-9"], facts: facts() };
    const found = keyLinksIn("ush-1 and USH-9", links);
    expect(found.map((l) => [l.written, l.facts?.title ?? null])).toEqual([
      ["ush-1", "Open one"],
      ["USH-9", null],
    ]);
  });

  it("writes only the keys asked for, and reads them back", () => {
    const written = writeKeyFacts(facts(), ["USH-2", "USH-7"]);
    expect([...readKeyFacts(written)]).toEqual([
      ["USH-2", { title: "Done one", state: "over", accent: null }],
    ]);
    expect(readKeyFacts("").size).toBe(0);
  });

  it("tells its readers of a new read, and what one key reads changes only with that task", () => {
    const source = keyFactsSource(facts());
    const tell = vi.fn();
    const stop = source.subscribe(tell);
    const before = source.writtenFor(["USH-1"]);
    const all = source.written();

    tasks[1] = { ...tasks[1], title: "Done one, renamed" };
    source.set(facts());
    expect(tell).toHaveBeenCalledTimes(1);
    expect(source.writtenFor(["USH-1"])).toBe(before);
    expect(source.written()).not.toBe(all);
    expect(source.writtenFor(["USH-2"])).toContain("Done one, renamed");

    stop();
    source.set(facts());
    expect(tell).toHaveBeenCalledTimes(1);
  });
});
