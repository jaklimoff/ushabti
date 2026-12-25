import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { agent, api, person, project } = await import("@/test/route");
const { TRIES } = await import("@/lib/rate-limit");

/*
 * A crash in a signed-in browser leaves one line in the server log. Only a
 * person reports: an agent has no browser to crash.
 */

afterEach(() => vi.restoreAllMocks());

const REPORT = {
  message: "boom",
  stack: "Error: boom\n    at Board (board.tsx:1:1)",
  digest: "d-123",
  path: "/p/abc",
};

describe("POST /api/client-errors", () => {
  it("logs an invite page's path without its token", async () => {
    const who = await person("Ivy Invited");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await api(who).post("/api/client-errors", {
      ...REPORT,
      path: "/invite/ushi_s3cr3tt0ken",
    });
    expect(res.status).toBe(204);
    const text = errors.mock.calls[0][0] as string;
    expect(JSON.parse(text).path).toBe("/invite/…");
    expect(text).not.toContain("ushi_s3cr3tt0ken");
  });

  it("logs a board page's path as it came", async () => {
    const who = await person("Bo Board");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await api(who).post("/api/client-errors", { ...REPORT, path: "/p/abc?task=USH-1" });
    expect(JSON.parse(errors.mock.calls[0][0] as string).path).toBe("/p/abc?task=USH-1");
  });

  it("asks for a session", async () => {
    const res = await api(null).post("/api/client-errors", REPORT);
    expect(res.status).toBe(401);
  });

  it("refuses an agent token", async () => {
    const owner = await person("Olga Owner");
    const p = await project(owner);
    const bot = await agent(owner, p.id, "Reporter");
    const res = await bot.api.post("/api/client-errors", REPORT);
    expect(res.status).toBe(403);
  });

  it("writes one JSON line with the user id and no email", async () => {
    const who = await person("Rita Reporter");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await api(who).post("/api/client-errors", {
      ...REPORT,
      stack: "x".repeat(9000),
      email: "leak@example.com",
      extra: "dropped",
    });
    expect(res.status).toBe(204);
    expect(errors).toHaveBeenCalledTimes(1);
    const text = errors.mock.calls[0][0] as string;
    const line = JSON.parse(text);
    expect(line).toMatchObject({
      level: "error",
      at: "client",
      user: who.id,
      message: "boom",
      digest: "d-123",
      path: "/p/abc",
    });
    expect(line.stack).toHaveLength(4000);
    expect(line).not.toHaveProperty("extra");
    expect(text).not.toContain("@example.com");
  });

  it("answers the 11th report in 10 minutes with 429", async () => {
    const who = await person("Lola Loop");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (let i = 0; i < TRIES; i++) {
      expect((await api(who).post("/api/client-errors", REPORT)).status).toBe(204);
    }
    const res = await api(who).post("/api/client-errors", REPORT);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
  });
});
