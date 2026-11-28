import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

/* The real funnel, with a way to make the next line fail as a dead database
   would, after the comment was written in the same transaction. */
const fail = vi.hoisted(() => ({ once: false }));
vi.mock("@/lib/activity", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/activity")>();
  return {
    ...real,
    logActivityIn: async (...args: Parameters<typeof real.logActivityIn>) => {
      if (fail.once) {
        fail.once = false;
        throw new Error("The line could not be written.");
      }
      return real.logActivityIn(...args);
    },
  };
});

const { api, ok, person, project, task } = await import("@/test/route");
const { db } = await import("@/db");
const { activity, comments } = await import("@/db/schema");
const { and, eq } = await import("drizzle-orm");

describe("A comment and its line commit together", () => {
  it("a failed line leaves no comment, and a second post makes one of each", async () => {
    const anna = await person("Anna Owner");
    const p = await project(anna);
    const t = await task(anna, p.id, "Talked about");

    const count = async () => ({
      comments: (await db.select().from(comments).where(eq(comments.taskId, t.id))).length,
      lines: (
        await db
          .select()
          .from(activity)
          .where(and(eq(activity.taskId, t.id), eq(activity.kind, "comment")))
      ).length,
    });

    fail.once = true;
    const failed = await api(anna).post(`/api/tasks/${t.id}/comments`, { body: "Hello" });
    expect(failed.ok).toBe(false);
    expect(await count()).toEqual({ comments: 0, lines: 0 });

    await ok(api(anna).post(`/api/tasks/${t.id}/comments`, { body: "Hello" }));
    expect(await count()).toEqual({ comments: 1, lines: 1 });
  });
});
