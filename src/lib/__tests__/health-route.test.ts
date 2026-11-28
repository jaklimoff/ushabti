import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));

vi.mock("@/lib/events", () => ({ hearsChanges: () => true }));

const { db } = await import("@/db");
const { version } = await import("../../../package.json");
const { GET } = await import("@/app/api/health/route");
const { endStreams } = await import("@/lib/shutdown");

afterEach(() => vi.restoreAllMocks());

/* The route is called with nothing: no cookie, no token, no request at all. */
describe("GET /api/health", () => {
  it("answers 200 when the database answers", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, listening: true, version });
  });

  it("answers 503 when the database does not", async () => {
    vi.spyOn(db, "execute").mockRejectedValue(new Error("connection refused"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await GET();
    expect(res.status).toBe(503);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0] as string)).toMatchObject({
      level: "warn",
      at: "health",
      error: "connection refused",
    });
    expect(await res.json()).toEqual({
      ok: false,
      error: "The database does not answer.",
      listening: true,
      version,
    });
  });

  /* Last: the stop cannot be taken back in this process. */
  it("answers 503 with stopping once the server was told to stop, before the database", async () => {
    const execute = vi.spyOn(db, "execute");
    endStreams();
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, stopping: true, listening: true, version });
    expect(execute).not.toHaveBeenCalled();
  });
});
