import { and, eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db } = await import("@/db");
const { views } = await import("@/db/schema");
const { api, ok, person, project } = await import("@/test/route");

type View = { id: string; name: string };

/** The whole chain of an error, as PGlite's own message sits under drizzle's. */
function said(error: unknown): string {
  const words: string[] = [];
  for (let e = error as { message?: string; cause?: unknown } | undefined; e; e = e.cause as never)
    words.push(String(e.message ?? ""), JSON.stringify(e, Object.getOwnPropertyNames(e)));
  return words.join("\n");
}

async function mains(projectId: string) {
  return db
    .select({ id: views.id })
    .from(views)
    .where(and(eq(views.projectId, projectId), eq(views.isDefault, true)));
}

describe("One main view per project", () => {
  it("is refused by the database when a second one is written", async () => {
    const owner = await person("Main Owner");
    const p = await project(owner);
    expect(await mains(p.id)).toHaveLength(1);

    const error = await db
      .insert(views)
      .values({ projectId: p.id, name: "Second main", position: "z", isDefault: true })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(error).not.toBeNull();
    expect(said(error)).toContain("views_one_main");
    expect(await mains(p.id)).toHaveLength(1);
  });

  it("still lets a new view become the main one, and leaves exactly one", async () => {
    const owner = await person("Main Mover");
    const p = await project(owner);
    const me = api(owner);
    const { view } = await ok<{ view: View }>(
      me.post(`/api/projects/${p.id}/views`, { name: "Next main", kind: "list" }),
    );

    await ok(me.patch(`/api/views/${view.id}`, { isDefault: true }));

    expect(await mains(p.id)).toEqual([{ id: view.id }]);
  });
});
