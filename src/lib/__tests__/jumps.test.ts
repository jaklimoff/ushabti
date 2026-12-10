import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addRecent,
  jumpSays,
  jumpSections,
  loadRecent,
  namedBy,
  readRecent,
  recentHits,
  saveRecent,
  type Jump,
  type RecentHit,
} from "../jumps";
import type { SearchHit, Searchable } from "../search";

const task = (id: string, key = id.toUpperCase()): Searchable => ({
  id,
  number: 1,
  key,
  title: `Task ${id}`,
  position: "a",
});
const hit = (id: string): SearchHit => ({ task: task(id), snippet: null });
const recent = (id: string, openedAt: string | null = null): RecentHit => ({
  ...hit(id),
  openedAt,
});
const AT = "2026-12-10T09:00:00.000Z";
const opened = (id: string, at: string | null = null) => ({ id, at });

const views = [
  { id: "v1", name: "Board", kind: "board" as const, isDefault: true },
  { id: "v2", name: "Backlog", kind: "list" as const, isDefault: false },
  { id: "v3", name: "Plan", kind: "roadmap" as const, isDefault: false },
];
const pages: Extract<Jump, { kind: "page" }>[] = [
  { kind: "page", page: "inbox", name: "Inbox", href: "/inbox", fresh: 2 },
  { kind: "page", page: "archived", name: "Archived", href: "/p/1/archived", fresh: null },
  { kind: "page", page: "settings", name: "Settings", href: "/p/1/settings", fresh: null },
];
const projects: Extract<Jump, { kind: "project" }>[] = [
  { kind: "project", id: "p2", name: "Billing", key: "BIL", href: "/p/p2" },
];
const actions: Extract<Jump, { kind: "action" }>[] = [
  { kind: "action", action: "new", name: "New task" },
];

const sections = (words: string[], more: { hits?: SearchHit[]; recent?: RecentHit[] } = {}) =>
  jumpSections({
    words,
    recent: more.recent ?? [],
    hits: more.hits ?? [],
    total: more.hits?.length ?? 0,
    views,
    pages,
    projects,
    actions,
  });

describe("what a browser opened lately", () => {
  it("reads anything that is not a list as nothing", () => {
    expect(readRecent(null)).toEqual([]);
    expect(readRecent("{")).toEqual([]);
    expect(readRecent('{"a":1}')).toEqual([]);
  });

  it("reads a list stored before the moment was kept, with no moment", () => {
    expect(readRecent('["a", 3, "", "b", "a"]')).toEqual([opened("a"), opened("b")]);
  });

  it("reads each task with the moment it was opened, and a bad moment as none", () => {
    const raw = JSON.stringify([
      { id: "a", at: AT },
      { id: "b", at: "yesterday-ish" },
      { id: "", at: AT },
      { at: AT },
      null,
      "c",
      { id: "a", at: AT },
    ]);
    expect(readRecent(raw)).toEqual([opened("a", AT), opened("b"), opened("c")]);
  });

  it("puts the newest first with its moment and names a task once", () => {
    const later = "2026-12-10T10:00:00.000Z";
    expect(addRecent([opened("a", AT), opened("b"), opened("c")], "b", later)).toEqual([
      opened("b", later),
      opened("a", AT),
      opened("c"),
    ]);
    expect(addRecent([], "a", AT)).toEqual([opened("a", AT)]);
  });

  it("shows three, and a deleted task leaves the next one to show", () => {
    const tasks = [task("a"), task("c"), task("d")];
    const list = ["a", "b", "c", "d"].map((id) => opened(id, AT));
    expect(recentHits(list, tasks).map((h) => h.task.id)).toEqual(["a", "c", "d"]);
    expect(recentHits(list, tasks)[0].openedAt).toBe(AT);
    expect(recentHits([opened("a")], tasks)[0].openedAt).toBeNull();
    expect(recentHits([opened("gone")], tasks)).toEqual([]);
  });

  describe("kept in the browser", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("keeps each project apart", () => {
      const kept = new Map<string, string>();
      vi.stubGlobal("window", {
        localStorage: {
          getItem: (key: string) => kept.get(key) ?? null,
          setItem: (key: string, value: string) => void kept.set(key, value),
        },
      });
      saveRecent("p1", "a", AT);
      saveRecent("p1", "b", AT);
      saveRecent("p2", "z", AT);
      expect(loadRecent("p1")).toEqual([opened("b", AT), opened("a", AT)]);
      expect(loadRecent("p2")).toEqual([opened("z", AT)]);
    });

    it("turns an old stored list into the new one on the next open", () => {
      const kept = new Map<string, string>([["ushabti:opened:p1", '["a","b"]']]);
      vi.stubGlobal("window", {
        localStorage: {
          getItem: (key: string) => kept.get(key) ?? null,
          setItem: (key: string, value: string) => void kept.set(key, value),
        },
      });
      expect(loadRecent("p1")).toEqual([opened("a"), opened("b")]);
      saveRecent("p1", "b", AT);
      expect(loadRecent("p1")).toEqual([opened("b", AT), opened("a")]);
    });

    it("reads nothing and writes nothing when storage throws, and says nothing", () => {
      const denied = () => {
        throw new Error("denied");
      };
      vi.stubGlobal("window", {
        get localStorage() {
          return denied();
        },
      });
      expect(loadRecent("p1")).toEqual([]);
      expect(() => saveRecent("p1", "a")).not.toThrow();
      vi.stubGlobal("window", { localStorage: { getItem: denied, setItem: denied } });
      expect(loadRecent("p1")).toEqual([]);
      expect(() => saveRecent("p1", "a")).not.toThrow();
    });

    it("reads nothing where there is no window", () => {
      vi.stubGlobal("window", undefined);
      expect(loadRecent("p1")).toEqual([]);
    });
  });
});

