import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { agent, api, board, join, ok, person, project } = await import("@/test/route");

/*
 * Who may change how long an archived task keeps its files. The rule will
 * remove files, so it is the owner's or an admin's, as the project PATCH is.
 */

const url = (id: string) => `/api/projects/${id}`;
const rules = async (who: Parameters<typeof board>[0], id: string) =>
  ((await board(who, id)) as { project: { fileRetention: unknown } }).project.fileRetention;

describe("A project's file retention", () => {
  it("reads as the defaults on a new project", async () => {
    const ada = await person("Ada Lovelace");
    const p = await project(ada);
    expect(await rules(ada, p.id)).toEqual({ video: 30, image: "keep", other: "keep" });
  });

  it("the owner and an admin change it, one kind at a time", async () => {
    const ada = await person("Ada Lovelace");
    const grace = await person("Grace Hopper");
    const p = await project(ada);
    await join(p.id, grace, "admin");

    await ok(api(ada).patch(url(p.id), { fileRetention: { video: "keep" } }));
    await ok(api(grace).patch(url(p.id), { fileRetention: { image: 90 } }));
    expect(await rules(ada, p.id)).toEqual({ video: "keep", image: 90, other: "keep" });
  });

  it("a member and an agent's token are refused", async () => {
    const ada = await person("Ada Lovelace");
    const linus = await person("Linus");
    const p = await project(ada);
    await join(p.id, linus, "member");
    const bot = await agent(ada, p.id);

    const byMember = await api(linus).patch(url(p.id), { fileRetention: { video: 7 } });
    expect(byMember.status).toBe(403);
    const byAgent = await bot.api.patch(url(p.id), { fileRetention: { video: 7 } });
    expect(byAgent.status).toBe(403);
    expect(await rules(ada, p.id)).toEqual({ video: 30, image: "keep", other: "keep" });
  });

  it("refuses a rule it cannot read, and writes nothing", async () => {
    const ada = await person("Ada Lovelace");
    const p = await project(ada);
    for (const bad of [{ video: 0 }, { video: 3651 }, { image: "forever" }, { audio: 3 }, 7]) {
      const res = await api(ada).patch(url(p.id), { fileRetention: bad });
      expect(res.status).toBe(400);
    }
    expect(await rules(ada, p.id)).toEqual({ video: 30, image: "keep", other: "keep" });
  });
});
