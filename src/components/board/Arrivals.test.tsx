import { describe, expect, test } from "vitest";
import { render } from "vitest-browser-react";
import { ARRIVAL_MS, useArrivals } from "./useArrivals";

/*
 * A card rises only when its task reaches a board somebody is already
 * watching, and only for a moment: a card dragged to another column later
 * mounts again there and must not rise a second time.
 */

function Probe({ ids, tick }: { ids: string[]; tick: number }) {
  const fresh = useArrivals(ids);
  return <output data-tick={tick}>{[...fresh].join(",")}</output>;
}

describe("useArrivals", () => {
  test("names only what came after the first paint, and forgets it after the rise", async () => {
    const screen = await render(<Probe ids={["a", "b"]} tick={0} />);
    const out = screen.container.querySelector("output")!;
    expect(out.textContent).toBe("");

    await screen.rerender(<Probe ids={["a", "b", "c"]} tick={1} />);
    expect(out.textContent).toBe("c");

    /* Gone and back again is not new: the board has held it. */
    await screen.rerender(<Probe ids={["a", "c"]} tick={2} />);
    await screen.rerender(<Probe ids={["a", "b", "c"]} tick={3} />);
    expect(out.textContent).toBe("c");

    await new Promise((done) => setTimeout(done, ARRIVAL_MS + 50));
    await screen.rerender(<Probe ids={["a", "b", "c"]} tick={4} />);
    expect(out.textContent).toBe("");
  });
});
