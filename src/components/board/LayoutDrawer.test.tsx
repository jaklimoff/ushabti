import { useEffect } from "react";
import { afterEach, describe, expect, test } from "vitest";
import { commands, page, userEvent, type Locator } from "vitest/browser";
import type { BoardData, ViewKind } from "@/lib/types";
import { newProject, renderWithBoard, withPhases, withTask, type Sent } from "@/test/board";
import { frameDrawn } from "@/test/keys";
import { BoardShell } from "./BoardApp";
import { lensSend } from "./Filters";
import { useBoardActions, type BoardActions } from "./store";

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
    /* The button is let go of whatever the asserts say: a mouse left down
       carries the drag into the next test, whose first press then lands on
       nothing. */
    try {
      await commands.hold(from, over);
      await expect.element(zone("body")).toHaveAttribute("data-open");
      /* What the pointer sees there is the lifted chip, not the sample. It is
         asked until it holds: a chip held near the top of the drawer scrolls
         it, and the chip catches up with the scroll a frame later, so one
         read can find it a few pixels short of the pointer. */
      const onTop = () => {
        const top = document.elementFromPoint(over.x, over.y);
        const lifted = drawn("Due").element();
        return lifted.contains(top) || top === lifted;
      };
      await expect
        .poll(onTop, { message: "the lifted chip is under the pointer, above the sample" })
        .toBe(true);
      // No zone says it is under the chip.
      await expect
        .poll(() => document.querySelectorAll('[data-testid^="card-zone-"][data-over]').length)
        .toBe(0);
    } finally {
      await commands.letGo();
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(cardWrites()).toEqual([]);
    await expect.element(drawn("Due")).toHaveAttribute("data-place", placeBefore!);
  });
});

const LENS = /^\/api\/views\/[0-9a-f-]+\/lens$/;
const slider = () => page.getByRole("slider", { name: "Column width" });
const section = () => byTestId("layout-board");

/** The width a box is drawn at, to the pixel. */
const widthOf = (el: Element) => Math.round(el.getBoundingClientRect().width);
const openColumns = () =>
  [...document.querySelectorAll('[data-testid="column"]')].filter(
    (c) => !c.querySelector('[data-testid="column-strip"]'),
  );

