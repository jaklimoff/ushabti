import { expect, type Locator, type Page } from "@playwright/test";
import {
  animationsEnd,
  card,
  createProject,
  descriptionBox,
  register,
  test,
  unique,
} from "./helpers";

/*
 * The fields of an open task read as words, not as a form. No rule under a
 * row, no box round a value at rest; the ground, the caret, the ✕ and the +
 * come back when somebody reaches for a value, and nothing moves when they
 * do. The phone, where they always show, is `PanelFields.touch.test.tsx`.
 */

type Board = {
  properties: { id: string; name: string; options: { id: string; name: string }[] }[];
};

/** What a token paints, read off the page the way the browser writes it. */
async function painted(page: Page, prop: "background-color" | "color", token: string) {
  return page.evaluate(
    ([prop, token]) => {
      const probe = document.createElement("div");
      probe.style.setProperty(prop, `var(${token})`);
      document.body.append(probe);
      const value = getComputedStyle(probe).getPropertyValue(prop);
      probe.remove();
      return value;
    },
    [prop, token],
  );
}

async function sizeOf(page: Page, token: string) {
  return page.evaluate((token) => {
    const probe = document.createElement("div");
    probe.style.fontSize = `var(${token})`;
    document.body.append(probe);
    const value = getComputedStyle(probe).fontSize;
    probe.remove();
    return value;
  }, token);
}

function row(page: Page, name: string): Locator {
  return page.locator(`[data-property="${name}"]`);
}

/** Where every button of the fields sits, to prove a hover moves none. */
async function places(page: Page) {
  return page.locator("[data-property] button").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    }),
  );
}

const rest = async (page: Page) => page.mouse.move(5, 5);

test.use({ viewport: { width: 1440, height: 900 } });

