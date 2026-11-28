import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

/*
 * The route asks which project a view is in before it takes the lock. `gone`
 * answers for a view that was deleted after that lookup, so a test can put the
 * other delete exactly where the race would put it.
 */
const hook = vi.hoisted(() => ({ gone: new Map<string, string>() }));
vi.mock("@/lib/queries", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/queries")>();
  return {
    ...real,
    viewProjectId: async (viewId: string) =>
      hook.gone.get(viewId) ?? (await real.viewProjectId(viewId)),
  };
});

const { db } = await import("@/db");
const { views } = await import("@/db/schema");
const { api, board, ok, person, project } = await import("@/test/route");

afterEach(() => hook.gone.clear());

type View = { id: string; name: string; isDefault: boolean };

describe("Deleting a view", () => {
  it("answers 404 when the view went after the lookup", async () => {
    const owner = await person("Delete Owner");
    const p = await project(owner);
    const { view } = await ok<{ view: View }>(
      api(owner).post(`/api/projects/${p.id}/views`, { name: "Spare", kind: "list" }),
    );
    await db.delete(views).where(eq(views.id, view.id));
    hook.gone.set(view.id, p.id);

    const answer = await api(owner).del(`/api/views/${view.id}`);
    expect(answer.status).toBe(404);
    expect((await answer.json()).error).toBe("View not found.");
  });

  it("still refuses the main view with the same sentence, and keeps it", async () => {
    const owner = await person("Delete Owner");
    const p = await project(owner);
    const main = ((await board(owner, p.id)).views as View[]).find((v) => v.isDefault)!;

    const answer = await api(owner).del(`/api/views/${main.id}`);
    expect(answer.status).toBe(400);
    expect((await answer.json()).error).toBe("The main view cannot be deleted.");
    const [row] = await db.select().from(views).where(eq(views.id, main.id));
    expect(row?.isDefault).toBe(true);
  });

  it("deletes a view that is not the main one", async () => {
    const owner = await person("Delete Owner");
    const p = await project(owner);
    const { view } = await ok<{ view: View }>(
      api(owner).post(`/api/projects/${p.id}/views`, { name: "Spare", kind: "list" }),
    );
    await ok(api(owner).del(`/api/views/${view.id}`));
    expect(await db.select().from(views).where(eq(views.id, view.id))).toHaveLength(0);
  });
});
