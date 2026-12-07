import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { agent, api, join, ok, person, project, task } = await import("@/test/route");

/*
 * The whole project as one file. This was the test of `e2e/export.spec.ts`,
 * and carries its name. That the member's Settings page draws no Download is
 * `ProjectPanel.test.tsx`; the file's shape is `export.test.ts`.
 */

type ExportFile = {
  format: string;
  project: { agentRules: string };
  views: { id: string; nested: boolean; dates: { startBy: string | null; endBy: string | null } }[];
  tasks: {
    id: string;
    title: string;
    values: Record<string, unknown>;
    archivedAt: string | null;
    checklist: { text: string }[];
    comments: { body: string }[];
    blockedBy: string[];
  }[];
};

describe("Export", () => {
  it("an admin downloads the project; a member is not offered it and an agent is refused", async () => {
    const owner = await person("Olga Owner");
    const admin = await person("Ada Admin");
    const member = await person("Bob Member");
    const p = await project(owner);
    await join(p.id, admin, "admin");
    await join(p.id, member, "member");
    const as = api(owner);

    const live = await task(owner, p.id, "Write the export");
    await ok(as.post(`/api/tasks/${live.id}/comments`, { body: "Started on it." }));
    await ok(as.post(`/api/tasks/${live.id}/checklist`, { text: "Pick the fields" }));
    const old = await task(owner, p.id, "An old idea");
    await ok(as.post(`/api/tasks/${old.id}/archive`));
    /* A deleted task was a mistake, so neither it nor what hangs off it is in
       the file — not even as a blocker of a task that is. */
    const gone = await task(owner, p.id, "A mistake");
    await ok(as.post(`/api/tasks/${gone.id}/comments`, { body: "Never mind." }));
    await ok(as.post(`/api/tasks/${live.id}/blockers`, { blockerId: gone.id }));
    await ok(as.del(`/api/tasks/${gone.id}`));

    /* ---- the admin saves the file ------------------------------------- */

    const saved = await api(admin).get(`/api/projects/${p.id}/export`);
    expect(saved.status).toBe(200);
    expect(saved.headers.get("content-disposition")).toMatch(
      /^attachment; filename="ushabti-[A-Z0-9]+-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    const file = (await saved.json()) as ExportFile;
    expect(file.format).toBe("ushabti-export");
    const written = file.tasks.find((t) => t.title === "Write the export");
    expect(written?.archivedAt).toBeNull();
    expect(written?.comments.map((c) => c.body)).toEqual(["Started on it."]);
    expect(written?.checklist.map((c) => c.text)).toEqual(["Pick the fields"]);
    expect(file.tasks.find((t) => t.title === "An old idea")?.archivedAt).toBeTruthy();
    expect(file.tasks.find((t) => t.title === "A mistake")).toBeUndefined();
    expect(written?.blockedBy).toEqual([]);
    expect(JSON.stringify(file)).not.toContain("Never mind.");

    /* ---- the door is shut to a member, and to an agent's token --------- */

    expect((await api(member).get(`/api/projects/${p.id}/export`)).status).toBe(403);
    const bot = await agent(owner, p.id, "Helper");
    expect((await bot.api.get(`/api/projects/${p.id}/export`)).status).toBe(403);
  });

  it("carries the views as they were set up, and no deleted task in a Tasks value", async () => {
    const owner = await person("Tess Timeline");
    const p = await project(owner);
    const as = api(owner);
    const made = (body: object) =>
      ok<{ property: { id: string } }>(as.post(`/api/projects/${p.id}/properties`, body));
    const start = (await made({ name: "Start", type: "date" })).property.id;
    const due = (await made({ name: "Due", type: "date" })).property.id;
    const dupes = (await made({ name: "Duplicate of", type: "relation" })).property.id;

    const { view: timeline } = await ok<{ view: { id: string } }>(
      as.post(`/api/projects/${p.id}/views`, {
        name: "When",
        kind: "timeline",
        dates: { startBy: start, endBy: due },
      }),
    );
    const { view: list } = await ok<{ view: { id: string } }>(
      as.post(`/api/projects/${p.id}/views`, { name: "Tree", kind: "list" }),
    );
    await ok(as.patch(`/api/views/${list.id}`, { nested: true }));

    const kept = await task(owner, p.id, "Login breaks");
    const twin = await task(owner, p.id, "Login fails");
    const gone = await task(owner, p.id, "Cannot sign in");
    await ok(as.put(`/api/tasks/${kept.id}/values/${dupes}`, { value: [twin.id, gone.id] }));
    await ok(as.del(`/api/tasks/${gone.id}`));

    const file = (await (await as.get(`/api/projects/${p.id}/export`)).json()) as ExportFile;
    expect(file.views.find((v) => v.id === timeline.id)?.dates).toEqual({
      startBy: start,
      endBy: due,
    });
    expect(file.views.find((v) => v.id === list.id)?.nested).toBe(true);
    expect(file.tasks.find((t) => t.id === kept.id)?.values[dupes]).toEqual([twin.id]);
    expect(JSON.stringify(file)).not.toContain(gone.id);
    expect(file.project.agentRules).toBe("");
  });
});
