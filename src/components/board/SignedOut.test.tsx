import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup } from "vitest-browser-react";
import { newProject, renderWithBoard } from "@/test/board";
import { pushed, replaced } from "@/test/next-navigation";

/*
 * A board whose session ran out. Its read used to meet a 401 and ask again
 * for ever, so the screen held a stale board and every write failed with
 * nothing to say why. Now it goes to sign in, once, with the way back.
 */

const BOARD = /\/board$/;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("A read that meets a 401", () => {
  test("goes to sign in once, with the board's path, and asks no more", async () => {
    replaced.length = 0;
    pushed.length = 0;
    window.history.replaceState(null, "", "/p/abc?task=X-1");
    const data = newProject();
    const timers = vi.spyOn(window, "setTimeout");
    const { sent, ring } = await renderWithBoard(<div />, data, (asked) =>
      asked.method === "GET" && BOARD.test(asked.path)
        ? { status: 401, body: { error: "Sign in again." } }
        : undefined,
    );

    ring();
    ring();
    ring();
    await expect.poll(() => replaced).toEqual(["/login?next=%2Fp%2Fabc%3Ftask%3DX-1"]);
    const reads = sent("GET", BOARD).length;
    expect(reads).toBeGreaterThan(0);

    // A retry waits between one and thirty seconds; none is set.
    const retries = timers.mock.calls.filter(([, ms]) => typeof ms === "number" && ms >= 1_000);
    expect(retries).toEqual([]);

    // A ring after the board left reads nothing and goes nowhere again.
    ring();
    await new Promise((done) => setTimeout(done, 50));
    expect(sent("GET", BOARD).length).toBe(reads);
    expect(replaced).toHaveLength(1);
    expect(pushed).toEqual([]);
  });

  test("a 404 still goes to the list", async () => {
    replaced.length = 0;
    pushed.length = 0;
    const { ring } = await renderWithBoard(<div />, newProject(), (asked) =>
      asked.method === "GET" && BOARD.test(asked.path) ? { status: 404, body: {} } : undefined,
    );
    ring();
    await expect.poll(() => pushed).toEqual(["/projects"]);
    expect(replaced).toEqual([]);
  });
});

describe("A read answered after the board went away", () => {
  /* The read is held until the board is gone, then answered as `status`. */
  async function lateRead(status: number) {
    replaced.length = 0;
    pushed.length = 0;
    const timers = vi.spyOn(window, "setTimeout");
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    const { screen, sent, ring } = await renderWithBoard(
      <div />,
      newProject(),
      (asked) =>
        asked.method === "GET" && BOARD.test(asked.path) ? { status, body: {} } : undefined,
      { hold: (asked) => (asked.method === "GET" && BOARD.test(asked.path) ? held : undefined) },
    );
    ring();
    await expect.poll(() => sent("GET", BOARD).length).toBeGreaterThan(0);
    const reads = sent("GET", BOARD).length;
    await screen.unmount();
    release();
    await new Promise((done) => setTimeout(done, 50));
    const retries = timers.mock.calls.filter(([, ms]) => typeof ms === "number" && ms >= 1_000);
    return { reads, now: sent("GET", BOARD).length, retries };
  }

  test("a 404 sends nobody to the list", async () => {
    await lateRead(404);
    expect(pushed).toEqual([]);
    expect(replaced).toEqual([]);
  });

  test("a failure asks nothing again", async () => {
    const { reads, now, retries } = await lateRead(500);
    expect(retries).toEqual([]);
    expect(now).toBe(reads);
  });
});
