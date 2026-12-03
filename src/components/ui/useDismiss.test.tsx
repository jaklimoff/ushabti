import { useState } from "react";
import { describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { useDismiss } from "./useDismiss";

/* Most callers hand in a new `close` on every render. */
function Popover({ onClose }: { onClose: (n: number) => void }) {
  const [n, setN] = useState(0);
  const ref = useDismiss<HTMLDivElement>(() => onClose(n), true);
  return (
    <div ref={ref}>
      <button onClick={() => setN((was) => was + 1)}>Draw again</button>
    </div>
  );
}

describe("useDismiss", () => {
  test("keeps its listeners while the popover draws again, and calls the latest close", async () => {
    const add = vi.spyOn(document, "addEventListener");
    const onClose = vi.fn();
    await render(<Popover onClose={onClose} />);
    const added = add.mock.calls.length;
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Draw again" }).click();
    expect(add.mock.calls.length).toBe(added);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenLastCalledWith(3);
    add.mockRestore();
  });
});
