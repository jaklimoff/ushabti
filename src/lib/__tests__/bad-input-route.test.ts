import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { api, board, ok, person, project, task } = await import("@/test/route");

async function setUp() {
  const owner = await person("Bad Input Owner");
  const p = await project(owner);
  return { owner, project: p, me: api(owner) };
}

async function refused(answer: Promise<Response>): Promise<string> {
  const res = await answer;
  const { error } = (await res.json()) as { error: string };
  expect(res.status, error).toBe(400);
  return error;
}

describe("Bad input answers 400", () => {
  it("a body that is not an object", async () => {
    const { project: p, me } = await setUp();
    expect(await refused(me.post(`/api/projects/${p.id}/tasks`, null))).toBe(
      "The body must be a JSON object.",
    );
    expect(await refused(me.post(`/api/projects/${p.id}/tasks`, 7))).toBe(
      "The body must be a JSON object.",
    );
  });

  it("a malformed email in the invite path", async () => {
    const { project: p, me } = await setUp();
    await refused(me.del(`/api/projects/${p.id}/invites/%E0%A4%A`));
  });

  it("a first option name over 40 characters", async () => {
    const { project: p, me } = await setUp();
    const error = await refused(
      me.post(`/api/projects/${p.id}/properties`, {
        name: "Long",
        type: "select",
        options: ["fine", "x".repeat(41)],
      }),
    );
    expect(error).toMatch(/max 40/);
  });

  it("a multi-select value of more than 200 entries", async () => {
    const { owner, project: p, me } = await setUp();
    const { property } = await ok<{ property: { id: string } }>(
      me.post(`/api/projects/${p.id}/properties`, { name: "Tags", type: "multi_select" }),
    );
    const made = await task(owner, p.id, "Tagged");
    const value = Array.from({ length: 201 }, () => "00000000-0000-4000-8000-000000000000");
    expect(await refused(me.put(`/api/tasks/${made.id}/values/${property.id}`, { value }))).toBe(
      "Tags holds at most 200 entries.",
    );
  });

  it("a view filter of more than 50 rules", async () => {
    const { owner, project: p, me } = await setUp();
    const { views } = (await board(owner, p.id)) as { views: { id: string }[] };
    const rules = Array.from({ length: 51 }, () => ({ propertyId: "x", op: "is", values: [] }));
    expect(await refused(me.patch(`/api/views/${views[0].id}`, { filters: { rules } }))).toBe(
      "A filter holds at most 50 rules.",
    );
    expect(await refused(me.put(`/api/views/${views[0].id}/lens`, { filters: { rules } }))).toBe(
      "A filter holds at most 50 rules.",
    );
  });
});
