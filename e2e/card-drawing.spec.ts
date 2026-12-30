import { expect } from "@playwright/test";
import {
  addTask,
  card,
  createProject,
  reloadSettings,
  dragOnto,
  gotoSettings,
  propertyRowOrder,
  register,
  test,
  unique,
} from "./helpers";

/*
 * The drag on the big card of the card view page. What each drop writes is a
 * component test, in `src/components/settings/CardViewPanel.test.tsx`; this
 * one holds the real pointer, the keyboard and a reload.
 */

test.describe("Card drawing", () => {
  test("a chip dragged on the big card moves to another place", async ({ page }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Dragged"));
    await addTask(page, "Todo", "Arranged by drags");

    await gotoSettings(page, projectId, "card");
    const drawing = page.getByTestId("card-drawing");
    await expect(drawing.getByText("Drag a chip to another place, or off the card.")).toBeVisible();
    const zone = (place: string) => page.getByTestId(`card-zone-${place}`);

    await dragOnto(
      page,
      drawing.getByRole("button", { name: "Priority, header left" }),
      zone("footerR"),
      /\/card-view$/,
    );
    await expect(
      zone("footerR").getByRole("button", { name: "Priority, footer right" }),
    ).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Priority on the card" })).toHaveCount(0);

    // A held date shows the edge closed.
    const due = drawing.getByRole("button", { name: /^Due, / });
    const from = (await due.boundingBox())!;
    const edge = (await zone("edge").boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 6, from.y + from.height / 2 + 6, { steps: 4 });
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2, { steps: 20 });
    await expect(zone("edge")).toHaveAttribute("data-closed", "");
    await page.screenshot({ path: testInfo.outputPath("seen-edge-closed.png") });
    await page.mouse.up();
    await expect(zone("edge")).not.toHaveAttribute("data-closed");
    await expect(zone("edge").getByRole("button", { name: /^Due, / })).toHaveCount(0);

    // The keyboard takes Priority down to the tray.
    await zone("footerR").getByRole("button", { name: "Priority, footer right" }).focus();
    await page.keyboard.press("Space");
    await expect(zone("body")).toHaveAttribute("data-open", "");
    // dnd-kit hears the arrows from a timer after the lift.
    // eslint-disable-next-line playwright/no-wait-for-timeout -- a lifted card's columns are measured after the lift, and nothing says when
    await page.waitForTimeout(150);
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("card-off")).toHaveAttribute("data-over", "");
    await page.keyboard.press("Space");
    await expect(
      page.getByTestId("card-off").getByRole("button", { name: "Priority, not on the card" }),
    ).toBeVisible();

    await reloadSettings(page);
    await expect(
      page.getByTestId("card-off").getByRole("button", { name: "Priority, not on the card" }),
    ).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("seen-card-dragged.png"), fullPage: true });
  });

  test("a chip dragged along its row moves the property everywhere", async ({ page }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Reordered"));
    await addTask(page, "Todo", "Due comes first");

    await gotoSettings(page, projectId, "card");
    const drawing = page.getByTestId("card-drawing");
    await expect(
      drawing.getByText(
        "Drag it along its row to change the order. That order is the one order, so a list and Settings → Properties follow it.",
      ),
    ).toBeVisible();
    const chip = (name: string) => drawing.getByRole("button", { name: new RegExp(`^${name}, `) });

    // The editor sits under the default card on Views, so the footer starts
    // by the bottom edge, where the drag would scroll the page under it.
    await page
      .getByTestId("card-zone-footerL")
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await dragOnto(page, chip("Due"), chip("Estimate"), /\/row-order$/);
    const footer = await page
      .getByTestId("card-zone-footerL")
      .getByTestId("card-drawn")
      .evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).title));
    expect(footer.indexOf("Due")).toBe(footer.indexOf("Estimate") - 1);
    await page.screenshot({ path: testInfo.outputPath("seen-chip-reordered.png"), fullPage: true });

    // A built-in chip moves along its row as a property does, and stays after a reload.
    await dragOnto(page, chip("Checklist"), chip("Due"), /\/row-order$/);
    const moved = () =>
      page
        .getByTestId("card-zone-footerL")
        .getByTestId("card-drawn")
        .evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).title));
    await expect
      .poll(async () => (await moved()).indexOf("Checklist"))
      .toBe((await moved()).indexOf("Due") - 1);
    await reloadSettings(page);
    await expect
      .poll(async () => {
        const now = await moved();
        return now.indexOf("Checklist") === now.indexOf("Due") - 1;
      })
      .toBe(true);

    await gotoSettings(page, projectId, "properties");
    await expect
      .poll(async () => {
        const rows = await propertyRowOrder(page);
        return rows.indexOf("Due") === rows.indexOf("Estimate") - 1;
      })
      .toBe(true);
    // Settings lists the built-ins in the same order, so Checklist stands before Due.
    const everyRow = () =>
      page
        .locator('[data-testid="property-box"], [data-testid="builtin-row"]')
        .evaluateAll((rows) =>
          rows.map(
            (row) =>
              row.querySelector<HTMLInputElement>('input[aria-label$=" property"]')?.value ??
              row.textContent?.replace("Built in", "").trim(),
          ),
        );
    await expect
      .poll(async () => {
        const rows = await everyRow();
        return rows.indexOf("Checklist") === rows.indexOf("Due") - 1;
      })
      .toBe(true);

    await page.goto(`/p/${projectId}`);
    await card(page, "Due comes first").click();
    const panel = page.getByTestId("task-panel");
    await expect(panel.locator("[data-property]").first()).toBeVisible();
    const fields = await panel
      .locator("[data-property]")
      .evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).dataset.property));
    expect(fields.indexOf("Due")).toBe(fields.indexOf("Estimate") - 1);
  });

  test("a face follows the order, and the key moved once may lead the square", async ({
    page,
  }, testInfo) => {
    await register(page, "Ada Lovelace");
    const projectId = await createProject(page, unique("Faces"));
    const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
    type Prop = { id: string; name: string; options: { id: string; name: string }[] };
    const prop = (name: string) => (board.properties as Prop[]).find((p) => p.name === name)!;
    const option = (name: string, of: string) => prop(name).options.find((o) => o.name === of)!.id;
    const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: {
        title: "Has a face",
        values: {
          [prop("Status").id]: option("Status", "Todo"),
          [prop("Priority").id]: option("Priority", "Urgent"),
          [prop("Assignee").id]: board.members[0].id,
          [prop("Labels").id]: [option("Labels", "bug")],
        },
      },
    });
    expect(made.status()).toBe(201);
    const assignee = prop("Assignee").id;
    const labels = prop("Labels").id;
    const priority = prop("Priority").id;

    await gotoSettings(page, projectId, "card");
    const drawing = page.getByTestId("card-drawing");
    const chip = (name: string) => drawing.getByRole("button", { name: new RegExp(`^${name}, `) });
    const inZone = (place: string) =>
      page
        .getByTestId(`card-zone-${place}`)
        .getByTestId("card-drawn")
        .evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).title));

    // A face dropped on a chip with words moves, and no note says it stayed.
    await dragOnto(page, chip("Assignee"), chip("Labels"), /\/row-order$/);
    await expect.poll(() => inZone("headerR")).toEqual(["Labels", "Assignee"]);
    await expect(drawing.getByText("moved in the order.")).toHaveCount(0);

    // On the left of the header it lands after the key; the square stays first.
    await dragOnto(page, chip("Assignee"), page.getByTestId("card-zone-headerL"), /\/card-view$/);
    await expect.poll(() => inZone("headerL")).toEqual(["Priority", "Task ID", "Assignee"]);
    await page.screenshot({ path: testInfo.outputPath("seen-face-after-key.png"), fullPage: true });

    // The key moved once stands where the order puts it, before the square too.
    await dragOnto(page, chip("Task ID"), chip("Priority"), /\/row-order$/);
    await dragOnto(page, chip("Task ID"), chip("Priority"), /\/row-order$/);
    await expect.poll(() => inZone("headerL")).toEqual(["Task ID", "Priority", "Assignee"]);

    await page.goto(`/p/${projectId}`);
    await expect(card(page, "Has a face")).toBeVisible();
    const items = () =>
      card(page, "Has a face")
        .getByTestId("card-chip")
        .evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).dataset.item));
    await expect.poll(items).toEqual(expect.arrayContaining([priority, "_key", assignee, labels]));
    const drawn = (await items()).filter((i) => [priority, "_key", assignee].includes(i!));
    expect(drawn).toEqual(["_key", priority, assignee]);
    await page.screenshot({ path: testInfo.outputPath("seen-board-face-after-key.png") });
  });
});
