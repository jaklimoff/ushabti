import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db } = await import("@/db");
const { sessions } = await import("@/db/schema");
const { insertSession } = await import("@/lib/auth");
const { api, ok, person } = await import("@/test/route");

/* The route test's jar drops the cookie a handler deletes, so the proof is the row. */
const rowsOf = (userId: string) => db.select().from(sessions).where(eq(sessions.userId, userId));

describe("Signing out", () => {
  it("deletes the session row, and the old cookie answers 401", async () => {
    const me = await person("Mira");
    await ok(api(me).get("/api/auth/me"));
    expect(await rowsOf(me.id)).toHaveLength(1);

    await ok(api(me).post("/api/auth/logout"));

    expect(await rowsOf(me.id)).toHaveLength(0);
    expect((await api(me).get("/api/auth/me")).status).toBe(401);
  });

  it("ends only the session that asked, and nobody else's", async () => {
    const me = await person("Mira");
    const laptop = await insertSession(me.id);
    const other = await person("Moss");

    await ok(api(me).post("/api/auth/logout"));

    const left = await rowsOf(me.id);
    expect(left).toHaveLength(1);
    const onLaptop = { ...me, headers: { cookie: `ushabti_session=${laptop.cookie}` } };
    await ok(api(onLaptop).get("/api/auth/me"));
    await ok(api(other).get("/api/auth/me"));
  });

  it("with no session answers as a success and deletes nothing", async () => {
    const other = await person("Moss");
    await ok(api(null).post("/api/auth/logout"));
    expect(await rowsOf(other.id)).toHaveLength(1);
  });
});
