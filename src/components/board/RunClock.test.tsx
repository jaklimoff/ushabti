import { flushSync } from "react-dom";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ME, newProject, runOn, withTask } from "@/test/board";
import type { AgentRunDTO } from "@/lib/types";
import { RunRow, useRunNow } from "./RunRow";

/*
 * The server and the browser each read their own clock. A run a few seconds
 * old says "5s" on the server and "6s" a second later in the browser, and
 * that used to throw React error 418 and draw the cards twice.
 */

function Strip({ run }: { run: AgentRunDTO }) {
  const { clock } = useRunNow(run);
  return <RunRow run={run} clock={clock} />;
}

afterEach(() => vi.restoreAllMocks());

describe("The run's clock", () => {
  test("a run row hydrates a second after its server render, with no error, and ticks on", async () => {
    const start = Date.parse("2026-12-25T10:00:00.000Z");
    let now = start + 5_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const data = newProject();
    const task = withTask(data, "A task at work", { Status: "Todo" });
    const at = new Date(start).toISOString();
    const run = runOn(task, ME, {
      startedAt: at,
      updatedAt: new Date(now).toISOString(),
      beatAt: at,
    });

    const host = document.createElement("div");
    host.innerHTML = renderToString(<Strip run={run} />);
    document.body.append(host);
    const time = () => host.querySelector('[data-testid="card-run-time"]')!.textContent;
    expect(time()).toBe("5s");

    now += 1_000;
    const errors: unknown[] = [];
    const logged = vi.spyOn(console, "error").mockImplementation((...said) => errors.push(said));
    const root = hydrateRoot(host, <Strip run={run} />, {
      onRecoverableError: (err) => errors.push(err),
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(errors).toEqual([]);
    logged.mockRestore();

    // The clock goes on ticking.
    now += 2_000;
    await expect.poll(time, { timeout: 3_000 }).toBe("8s");

    flushSync(() => root.unmount());
    host.remove();
  });
});
