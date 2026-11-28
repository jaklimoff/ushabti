import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { route } = await import("@/lib/api");

const pg = (code: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error("pg"), { code, ...extra });
const ask = (err: unknown) =>
  route(async () => {
    throw new Error("Failed query", { cause: err });
  })(new Request("http://localhost/api/tasks/x", { method: "PATCH" }), {});

afterEach(() => vi.restoreAllMocks());

/* A rolled back race or a lost connection is a busy database, and a retry may pass. */
describe("A route the database could not answer", () => {
  it.each(["40P01", "40001", "08006", "57P01", "57P02", "57P03"])(
    "answers %s with 503 and Retry-After",
    async (code) => {
      const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const res = await ask(pg(code));
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("5");
      expect(await res.json()).toEqual({ error: "The server is busy. Try again in a moment." });
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({
        level: "warn",
        at: "route",
        code,
        method: "PATCH",
        path: "/api/tasks/x",
        status: 503,
      });
    },
  );

  it("answers a lost connection with 503 too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await ask(new Error("Connection terminated unexpectedly"));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("5");
  });

  it("still answers a unique violation nobody claims with 500, and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await ask(pg("23505", { constraint: "users_email_key" }));
    expect(res.status).toBe(500);
    expect(res.headers.get("retry-after")).toBeNull();
    expect(await res.json()).toEqual({ error: "Something went wrong on the server." });
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({
      level: "error",
      at: "route",
      status: 500,
    });
  });
});

describe("The request id", () => {
  const throws = route(async () => {
    throw new Error("boom");
  });
  const fine = route(async () => Response.json({ ok: true }));
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  it("comes back on a 500, and the one line of the log carries it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await throws(new Request("http://localhost/api/tasks/y", { method: "POST" }), {});
    expect(res.status).toBe(500);
    const id = res.headers.get("x-request-id");
    expect(id).toMatch(UUID);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({
      level: "error",
      at: "route",
      id,
      method: "POST",
      path: "/api/tasks/y",
      status: 500,
      error: "boom",
    });
  });

  it("keeps an id the caller sent", async () => {
    const res = await fine(
      new Request("http://localhost/api/x", { headers: { "x-request-id": "abc-1" } }),
      {},
    );
    expect(res.headers.get("x-request-id")).toBe("abc-1");
  });

  it("replaces an id that is not safe to log", async () => {
    const res = await fine(
      new Request("http://localhost/api/x", { headers: { "x-request-id": "<script>" } }),
      {},
    );
    expect(res.headers.get("x-request-id")).toMatch(UUID);
  });

  it("still answers when the response's headers cannot change", async () => {
    const res = await route(async () => Response.redirect("http://localhost/elsewhere", 302))(
      new Request("http://localhost/api/x"),
      {},
    );
    expect(res.status).toBe(302);
  });
});
