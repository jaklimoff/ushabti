import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, UPLOAD_TIMEOUT_MS } from "../client";
import { trackWrites } from "../writes";

/*
 * An import sends a file. It used to have a fetch of its own with no limit,
 * so one that hung held the board's write count open, and every read was
 * dropped for good. It goes through the one request path now.
 */
describe("an upload", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function form() {
    const f = new FormData();
    f.set("file", new File(["a,b"], "board.csv", { type: "text/csv" }));
    return f;
  }

  it("fails after its own timeout and lets the write count go", async () => {
    const clock = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(clock.signal);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) =>
            init.signal!.addEventListener("abort", () =>
              reject(new DOMException("timed out", "TimeoutError")),
            ),
          ),
      ),
    );
    const readAgain = vi.fn();
    const writes = trackWrites(readAgain);
    const answered = writes.begin();
    const stale = writes.reading();
    const send = api.upload("/api/projects/p1/import", form()).finally(answered);
    expect(timeout).toHaveBeenCalledWith(UPLOAD_TIMEOUT_MS);
    expect(UPLOAD_TIMEOUT_MS).toBeGreaterThan(30_000);
    expect(writes.keep(stale)).toBe(false);
    clock.abort();
    const err = await send.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toBe("The server did not answer in time.");
    expect(readAgain).toHaveBeenCalledTimes(1);
    expect(writes.keep(writes.reading())).toBe(true);
  });

  it("sends the form as it is, with no Content-Type, so the browser writes the boundary", async () => {
    const fetch = vi.fn(async () => Response.json({ made: 1 }));
    vi.stubGlobal("fetch", fetch);
    const body = form();
    expect(await api.upload("/api/projects/p1/import", body)).toEqual({ made: 1 });
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.method).toBe("POST");
    expect(init.body).toBe(body);
    expect(Object.keys(init.headers as Record<string, string>)).toEqual(["x-ushabti-client"]);
  });

  it("carries the server's own words in an ApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "That file is not a CSV." }, { status: 400 })),
    );
    const err = await api.upload("/api/projects/p1/import", form()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(400);
    expect((err as ApiError).message).toBe("That file is not a CSV.");
  });
});
