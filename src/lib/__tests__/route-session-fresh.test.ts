import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { eq } = await import("drizzle-orm");
const { db } = await import("@/db");
const { sessions } = await import("@/db/schema");
const { api, person, project } = await import("@/test/route");

describe("a route handler", () => {
  it("reads the session afresh on every request", async () => {
    const owner = await person("Owner");
    const p = await project(owner);
    expect((await api(owner).get(`/api/projects/${p.id}/board`)).status).toBe(200);
    await db.delete(sessions).where(eq(sessions.userId, owner.id));
    expect((await api(owner).get(`/api/projects/${p.id}/board`)).status).toBe(401);
  });
});