/** Moves the slider as a pointer does: a step at a time, then let go. */
function slide(to: number[]) {
  const el = slider().element() as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  for (const value of to) {
    set.call(el, String(value));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return () => el.dispatchEvent(new Event("change", { bubbles: true }));
}

function widthProject(width = 272, kind: ViewKind = "board"): BoardData {
  const data = project();
  data.views[0] = { ...data.views[0], lensBoardWidth: width, kind };
  return data;
}

const boardWidthsSent = (sent: (m?: string, p?: RegExp) => Sent[]) =>
  sent("PUT", LENS).map((s) => (s.body as { board?: { width: number } }).board?.width);

describe("The Board section of the Layout drawer", () => {
  test("sits above Card with Column width 240 to 400 in steps of 8, at 272, and says only I see it", async () => {
    await open();
    await expect.element(section().getByRole("heading", { name: "Board", level: 3 })).toBeVisible();
    const headings = [...drawer().element().querySelectorAll("h3")].map((h) => h.textContent);
    expect(headings.slice(0, 2)).toEqual(["Board", "Card"]);
    await expect.element(slider()).toHaveAttribute("min", "240");
    await expect.element(slider()).toHaveAttribute("max", "400");
    await expect.element(slider()).toHaveAttribute("step", "8");
    await expect.element(slider()).toHaveValue("272");
    await expect.element(section().getByText("272px")).toBeVisible();
    await expect
      .poll(() => section().element().querySelector("span")?.textContent)
      .toBe("Only you see this width, and only on Board.");
    // At the default the thumb stands on the notch, and there is nothing to reset.
    expect(section().element().querySelector('[data-testid="width-notch"]')).toBeNull();
    await expect
      .element(section().getByRole("button", { name: "Reset my width" }))
      .not.toBeInTheDocument();
    // The hit area is 24 high.
    expect(Math.round(slider().element().getBoundingClientRect().height)).toBe(24);
  });

  test("redraws the columns at each step and writes once, on the release; a fold stays 40", async () => {
    const data = project();
    const status = data.properties.find((p) => p.name === "Status")!;
    const done = status.options.find((o) => o.name === "Done")!;
    data.views[0] = { ...data.views[0], startFolded: [done.id] };
    const { sent } = await open(data);
    const folded = () =>
      document.querySelector('[data-testid="column-strip"]')!.closest('[data-testid="column"]')!;
    expect(widthOf(folded())).toBe(40);
    for (const column of openColumns()) expect(widthOf(column)).toBe(272);

    const release = slide([280, 296, 336]);
    await expect.poll(() => openColumns().map(widthOf)).toEqual(openColumns().map(() => 336));
    expect(widthOf(byTestId("add-column").element())).toBe(336);
    expect(widthOf(folded())).toBe(40);
    await expect.element(section().getByText("336px")).toBeVisible();
    expect(sent("PUT", LENS)).toEqual([]);

    release();
    await expect.poll(() => boardWidthsSent(sent)).toEqual([336]);
    expect(sent("PUT", LENS)[0].body).toEqual({
      filters: { rules: [] },
      sort: null,
      widths: {},
      board: { width: 336 },
    });
    // Off the default the notch shows in the track, and so does Reset.
    expect(section().element().querySelector('[data-testid="width-notch"]')).not.toBeNull();
    await expect.element(section().getByRole("button", { name: "Reset my width" })).toBeVisible();
  });

  test("draws a saved width on the first paint, and Reset my width puts 272 back", async () => {
    const { sent } = await renderWithBoard(<BoardShell initialTask={null} />, widthProject(336));
    // Before the drawer is opened at all.
    for (const column of openColumns()) expect(widthOf(column)).toBe(336);
    await byTestId("card-button").click();
    await expect.element(slider()).toHaveValue("336");
    await section().getByRole("button", { name: "Reset my width" }).click();
    await expect.poll(() => boardWidthsSent(sent)).toEqual([272]);
    /* From e2e/board-width.spec.ts, "Reset my width puts 272 back and leaves
       no lens": the lens sent is the default width alone, which the route
       deletes ("leaves no row at the default" in `lens-route.test.ts`). */
    expect(sent("PUT", LENS).at(-1)!.body).toEqual({
      filters: { rules: [] },
      sort: null,
      widths: {},
      board: { width: 272 },
    });
    for (const column of openColumns()) expect(widthOf(column)).toBe(272);
    await expect
      .element(section().getByRole("button", { name: "Reset my width" }))
      .not.toBeInTheDocument();
    expect(section().element().querySelector('[data-testid="width-notch"]')).toBeNull();
  });

  test("the arrows move it one step, it shows a focus ring, and Escape still closes the drawer", async () => {
    const { sent } = await open();
    (slider().element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(slider()).toHaveValue("280");
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    await expect.element(slider()).toHaveValue("264");
    await expect.poll(() => boardWidthsSent(sent).at(-1)).toBe(264);
    for (const column of openColumns()) expect(widthOf(column)).toBe(264);
    expect(slider().element().matches(":focus-visible")).toBe(true);
    // The accent ring every control wears.
    expect(getComputedStyle(slider().element()).outlineStyle).toBe("solid");
    expect(getComputedStyle(slider().element()).outlineWidth).toBe("2px");

    await userEvent.keyboard("{Escape}");
    await expect.element(drawer()).not.toBeInTheDocument();
  });

  test("is not drawn on a list, nor on a phone", async () => {
    await renderWithBoard(<BoardShell initialTask={null} />, widthProject(272, "list"));
    await page
      .getByRole("button", { name: /^Columns|^Layout/ })
      .first()
      .click();
    await expect.element(page.getByRole("complementary").first()).toBeVisible();
    expect(document.querySelector('[data-testid="layout-board"]')).toBeNull();
  });

  test("is hidden on a screen 560 wide or less", async () => {
    await page.viewport(520, 800);
    await renderWithBoard(<BoardShell initialTask={null} />, widthProject(336));
    await page
      .getByRole("button", { name: /Layout/ })
      .first()
      .click();
    await expect.element(drawer()).toBeVisible();
    await expect.element(section()).not.toBeVisible();
  });
});

describe("Every lens write carries my board width", () => {
  const held: { actions: BoardActions | null } = { actions: null };
  function Probe() {
    const actions = useBoardActions();
    useEffect(() => {
      held.actions = actions;
    });
    return null;
  }

  test("a rule, a sort, list widths, Clear and the filter box's leave all keep 336", async () => {
    const data = widthProject(336);
    const { sent } = await renderWithBoard(
      <>
        <BoardShell initialTask={null} />
        <Probe />
      </>,
      data,
    );
    const status = data.properties.find((p) => p.name === "Status")!;
    const rule = { propertyId: status.id, op: "is" as const, values: [status.options[0].id] };
    await held.actions!.setLens([rule]);
    await held.actions!.setSort({ columnId: "_title", direction: "asc" });
    await held.actions!.setWidths({ _title: 0.3 });
    await held.actions!.clearLens();
    expect(boardWidthsSent(sent)).toEqual([336, 336, 336, 336]);
    for (const column of openColumns()) expect(widthOf(column)).toBe(336);

    expect(lensSend(data.views[0], [rule]).body).toMatchObject({ board: { width: 336 } });
  });
});
