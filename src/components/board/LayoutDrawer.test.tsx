import { afterEach, describe, expect, test } from "vitest";
import { commands, page, type Locator } from "vitest/browser";
import { newProject, renderWithBoard, withPhases, withTask, type Sent } from "@/test/board";
import { frameDrawn } from "@/test/keys";
import { BoardShell } from "./BoardApp";

/*
 * The Layout drawer of a board: who sees the card, the switch in the Card
 * heading, and the sample held in view while the drawing scrolls under it.
 * The editor itself is tested in `CardViewPanel.test.tsx`.
 */

const CARD = /^\/api\/(projects|views)\/[0-9a-f-]+\/card-view$/;
const byTestId = (id: string) => page.getByTestId(id);
const drawer = () => byTestId("card-panel");
const held = () => byTestId("card-sample-held");
const zone = (place: string) => byTestId(`card-zone-${place}`);
const drawn = (name: string) =>
  byTestId("card-drawing").getByRole("button", { name: new RegExp(`^${name}, `) });

function project() {
  const data = withPhases(newProject());
  withTask(data, "Holds a priority", { Status: "Todo", Priority: "Urgent" });
  return data;
}

async function open(data = project()) {
  const drawnBoard = await renderWithBoard(<BoardShell initialTask={null} />, data);
  await byTestId("card-button").click();
  await expect.element(drawer()).toBeVisible();
  await expect.element(held()).toBeVisible();
  return drawnBoard;
}

/** The drawer's scrolling body, the box the sample is held in. */
function body(): HTMLElement {
  return held().element().closest('[data-testid="card-panel"] > div:last-child') as HTMLElement;
}

async function scrollTo(top: number) {
  body().scrollTop = top;
  body().dispatchEvent(new Event("scroll"));
  await frameDrawn();
}

const middle = (locator: Locator) => {
  const r = locator.element().getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};

function lineColour(): string {
  const probe = document.createElement("div");
  probe.style.color = "var(--line)";
  document.body.append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}

afterEach(async () => {
  await page.viewport(1440, 900);
});

describe("The Layout drawer", () => {
  test("is what the Layout button opens, and says who sees the card", async () => {
    await open();
    const button = byTestId("card-button");
    await expect.element(button).toHaveTextContent("Layout");
    await expect.element(button).toHaveAttribute("title", "Arrange how Board is drawn");
    await expect.element(page.getByRole("complementary", { name: "Layout" })).toBeVisible();
    await expect.element(drawer().getByRole("heading", { name: "Layout", level: 2 })).toBeVisible();
    await expect.element(drawer().getByText("How Board is drawn")).toBeVisible();
    await expect.element(drawer().getByRole("heading", { name: "Card", level: 3 })).toBeVisible();
    await expect
      .poll(() => byTestId("card-panel-note").element().querySelector("span")?.textContent)
      .toBe(
        "Everyone on Board sees this card. It is the default one, also on Phases. Your first change gives Board its own.",
      );
    await expect
      .element(drawer().getByRole("button", { name: "Change the default instead" }))
      .toBeVisible();
    await expect
      .element(drawer().getByText("Drag a chip to move it. Click one to change how it reads."))
      .toBeVisible();
  });

  test("the Card heading carries Drawing and Rows, which switch the editor as Card and List did", async () => {
    await open();
    const shape = drawer().getByRole("group", { name: "Arrange the card as" });
    const head = drawer().getByRole("heading", { name: "Card", level: 3 });
    // The switch sits in the heading's row, at its right.
    expect(shape.element().parentElement).toBe(head.element().parentElement);
    expect(shape.element().getBoundingClientRect().left).toBeGreaterThan(
      head.element().getBoundingClientRect().left,
    );
    await expect
      .element(shape.getByRole("button", { name: "Drawing" }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(byTestId("card-drawing")).toBeVisible();

    await shape.getByRole("button", { name: "Rows" }).click();
    await expect.element(byTestId("card-row").first()).toBeVisible();
    await expect.poll(() => byTestId("card-drawing").elements().length).toBe(0);
    await expect
      .poll(() => drawer().getByText("Drag a chip to move it.", { exact: false }).elements().length)
      .toBe(0);

    await shape.getByRole("button", { name: "Drawing" }).click();
    await expect.element(byTestId("card-drawing")).toBeVisible();
  });

  test("the sample stays at the top while the drawing scrolls, with a hairline under it", async () => {
    await page.viewport(1440, 700);
    await open();
    const sample = held().element();
    expect(getComputedStyle(sample).position).toBe("sticky");
    expect(sample.hasAttribute("data-stuck")).toBe(false);

    await scrollTo(400);
    expect(body().scrollTop).toBeGreaterThan(100);
    await expect.poll(() => sample.hasAttribute("data-stuck")).toBe(true);
    expect(
      Math.abs(sample.getBoundingClientRect().top - body().getBoundingClientRect().top),
    ).toBeLessThan(1);
    expect(getComputedStyle(sample).borderBottomColor).toBe(lineColour());
    expect(getComputedStyle(sample).borderBottomWidth).toBe("1px");
    expect(getComputedStyle(sample).boxShadow).toBe("none");

    await scrollTo(0);
    await expect.poll(() => sample.hasAttribute("data-stuck")).toBe(false);
  });

  test("in a window under 680px high the sample scrolls away with the rest", async () => {
    await page.viewport(1440, 640);
    await open();
    const sample = held().element();
    await expect.poll(() => getComputedStyle(sample).position).toBe("static");
    await scrollTo(300);
    expect(body().scrollTop).toBeGreaterThan(100);
    expect(sample.getBoundingClientRect().top).toBeLessThan(body().getBoundingClientRect().top);
    expect(sample.hasAttribute("data-stuck")).toBe(false);
  });

  test("a lifted chip draws above the held sample, and dropped there it goes back and writes nothing", async () => {
    await page.viewport(1440, 700);
    const { sent } = await open();
    const cardWrites = () => [...sent("PATCH", CARD)] as Sent[];

    // The header boxes scroll under the held sample.
    const headTop = zone("headerL").element().getBoundingClientRect().top;
    const sampleBottom = held().element().getBoundingClientRect().bottom;
    await scrollTo(headTop - body().getBoundingClientRect().top - 40);
    await expect.poll(() => held().element().hasAttribute("data-stuck")).toBe(true);
    expect(zone("headerL").element().getBoundingClientRect().top).toBeLessThan(sampleBottom);

    const from = middle(drawn("Due"));
    const placeBefore = drawn("Due").element().getAttribute("data-place");
    const over = middle(byTestId("card-sample"));
    await commands.hold(from, over);
    await expect.element(zone("body")).toHaveAttribute("data-open");
    // What the pointer sees there is the lifted chip, not the sample.
    const point = middle(byTestId("card-sample"));
    const top = document.elementFromPoint(point.x, point.y);
    const lifted = drawn("Due").element();
    expect(lifted.contains(top) || top === lifted).toBe(true);
    // No zone says it is under the chip.
    await expect
      .poll(() => document.querySelectorAll('[data-testid^="card-zone-"][data-over]').length)
      .toBe(0);
    await commands.letGo();

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(cardWrites()).toEqual([]);
    await expect.element(drawn("Due")).toHaveAttribute("data-place", placeBefore!);
  });
});
