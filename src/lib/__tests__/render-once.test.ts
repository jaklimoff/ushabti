import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

/*
 * One render of a board draws the signed-in layout, the metadata and the page,
 * and all three ask who is signed in and whether they are a member. In a
 * server render `cache` keeps one answer for the render; this file gives
 * `cache` that same rule, so it counts what the render asks.
 */
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
    const kept = new Map<string, R>();
    return (...args: A) => {
      const key = JSON.stringify(args);
      if (!kept.has(key)) kept.set(key, fn(...args));
      return kept.get(key)!;
    };
  },
}));

const asked = vi.hoisted(() => ({ user: 0, membership: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => {
    asked.user += 1;
    return { id: "u1", name: "Ada" };
  },
  requireMembership: async () => {
    asked.membership += 1;
    return { role: "member", projectName: "Moon" };
  },
  HttpError: class extends Error {},
}));
vi.mock("@/lib/queries", () => ({
  loadBoard: async () => ({ properties: [], views: [], tasks: [], archived: [] }),
  listProjectsNow: async () => [],
}));
vi.mock("@/lib/inbox-read", () => ({ inboxCount: async () => 0 }));
vi.mock("@/lib/lists-load", () => ({ listsOf: async () => [] }));
vi.mock("@/components/board/BoardApp", () => ({ BoardApp: () => null }));
vi.mock("@/components/ui/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/ui/SidebarProvider", () => ({ SidebarProvider: () => null }));

const { default: Layout } = await import("@/app/(app)/layout");
const { default: BoardPage, generateMetadata } = await import("@/app/(app)/p/[projectId]/page");

describe("one render of a board", () => {
  it("asks for the session once and for the membership once", async () => {
    const params = Promise.resolve({ projectId: "p1" });
    await Layout({ children: null });
    expect(await generateMetadata({ params })).toEqual({ title: "Moon · Ushabti" });
    await BoardPage({ params, searchParams: Promise.resolve({}) });
    expect(asked).toEqual({ user: 1, membership: 1 });
  });
});

/* Every file under a folder, deep. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

describe("a route handler", () => {
  it("never reads through the render's cached readers", () => {
    const handlers = filesUnder("src/app").filter((f) => /route\.tsx?$/.test(f));
    handlers.push("src/lib/api.ts");
    expect(handlers.length).toBeGreaterThan(10);
    const cached = handlers.filter((f) => readFileSync(f, "utf8").includes("auth-render"));
    expect(cached).toEqual([]);
  });
});