test("the panel's fields read as words, and a value shows its controls when reached for", async ({
  page,
}, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Fields"));
  for (const made of [
    { name: "Ready to ship", type: "checkbox" },
    { name: "Note", type: "text" },
  ]) {
    const res = await page.request.post(`/api/projects/${projectId}/properties`, { data: made });
    expect(res.status()).toBe(201);
  }
  const board: Board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const prop = (name: string) => board.properties.find((p) => p.name === name)!;
  const option = (name: string, value: string) =>
    prop(name).options.find((o) => o.name === value)!.id;
  for (const [title, values] of [
    [
      "Fields at rest",
      {
        [prop("Status").id]: option("Status", "Todo"),
        [prop("Estimate").id]: option("Estimate", "M"),
        [prop("Labels").id]: [option("Labels", "bug")],
      },
    ],
    ["Nothing picked", {}],
  ] as const) {
    const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, values },
    });
    expect(res.ok()).toBeTruthy();
  }

  await page.goto(`/p/${projectId}`);
  await card(page, "Fields at rest").click();
  await expect(page.getByTestId("task-title")).toHaveText("Fields at rest");
  await rest(page);

  const chip = await painted(page, "background-color", "--bg-chip");
  const reach = await painted(page, "background-color", "--bg-menu-hover");
  const meta = await painted(page, "color", "--text-meta");
  const text = await painted(page, "color", "--text");
  const none = "rgba(0, 0, 0, 0)";

  // No rule spans the panel above the end of the writing: not under the
  // head, not between rows, not above the description.
  await expect(descriptionBox(page)).toBeVisible();
  const rules = await page.getByTestId("task-panel").evaluate((panel) => {
    const writing = panel.querySelector('[data-testid="live-editor"]') ?? panel;
    const top = writing.getBoundingClientRect().top;
    const wide = panel.getBoundingClientRect().width * 0.8;
    const found: string[] = [];
    for (const el of panel.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width < wide || r.top >= top) continue;
      const css = getComputedStyle(el);
      // The description's own box stays: it is a box on every side, not a rule.
      if (el.contains(writing) && parseFloat(css.borderLeftWidth) > 0) continue;
      for (const side of ["Top", "Bottom"] as const) {
        if (side === "Bottom" && r.bottom > top) continue;
        const drawn =
          parseFloat(css[`border${side}Width`]) > 0 &&
          css[`border${side}Style`] !== "none" &&
          css[`border${side}Color`] !== "rgba(0, 0, 0, 0)";
        if (drawn) found.push(`${el.tagName}.${el.className} ${side}`);
      }
    }
    return found;
  });
  expect(rules).toEqual([]);
  for (const name of ["Status", "Estimate", "Labels", "Note"]) {
    const value = row(page, name);
    await expect(value).toHaveCSS("border-top-width", "0px");
    await expect(value.locator("xpath=preceding-sibling::*[1]")).toHaveCSS(
      "border-top-width",
      "0px",
    );
  }

  // A single value is its mark and its name at rest.
  const status = row(page, "Status").getByRole("button").first();
  const caret = status.locator("svg").last();
  await expect(status).toHaveCSS("background-color", none);
  await expect(status).toHaveCSS("box-shadow", "none");
  await expect(caret).toHaveCSS("opacity", "0");
  const person = row(page, "Assignee").getByRole("button").first();
  await expect(person).toHaveCSS("box-shadow", "none");
  await expect(person).toHaveCSS("background-color", none);

  // The panel slides in; a place read before it stops is a pixel off.
  await animationsEnd(page.getByTestId("task-panel"));
  const before = await places(page);

  // On hover it gets the ground and its caret.
  await status.hover();
  await expect(status).toHaveCSS("background-color", reach);
  await expect(caret).toHaveCSS("opacity", "1");

  // The chip's ✕ and the + show on the row's hover, and nothing moves.
  const labels = row(page, "Labels");
  const remove = labels.getByRole("button", { name: "Remove bug" });
  const add = labels.getByRole("button", { name: "Add labels" });
  await rest(page);
  await expect(remove).toHaveCSS("opacity", "0");
  await expect(add).toHaveCSS("opacity", "0");
  await expect(add).toHaveText("+");
  const chipOf = remove.locator("xpath=..");
  await expect(chipOf).toHaveCSS("background-color", chip);
  await expect(chipOf).toHaveCSS("box-shadow", "none");
  await labels.locator("xpath=preceding-sibling::*[1]").hover();
  await expect(remove).toHaveCSS("opacity", "0.7");
  await expect(add).toHaveCSS("opacity", "1");
  await page.screenshot({ path: testInfo.outputPath("seen-panel-fields-hover.png") });
  expect(await places(page)).toEqual(before);
  await labels.hover();
  await expect(remove).toHaveCSS("opacity", "0.7");
  expect(await places(page)).toEqual(before);

  // Keyboard focus gives a value its ground and caret; so does an open menu.
  await rest(page);
  // A focus that follows a key reads as keyboard focus.
  await page.keyboard.press("Shift");
  await status.focus();
  await expect(status).toBeFocused();
  await expect(status).toHaveCSS("background-color", reach);
  await expect(caret).toHaveCSS("opacity", "1");
  await status.click();
  await expect(status).toHaveAttribute("aria-expanded", "true");
  await rest(page);
  await expect(status).toHaveCSS("background-color", reach);
  await expect(caret).toHaveCSS("opacity", "1");
  await page.keyboard.press("Escape");
  await expect(status).toHaveAttribute("aria-expanded", "false");

  // A row of buttons has no tray; the picked word sits on the chip ground.
  const estimate = row(page, "Estimate").getByRole("group");
  await expect(estimate).toHaveCSS("background-color", none);
  await expect(estimate).toHaveCSS("box-shadow", "none");
  const picked = estimate.getByRole("button", { name: "M", exact: true });
  const other = estimate.getByRole("button", { name: "XL", exact: true });
  await expect(picked).toHaveAttribute("aria-pressed", "true");
  await expect(picked).toHaveCSS("background-color", chip);
  await expect(picked).toHaveCSS("color", text);
  await expect(other).toHaveCSS("background-color", none);
  await expect(other).toHaveCSS("color", meta);
  // XS to XL are words, in the sans at the small size.
  const small = await sizeOf(page, "--t-small");
  for (const word of [picked, other]) {
    await expect(word).toHaveCSS("font-size", small);
    expect(await word.evaluate((el) => getComputedStyle(el).fontFamily)).not.toMatch(/mono/i);
  }
  await other.hover();
  await expect(other).toHaveCSS("background-color", reach);
  await expect(other).toHaveCSS("color", text);

  // The switch is a chip's height.
  const toggle = row(page, "Ready to ship").getByRole("switch");
  const box = (await toggle.boundingBox())!;
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([28, 16]);

  // A text box has no border at rest and the accent once it is focused.
  await rest(page);
  const note = row(page, "Note").getByRole("textbox");
  await expect(note).toHaveCSS("border-top-color", none);
  await expect(note).toHaveCSS("background-color", none);
  await note.hover();
  await expect(note).toHaveCSS("background-color", reach);
  await note.click();
  await expect(note).toBeFocused();
  await expect(note).toHaveCSS("border-top-color", await painted(page, "color", "--accent"));
  await note.press("Escape");

  await rest(page);
  await page.screenshot({ path: testInfo.outputPath("seen-panel-fields.png") });

  // With nothing picked, the add button is words with no dashed box.
  await card(page, "Nothing picked").click();
  await expect(page.getByTestId("task-title")).toHaveText("Nothing picked");
  await rest(page);
  const empty = row(page, "Labels").getByRole("button", { name: "Add labels" });
  await expect(empty).toHaveText("+ labels");
  await expect(empty).toHaveCSS("border-top-style", "none");
  await expect(empty).toHaveCSS("opacity", "1");
  await page.screenshot({ path: testInfo.outputPath("seen-panel-fields-empty.png") });
});
