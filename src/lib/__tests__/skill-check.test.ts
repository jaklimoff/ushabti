import { describe, expect, it } from "vitest";
import { boardOf, fakeBoard as serve, reply, startBoard, type Asked } from "@/test/fake-board";

/**
 * What `board.mjs` decides before it writes: which checklist item its words
 * name, and whether a hand-over names anybody. Was e2e/listening.spec.ts
 * "board.mjs adds an item, ticks the one its words name, and refuses to guess
 * or to take an empty term", and the client's door of "a run hands the task
 * on, and the next claim closes it". The route's door is runs-route.test.ts.
 */
type Item = { id: string; text: string; done: boolean };
type Seen = Asked[];

/* Every call starts a fresh Node, and a test makes up to eight of them. Alone
   that is a second; beside the rest of the suite on a loaded machine it took
   past the default of five. */
const SPAWNS = { timeout: 30_000 };

/** A board with one task, T-1, an open run, and a checklist the board keeps. */
async function fakeBoard(): Promise<{ url: string; seen: Seen; items: Item[] }> {
  const items: Item[] = [];
  const { url, calls } = await serve(({ method, url, body: sent }) => {
    const body = sent as { text?: string; done?: boolean; baseText?: string };
    if (url === "/api/agent/me") return { agent: { name: "Ticker" }, project: { id: "p1" } };
    if (url === "/api/projects/p1/board")
      return boardOf({
        tasks: [{ id: "t1", key: "T-1" }],
        runs: [{ id: "r1", taskId: "t1", status: "running" }],
      });
    if (url === "/api/tasks/t1")
      return {
        task: { title: "Ship", description: "", values: {}, comments: [], checklist: items },
      };
    if (method === "POST" && url === "/api/tasks/t1/checklist") {
      items.push({ id: `i${items.length + 1}`, text: body.text!, done: false });
    } else if (method === "DELETE" && url.startsWith("/api/checklist/")) {
      const at = items.findIndex((i) => url.endsWith(`/${i.id}`));
      if (at >= 0) items.splice(at, 1);
    } else if (method === "PATCH" && url.startsWith("/api/checklist/")) {
      const item = items.find((i) => url.endsWith(`/${i.id}`));
      if (item && body.baseText !== undefined && body.baseText !== item.text)
        return reply(409, { error: "This changed while you typed.", current: item.text });
      if (item && body.done !== undefined) item.done = body.done;
      if (item && body.text !== undefined) item.text = body.text;
    }
    return {};
  });
  return { url, seen: calls, items };
}

async function runBoard(url: string, ...args: string[]) {
  const run = startBoard(url, args);
  const code = await run.closed;
  return { code, output: run.output() };
}

describe("An agent's checklist", SPAWNS, () => {
  it("board.mjs adds an item, ticks the one its words name, and refuses to guess or to take an empty term", async () => {
    const { url, items } = await fakeBoard();
    const state = () => Object.fromEntries(items.map((i) => [i.text, i.done]));

    for (const text of ["A failed send retries five times", "A failed send gives up"]) {
      const added = await runBoard(url, "check", "T-1", text);
      expect(added.code, added.output).toBe(0);
    }

    // The whole text is not needed — one part that fits only one item is.
    const ticked = await runBoard(url, "check", "T-1", "retries five", "--done");
    expect(ticked.code, ticked.output).toBe(0);
    expect(state()).toEqual({
      "A failed send retries five times": true,
      "A failed send gives up": false,
    });

    // Both items carry these words, so they name neither, and nothing moves.
    const several = await runBoard(url, "check", "T-1", "A failed send", "--done");
    expect(several.code).toBe(1);
    expect(several.output).toContain("matches 2 items");
    const none = await runBoard(url, "check", "T-1", "the disk is full", "--done");
    expect(none.code).toBe(1);
    expect(none.output).toContain("A failed send gives up");

    const back = await runBoard(url, "check", "T-1", "retries five", "--undone");
    expect(back.code, back.output).toBe(0);
    expect(state()["A failed send retries five times"]).toBe(false);

    // A switch takes no value, so the flag may stand before the item as well.
    const flagFirst = await runBoard(url, "check", "T-1", "--done", "gives up");
    expect(flagFirst.code, flagFirst.output).toBe(0);
    expect(state()).toEqual({
      "A failed send retries five times": false,
      "A failed send gives up": true,
    });

    // Nothing is inside every item, so a term of only spaces is refused.
    const empty = await runBoard(url, "check", "T-1", " ", "--done");
    expect(empty.code).toBe(1);
    expect(empty.output).toContain("Give the item");
    expect(state()["A failed send gives up"]).toBe(true);
  });
});

