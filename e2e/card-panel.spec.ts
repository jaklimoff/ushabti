import { expect, test, type Page } from "@playwright/test";
import {
  addListView,
  addTask,
  card,
  createProject,
  dragOnto,
  holdsStill,
  register,
  settles,
  unique,
} from "./helpers";

/*
 * The card editor in a panel on the board. One board card on the stand-in
 * task sits above it, and the board behind changes at once too.
 */

/**
 * A mouse press on the Layout button, in the browser's order: pointerdown, then
 * click a moment later. An open drawer lies over the button, so the press is
 * sent to the button itself, and like a press in Safari it moves no focus.
 */
async function pressCardButton(page: Page) {
  const button = page.getByTestId("card-button");
  await button.dispatchEvent("pointerdown", { button: 0, isPrimary: true, pointerType: "mouse" });
  // A frame apart, as a hand is: the page draws what the pointerdown did first.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
  await button.dispatchEvent("pointerup", { button: 0, isPrimary: true, pointerType: "mouse" });
  await button.dispatchEvent("click", { button: 0 });
}

test.describe("Layout drawer", () => {
  test("the Layout button arranges the open view's card from the board", async ({
    page,
  }, testInfo) => {
    await register(page);
    await createProject(page, unique("Arranged"));
    await addTask(page, "Todo", "Arranged on the board");

    const boardName = "Board";
    const board = page.getByTestId("view-pill").filter({ hasText: boardName });
    await addListView(page, "Rows");
    await board.click();
    await expect(page.getByTestId("list-view")).toHaveCount(0);

    const key = card(page, "Arranged on the board").getByText(/^[A-Z0-9]+-1$/);
    await expect(key).toBeVisible();

    // The button sits before Sort.
    const tools = page.locator('[data-testid="card-button"], [data-testid="sort-button"]');
    await expect(tools.first()).toHaveAttribute("data-testid", "card-button");

    await expect(page.getByTestId("card-button")).toHaveText("Layout");
    await expect(page.getByTestId("card-button")).toHaveAttribute(
      "title",
      `Arrange how ${boardName} is drawn`,
    );
    await page.getByTestId("card-button").click();
    const panel = page.getByTestId("card-panel");
    await expect(panel.getByRole("heading", { name: "Layout", level: 2 })).toBeVisible();
    await expect(panel.getByText(`How ${boardName} is drawn`)).toBeVisible();
    await expect(panel.getByRole("heading", { name: "Card", level: 3 })).toBeVisible();
    const note = page.getByTestId("card-panel-note");
    await expect(note).toContainText(
      `Everyone on ${boardName} sees this card. It is the default one, also on List and Rows. Your first change gives ${boardName} its own.`,
    );
    await expect(
      panel.getByText("Drag a chip to move it. Click one to change how it reads."),
    ).toBeVisible();
    await expect(note.getByRole("button", { name: "Change the default instead" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("seen-card-panel.png") });

    // The first change forks the view, and the card behind changes at once.
    await panel.getByRole("button", { name: /^Task ID, / }).click();
    await page
      .getByRole("dialog", { name: "Task ID on the card" })
      .getByRole("button", { name: "Take off the card" })
      .click();
    await expect(key).toHaveCount(0);
    await expect(note).toContainText(
      `Everyone on ${boardName} sees this card. It is ${boardName}'s own, so a change to the default does not reach it.`,
    );
    await page.screenshot({ path: testInfo.outputPath("seen-card-panel-own.png") });

    // One drawer at a time, and a press outside it puts it away.
    await card(page, "Arranged on the board").click();
    await expect(page.getByTestId("task-panel")).toBeVisible();
    await expect(panel).toHaveCount(0);
    await page.getByTestId("board-crumb").click();
    await expect(page.getByTestId("task-panel")).toHaveCount(0);
    await page.getByTestId("card-button").click();
    await expect(panel).toBeVisible();

    // Escape puts it away.
    await panel.focus();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);

    // Use the default asks in place, and the key comes back.
    await page.getByTestId("card-button").click();
    await note.getByRole("button", { name: "Use the default" }).click();
    await note.getByRole("button", { name: "Yes, use the default" }).click();
    await expect(key).toBeVisible();
    await expect(note).toContainText("It is the default one");

    // The default can be edited from here too, and it names who draws it.
    await note.getByRole("button", { name: "Change the default instead" }).click();
    await expect(note).toContainText(
      `Everyone on ${boardName}, List and Rows sees this card. It is the default one.`,
    );
    await expect(note.getByRole("button", { name: `Back to ${boardName}` })).toBeVisible();

    // The change survives a reload, so it was written.
    await panel.getByRole("button", { name: /^Task ID, / }).click();
    await page
      .getByRole("dialog", { name: "Task ID on the card" })
      .getByRole("button", { name: "Take off the card" })
      .click();
    await expect(key).toHaveCount(0);
    await page.reload();
    await expect(card(page, "Arranged on the board")).toBeVisible();
    await expect(key).toHaveCount(0);
  });

  test("the sample card stays in view while the drawing scrolls, and scrolls away in a low window", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await register(page);
    await createProject(page, unique("Held"));

    await page.getByTestId("card-button").click();
    const panel = page.getByTestId("card-panel");
    const held = panel.getByTestId("card-sample-held");
    await expect(held).toBeVisible();
    await expect(held).not.toHaveAttribute("data-stuck");

    // The drawer's body scrolls the drawing under the held card.
    const scroll = (top: number) =>
      held.evaluate((el, to) => {
        const body = el.closest('[data-testid="card-panel"] > div:last-child') as HTMLElement;
        body.scrollTop = to;
      }, top);
    await scroll(400);
    await expect(held).toHaveAttribute("data-stuck", "");
    await expect(held).toHaveCSS("border-bottom-width", "1px");
    await expect(held).toHaveCSS("box-shadow", "none");
    await page.screenshot({ path: testInfo.outputPath("seen-layout-scrolled.png") });

    // A window under 680px high has no room to hold it.
    await scroll(0);
    await page.setViewportSize({ width: 1280, height: 640 });
    await expect(held).toHaveCSS("position", "static");
    await scroll(300);
    await expect(held).not.toHaveAttribute("data-stuck");
    await page.screenshot({ path: testInfo.outputPath("seen-layout-short.png") });
  });

  test("one board card on the stand-in task sits above the drawing", async ({ page }, testInfo) => {
    await register(page);
    await createProject(page, unique("Sampled"));
    await addTask(page, "Todo", "A card behind the panel");
    // The new task opens in its drawer, which lies over the Card button.
    await page.getByTestId("board-crumb").click();
    await expect(page.getByTestId("task-panel")).toHaveCount(0);

    await page.getByTestId("card-button").click();
    const panel = page.getByTestId("card-panel");
    const sample = panel.getByTestId("card-sample");
    const drawing = panel.getByTestId("card-drawing");
    const zone = (place: string) => panel.getByTestId(`card-zone-${place}`);
    await expect(sample.getByTestId("card")).toHaveCount(1);

    // It is above the drawing and exactly as wide as a card on the board.
    const drawn = (await sample.getByTestId("card").boundingBox())!;
    const behind = (await card(page, "A card behind the panel").boundingBox())!;
    expect(Math.abs(drawn.width - behind.width)).toBeLessThan(1);
    expect(drawn.y + drawn.height).toBeLessThan((await drawing.boundingBox())!.y);

    // Every row that is on the card shows a value on it.
    const rows = await drawing
      .getByTestId("card-drawn")
      .evaluateAll((nodes) =>
        nodes.map((n) => [(n as HTMLElement).dataset.item!, (n as HTMLElement).dataset.place!]),
      );
    const on = rows.filter(([, place]) => place !== "off");
    expect(on.length).toBeGreaterThan(4);
    for (const [id, place] of on) {
      const part =
        place === "edge"
          ? sample.getByTestId("card-edge")
          : id === "_desc"
            ? sample.getByTestId("card-desc")
            : sample.locator(`[data-item="${id}"]`);
      await expect(part.first(), `${id} draws on the card`).toBeVisible();
    }
    await expect(sample.getByTestId("card-title")).toBeVisible();

    // The chips are the board's size: nothing zooms them.
    const zoom = await drawing
      .getByTestId("card-drawn")
      .first()
      .evaluate((el) => getComputedStyle(el).zoom);
    expect(zoom).toBe("1");

    // An assignee and two labels share one line in Header right, which is
    // the wider side of its row.
    const right = zone("headerR");
    await expect(right.getByRole("button", { name: /^Assignee, / })).toBeVisible();
    await expect(right.getByRole("button", { name: /^Labels, / })).toBeVisible();
    const tops = await right
      .getByTestId("card-chip")
      .evaluateAll((nodes) => nodes.map((n) => Math.round(n.getBoundingClientRect().top)));
    expect(tops.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(6);
    expect((await right.boundingBox())!.width).toBeGreaterThan(
      (await zone("headerL").boundingBox())!.width,
    );
    expect((await zone("footerL").boundingBox())!.width).toBeGreaterThan(
      (await zone("footerR").boundingBox())!.width,
    );

    // Pointing at a chip lights its part of the card.
    const priority = drawing.getByRole("button", { name: "Priority, header left" });
    const priorityId = (await priority.getAttribute("data-item"))!;
    const lit = sample.locator(`[data-item="${priorityId}"]`);
    await priority.hover();
    await expect(lit).toHaveAttribute("data-lit", "");
    await expect(sample).toHaveAttribute("data-lighting", "");
    await page.screenshot({ path: testInfo.outputPath("seen-card-panel-sample.png") });
    await page.mouse.move(0, 0);
    await expect(lit).not.toHaveAttribute("data-lit");

    // A drag in the drawing redraws the card at once.
    await dragOnto(page, priority, zone("footerR"), /\/card-view$/);
    await expect(
      zone("footerR").getByRole("button", { name: "Priority, footer right" }),
    ).toBeVisible();
    await expect(lit).toBeVisible();

    // So does the keyboard drag: Priority goes down to the tray, and off the card.
    await zone("footerR").getByRole("button", { name: "Priority, footer right" }).focus();
    await expect(lit).toHaveAttribute("data-lit", "");
    await page.keyboard.press("Space");
    await expect(zone("body")).toHaveAttribute("data-open", "");
    // eslint-disable-next-line playwright/no-wait-for-timeout -- a lifted card's columns are measured after the lift, and nothing says when
    await page.waitForTimeout(150);
    await page.keyboard.press("ArrowDown");
    await expect(panel.getByTestId("card-off")).toHaveAttribute("data-over", "");
    await settles(page, /\/card-view$/, () => page.keyboard.press("Space"));
    await expect(
      panel.getByTestId("card-off").getByRole("button", { name: "Priority, not on the card" }),
    ).toBeVisible();
    await expect(lit).toHaveCount(0);

    // A click opens the chip's menu, and its place redraws the card.
    // A click just after a drop is the drop's own and does nothing, so it is
    // pressed again until the menu opens.
    const menu = page.getByRole("dialog", { name: "Priority on the card" });
    await expect(async () => {
      if (!(await menu.isVisible())) {
        await panel.getByRole("button", { name: "Priority, not on the card" }).click();
      }
      await expect(menu).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await menu.getByRole("button", { name: "Put Priority in the header left" }).click();
    await expect(lit).toBeVisible();

    // A chip dragged along its place moves the property, as on Settings.
    const chip = (name: string) => drawing.getByRole("button", { name: new RegExp(`^${name}, `) });
    await dragOnto(page, chip("Due"), chip("Estimate"), /\/row-order$/);
    const footer = await zone("footerL")
      .getByTestId("card-drawn")
      .evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).title));
    expect(footer.indexOf("Due")).toBe(footer.indexOf("Estimate") - 1);

    // The Rows shape redraws it too, and a row under the pointer lights its part.
    await panel
      .getByRole("group", { name: "Arrange the card as" })
      .getByRole("button", { name: "Rows", exact: true })
      .click();
    const row = panel.getByRole("button", { name: /^Priority on the card/ });
    await row.hover();
    await expect(lit).toHaveAttribute("data-lit", "");
    await row.click();
    await panel.getByRole("button", { name: "Take off the card" }).click();
    await expect(lit).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("seen-card-panel-list.png") });
  });

  test("a filled chip stays readable while another chip is lit", async ({ page }, testInfo) => {
    await register(page);
    await createProject(page, unique("Filled"));
    await addTask(page, "Todo", "Filled on the board");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("task-panel")).toHaveCount(0);

    await page.getByTestId("card-button").click();
    const panel = page.getByTestId("card-panel");
    const sample = panel.getByTestId("card-sample");
    const priority = panel.getByRole("button", { name: /^Priority, / });
    const id = (await priority.getAttribute("data-item"))!;
    await priority.click();
    await page
      .getByRole("dialog", { name: "Priority on the card" })
      .getByRole("button", { name: "Filled" })
      .click();
    await page.keyboard.press("Escape");
    await page.mouse.move(0, 0);

    const chip = sample.locator(`[data-item="${id}"]`);
    await expect(chip).toHaveAttribute("data-fill", "");
    const look = () =>
      chip.evaluate(async (el) => {
        // A colour read in the middle of its transition is neither end.
        await Promise.all(el.getAnimations().map((a) => a.finished));
        const probe = document.createElement("span");
        probe.style.background = "var(--bg-chip)";
        probe.style.color = "var(--text-meta)";
        el.appendChild(probe);
        const want = getComputedStyle(probe);
        const got = getComputedStyle(el);
        const out = {
          background: got.backgroundColor,
          color: got.color,
          ground: want.backgroundColor,
          meta: want.color,
        };
        probe.remove();
        return out;
      });
    // Its own look, read while it is the one lit.
    await priority.hover();
    await expect(chip).toHaveAttribute("data-lit", "");
    const own = await look();
    expect(own.background).not.toBe(own.ground);

    // Another chip lit: the filled one steps back onto the chip ground.
    await panel.getByRole("button", { name: /^Task ID, / }).hover();
    await expect(chip).not.toHaveAttribute("data-lit");
    await expect(sample).toHaveAttribute("data-lighting", "");
    await expect.poll(async () => (await look()).background).toBe(own.ground);
    expect((await look()).color).toBe(own.meta);
    await page.screenshot({ path: testInfo.outputPath("seen-card-panel-filled-back.png") });

    // Lit itself, it keeps its own fill and ink.
    await priority.hover();
    await expect(chip).toHaveAttribute("data-lit", "");
    await expect.poll(async () => (await look()).background).toBe(own.background);
    expect((await look()).color).toBe(own.color);
    await page.screenshot({ path: testInfo.outputPath("seen-card-panel-filled-lit.png") });
  });

  test("a list opens its Columns, and a board its card", async ({ page }, testInfo) => {
    await register(page);
    await createProject(page, unique("Columns"));
    await addTask(page, "Todo", "Has a priority");
    await addListView(page, "Rows");

    const drawer = page.getByTestId("columns-panel");
    const heading = (name: string) =>
      page.getByTestId("list-head-name").filter({ hasText: new RegExp(`^${name}$`, "i") });

    await expect(page.getByTestId("card-button")).toContainText("Columns");
    await page.getByTestId("card-button").click();
    await expect(drawer.getByRole("heading", { name: "Columns" })).toBeVisible();
    await expect(page.getByTestId("card-panel")).toHaveCount(0);

    // A tick takes the column off this list, for everyone, and it stays off.
    await expect(heading("Priority")).toBeVisible();
    await drawer.getByRole("checkbox", { name: "Priority", exact: true }).click();
    await expect(heading("Priority")).toHaveCount(0);

    // A look is picked from its menu, and saved.
    await drawer.getByRole("button", { name: /^Status reads as/ }).click();
    await drawer.getByRole("menuitemradio", { name: /Filled/ }).click();
    await expect(drawer.getByRole("button", { name: /^Status reads as/ })).toHaveAccessibleName(
      "Status reads as Filled",
    );
    await page.screenshot({ path: testInfo.outputPath("seen-columns-drawer.png") });

    await page.reload();
    await expect(page.getByTestId("list-view")).toBeVisible();
    await expect(heading("Priority")).toHaveCount(0);
    await page.getByTestId("card-button").click();
    await expect(drawer.getByRole("button", { name: /^Status reads as/ })).toHaveAccessibleName(
      "Status reads as Filled",
    );

    // A press outside puts the drawer away, and on a board the same button opens the layout.
    await page.getByTestId("view-pill").filter({ hasText: "Board" }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page.getByTestId("card-button")).toContainText("Layout");
    await page.getByTestId("card-button").click();
    await expect(page.getByTestId("card-panel")).toBeVisible();
  });

  test("the button shuts its own drawer, and Escape puts away one thing", async ({
    page,
  }, testInfo) => {
    await register(page);
    await createProject(page, unique("Shut"));
    await addTask(page, "Todo", "Picked behind the drawer");
    await addTask(page, "Todo", "Renamed by the press");

    // A title typed in the task panel is saved when the press opens the card.
    const taskPanel = page.getByTestId("task-panel");
    await expect(taskPanel).toBeVisible();
    await page.getByTestId("task-title").fill("Renamed by the button");
    await pressCardButton(page);
    const panel = page.getByTestId("card-panel");
    await expect(panel).toBeVisible();
    await expect(taskPanel).toHaveCount(0);
    await expect(card(page, "Renamed by the button")).toBeVisible();

    // A second press shuts it, and it stays shut.
    await pressCardButton(page);
    await expect(panel).toHaveCount(0);
    expect(await holdsStill(page, () => panel.count(), 300)).toBe(0);
    await expect(page.getByTestId("card-button")).toHaveAttribute("aria-expanded", "false");

    // With cards picked, the first Escape puts the drawer away and the second the picks.
    await page.getByTestId("card-button").click();
    await expect(panel).toBeVisible();
    await card(page, "Picked behind the drawer").getByTestId("card-pick").click();
    await card(page, "Renamed by the button").getByTestId("card-pick").click();
    await expect(page.getByTestId("pick-count")).toContainText("2 selected");
    await card(page, "Picked behind the drawer").focus();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId("pick-count")).toContainText("2 selected");
    await page.screenshot({ path: testInfo.outputPath("seen-escape-keeps-picks.png") });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pick-bar")).toHaveCount(0);

    // The title was written: it is still there after a reload.
    await page.reload();
    await expect(card(page, "Renamed by the button")).toBeVisible();

    // On a list the Columns button shuts its own drawer the same way.
    await addListView(page, "Rows");
    await expect(page.getByTestId("card-button")).toContainText("Columns");
    await page.getByTestId("card-button").click();
    const columns = page.getByTestId("columns-panel");
    await expect(columns).toBeVisible();
    await pressCardButton(page);
    await expect(columns).toHaveCount(0);
    expect(await holdsStill(page, () => columns.count(), 300)).toBe(0);
  });
});
