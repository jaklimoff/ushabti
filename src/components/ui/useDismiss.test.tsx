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

  test("leaves the popover open on an Escape a control inside it already answered", async () => {
    const onClose = vi.fn();
    function Asking() {
      const ref = useDismiss<HTMLDivElement>(onClose, true);
      return (
        <div ref={ref}>
          <button
            onKeyDown={(e) => {
              /* Answered and left to bubble, as an editor inside a menu does. */
              if (e.key === "Escape") e.preventDefault();
            }}
          >
            Cancel
          </button>
          <button>Other</button>
        </div>
      );
    }
    await render(<Asking />);
    await page.getByRole("button", { name: "Cancel" }).element().focus();
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    /* An Escape nothing else answered still closes it. */
    await page.getByRole("button", { name: "Other" }).element().focus();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("closes one popover inside another one press at a time, the inner first", async () => {
    const closed: string[] = [];
    function Nested() {
      const [outer, setOuter] = useState(true);
      const [inner, setInner] = useState(false);
      const outerRef = useDismiss<HTMLDivElement>(() => {
        closed.push("outer");
        setOuter(false);
      }, outer);
      const innerRef = useDismiss<HTMLDivElement>(() => {
        closed.push("inner");
        setInner(false);
      }, inner);
      if (!outer) return null;
      return (
        <div ref={outerRef} data-testid="outer">
          <button onClick={() => setInner(true)}>Open</button>
          {inner && <div ref={innerRef} data-testid="inner" />}
        </div>
      );
    }
    await render(<Nested />);
    await page.getByRole("button", { name: "Open" }).click();
    await expect.element(page.getByTestId("inner")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByTestId("inner")).not.toBeInTheDocument();
    await expect.element(page.getByTestId("outer")).toBeVisible();
    expect(closed).toEqual(["inner"]);

    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByTestId("outer")).not.toBeInTheDocument();
    expect(closed).toEqual(["inner", "outer"]);
  });

  test("finds the inner popover by where it is drawn when both open at once", async () => {
    const closed: string[] = [];
    function Inner() {
      /* Its effect runs before its parent's, so it opens first. */
      const ref = useDismiss<HTMLDivElement>(() => closed.push("inner"), true);
      return <div ref={ref} />;
    }
    function Outer() {
      const ref = useDismiss<HTMLDivElement>(() => closed.push("outer"), true);
      return (
        <div ref={ref}>
          <Inner />
        </div>
      );
    }
    await render(<Outer />);
    await userEvent.keyboard("{Escape}");
    expect(closed).toEqual(["inner"]);
  });
});