describe("Removing and rewording an item", SPAWNS, () => {
  const add = async (url: string, ...texts: string[]) => {
    for (const text of texts) expect((await runBoard(url, "check", "T-1", text)).code).toBe(0);
  };

  it("task prints the checklist numbered from 1", async () => {
    const { url, items } = await fakeBoard();
    await add(url, "A failed send retries five times", "A failed send gives up");
    items[1].done = true;
    const shown = await runBoard(url, "task", "T-1");
    expect(shown.code, shown.output).toBe(0);
    expect(shown.output).toContain(
      "  1. [ ] A failed send retries five times\n  2. [x] A failed send gives up\n",
    );
  });

  it("check --remove deletes the one item its words name, and refuses to guess", async () => {
    const { url, items, seen } = await fakeBoard();
    await add(url, "A failed send retries five times", "A failed send gives up");

    const several = await runBoard(url, "check", "T-1", "A failed send", "--remove");
    expect(several.code).toBe(1);
    expect(several.output).toContain("matches 2 items");
    expect(seen.filter((s) => s.method === "DELETE")).toEqual([]);

    const removed = await runBoard(url, "check", "T-1", "--remove", "gives up");
    expect(removed.code, removed.output).toBe(0);
    expect(removed.output).toContain("removed");
    expect(items.map((i) => i.text)).toEqual(["A failed send retries five times"]);
  });

  it("check-rm deletes item n, and refuses a number it does not have", async () => {
    const { url, items } = await fakeBoard();
    await add(url, "First", "Second", "Third");

    const past = await runBoard(url, "check-rm", "T-1", "4");
    expect(past.code).toBe(1);
    expect(past.output).toContain("  3. [ ] Third");
    expect(items).toHaveLength(3);

    const removed = await runBoard(url, "check-rm", "T-1", "2");
    expect(removed.code, removed.output).toBe(0);
    expect(items.map((i) => i.text)).toEqual(["First", "Third"]);
  });

  it("check --rename rewords an item, sending the words it replaces", async () => {
    const { url, items, seen } = await fakeBoard();
    await add(url, "Retries work", "It gives up");

    const renamed = await runBoard(
      url,
      "check",
      "T-1",
      "Retries",
      "--rename",
      "A failed send retries five times",
    );
    expect(renamed.code, renamed.output).toBe(0);
    expect(items.map((i) => i.text)).toEqual(["A failed send retries five times", "It gives up"]);
    expect(seen.at(-1)).toMatchObject({
      method: "PATCH",
      body: { text: "A failed send retries five times", baseText: "Retries work" },
    });

    const empty = await runBoard(url, "check", "T-1", "gives up", "--rename");
    expect(empty.code).toBe(1);
    expect(empty.output).toContain("Give the new words");
  });

  it("check-edit answers with the current words when a person changed the item meanwhile", async () => {
    const { url, items, seen } = await fakeBoard();
    await add(url, "Retries work");
    // The person's edit lands between the agent's read and its write.
    const realPush = seen.push.bind(seen);
    seen.push = (...rows) => {
      if (rows[0].method === "PATCH") items[0].text = "Retries stop after five tries";
      return realPush(...rows);
    };

    const refused = await runBoard(url, "check-edit", "T-1", "1", "A failed send retries");
    expect(refused.code).toBe(9);
    expect(refused.output).toContain("nothing was written");
    expect(refused.output).toContain("Retries stop after five tries");
    expect(items[0].text).toBe("Retries stop after five tries");

    seen.push = realPush;
    const edited = await runBoard(url, "check-edit", "T-1", "1", "A failed send retries");
    expect(edited.code, edited.output).toBe(0);
    expect(items[0].text).toBe("A failed send retries");
  });
});

describe("A hand-over", SPAWNS, () => {
  it("to nobody is refused before anything is written", async () => {
    const { url, seen } = await fakeBoard();
    // `--to` with the next flag behind it reads as the word "true".
    for (const args of [
      ["--to", ""],
      ["--to", "--log", "x"],
    ]) {
      const refused = await runBoard(url, "finish", "T-1", ...args);
      expect(refused.code, refused.output).not.toBe(0);
      expect(refused.output).toContain("Give who has the task");
    }
    expect(seen.filter((s) => s.method !== "GET")).toEqual([]);

    const handed = await runBoard(url, "finish", "T-1", "--to", "review");
    expect(handed.code, handed.output).toBe(0);
    expect(handed.output).toContain("waiting for review");
    expect(seen.at(-1)).toMatchObject({
      method: "PATCH",
      url: "/api/runs/r1",
      body: { status: "handed_over", step: "review" },
    });
  });
});