describe("the palette's rows", () => {
  it("with no words: opened lately, views, go to and actions, in that order", () => {
    const got = sections([], { recent: [recent("a", AT), recent("b")] });
    expect(got.map((s) => s.title)).toEqual(["Opened lately", "Views", "Go to", "Actions"]);
    // A recent row carries when it was opened, and the hit stays a hit.
    expect(got[0].rows).toEqual([
      { kind: "task", hit: hit("a"), openedAt: AT },
      { kind: "task", hit: hit("b"), openedAt: null },
    ]);
    expect(got[1].count).toBe(3);
    // Another project waits for a word.
    expect(got[2].rows.map((r) => r.kind)).toEqual(["page", "page", "page"]);
  });

  it("leaves out a heading with no rows", () => {
    expect(sections([]).map((s) => s.id)).toEqual(["views", "goto", "actions"]);
  });

  it("with words: the tasks first, then what is named by every word", () => {
    const got = sections(["b"], { hits: [hit("x")] });
    expect(got.map((s) => s.id)).toEqual(["tasks", "views", "goto"]);
    expect(got[1].rows).toEqual([
      { kind: "view", view: views[0] },
      { kind: "view", view: views[1] },
    ]);
    // The pages come before another project.
    expect(got[2].rows).toEqual([pages[0], projects[0]]);

    const two = sections(["back", "log"]);
    expect(two.map((s) => s.id)).toEqual(["views"]);
    expect(sections(["new", "task"]).map((s) => s.id)).toEqual(["actions"]);
    expect(sections(["nothing"])).toEqual([]);
  });

  it("matches a name whatever its case", () => {
    expect(namedBy("Billing Board", ["bill", "board"])).toBe(true);
    expect(namedBy("Billing", ["bill", "board"])).toBe(false);
  });

  it("says in one line what Enter does on a row that is not a task", () => {
    expect(jumpSays({ kind: "view", view: views[1] })).toBe("Enter opens the view Backlog.");
    expect(jumpSays(projects[0])).toBe("Enter opens the board of Billing.");
    expect(jumpSays(pages[1])).toBe("Enter goes to Archived.");
    expect(jumpSays(actions[0])).toBe("Enter opens a new task where the n key would.");
  });
});
