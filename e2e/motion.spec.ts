import { expect, test, type Page } from "@playwright/test";
import { card, createProject, register, unique } from "./helpers";

/*
 * A card an agent adds while somebody watches rises into its place with a
 * small spring, and a menu grows out of the button that opened it. Under
 * reduced motion neither moves. A card only carries its rise for a moment, so
 * the board is watched from inside the page and every card that lands is
 * measured the instant it is drawn.
 */

type Seen = {
  className: string;
  name: string;
  duration: string;
  easing: string;
  from: string;
};

async function project(page: Page) {
  await register(page, "Motion Person");
  const projectId = await createProject(page, unique("Motion"));
  const board = (await (await page.request.get(`/api/projects/${projectId}/board`)).json()) as {
    properties: { id: string; name: string; options: { id: string; name: string }[] }[];
  };
  const status = board.properties.find((p) => p.name === "Status")!;
  const todo = status.options.find((o) => o.name === "Todo")!.id;
  const task = async (title: string) => {
    const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, values: { [status.id]: todo } },
    });
    expect(res.status()).toBe(201);
  };
  return { task };
}

type Insertion = Seen & { at: number; element: number; text: string };

/**
 * Records how each card that lands on the board is animated, as it lands.
 * Every insertion is kept, with its time and which element it was, so a card
 * mounted a second time shows up rather than replacing the first.
 */
async function watchCards(page: Page) {
  await page.evaluate(() => {
    const seen: Insertion[] = [];
    const ids = new WeakMap<Element, number>();
    let elements = 0;
    const start = performance.now();
    (window as unknown as { seenCards: typeof seen }).seenCards = seen;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          const cards = node.matches("[data-testid=card]")
            ? [node]
            : [...node.querySelectorAll<HTMLElement>("[data-testid=card]")];
          for (const el of cards) {
            if (!ids.has(el)) ids.set(el, ++elements);
            const style = getComputedStyle(el);
            const frames = el.getAnimations()[0] as CSSAnimation | undefined;
            const first = frames?.effect && (frames.effect as KeyframeEffect).getKeyframes()[0];
            seen.push({
              at: Math.round(performance.now() - start),
              element: ids.get(el)!,
              text: el.textContent ?? "",
              className: el.className,
              name: style.animationName,
              duration: style.animationDuration,
              easing: style.animationTimingFunction,
              from: first ? String(first.transform) : "",
            });
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}

/**
 * The first time the card landed, which is the one that rises, and a line for
 * every time it landed, to print when an assertion fails.
 */
async function seenCard(page: Page, title: string): Promise<{ first: Seen; log: string }> {
  await expect(card(page, title)).toBeVisible();
  const all = await page.evaluate((t) => {
    const seen = (window as unknown as { seenCards: Insertion[] }).seenCards;
    return seen.filter((s) => s.text.includes(t));
  }, title);
  const log = [
    `${all.length} insertion(s) of "${title}":`,
    ...all.map(
      (s) =>
        `  +${s.at}ms element #${s.element}: ${s.name} ${s.duration} ${s.easing} from "${s.from}" class="${s.className}"`,
    ),
  ].join("\n");
  expect(all.length, log).toBeGreaterThan(0);
  return { first: all[0], log };
}

async function openViewMenu(page: Page) {
  const pill = page.getByTestId("view-pill").first();
  await pill.hover();
  await page.getByRole("button", { name: /^More for / }).click();
  const menu = page.getByRole("menu", { name: /^More for / });
  await expect(menu).toBeVisible();
  return menu;
}

test.describe("Motion", () => {
  test("a new card rises with a spring, and a menu opens from its anchor", async ({
    page,
  }, testInfo) => {
    const { task } = await project(page);
    await task("Already here");
    await page.reload();
    await expect(card(page, "Already here")).toBeVisible();

    /* What the first paint drew is already in place. */
    await expect(card(page, "Already here")).toHaveCSS("animation-name", "none");

    await watchCards(page);
    await task("Arrives while watched");
    const { first: arrived, log } = await seenCard(page, "Arrives while watched");
    expect(arrived.name, log).toBe("ushabti-card-in");
    expect(arrived.duration, log).toBe("0.32s");
    expect(arrived.easing, log).toBe("cubic-bezier(0.34, 1.3, 0.64, 1)");
    expect(arrived.from, log).toBe("translateY(8px)");
    await page.screenshot({ path: testInfo.outputPath("seen-card-arrives.png") });

    const menu = await openViewMenu(page);
    await expect(menu).toHaveCSS("animation-name", "ushabti-menu-in");
    await expect(menu).toHaveCSS("animation-duration", "0.14s");
    await expect(menu).toHaveCSS("animation-timing-function", "cubic-bezier(0, 0, 0.2, 1)");
    /* Top left: the menu hangs below and to the right of its button. */
    await expect(menu).toHaveCSS("transform-origin", "0px 0px");
    const frames = await menu.evaluate(
      (el) => (el.getAnimations()[0]?.effect as KeyframeEffect | undefined)?.getKeyframes()[0],
    );
    expect(frames).toMatchObject({ opacity: "0", transform: "scale(0.97)" });
    await page.screenshot({ path: testInfo.outputPath("seen-menu-open.png") });

    /* A close has no animation: the menu leaves the page at once. */
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0, { timeout: 50 });
  });

  test("the task panel slides in and the live dot pulses", async ({ page }, testInfo) => {
    const { task } = await project(page);
    await task("Opens with a slide");
    await page.reload();

    /* A module that named these bare would report a hashed name with no
       keyframes behind it, and nothing would move. */
    const dot = page.getByTestId("live-dot");
    await expect(dot).toHaveCSS("animation-name", "ushabti-pulse");
    await expect(dot).toHaveCSS("animation-duration", "2.2s");
    await expect(dot).toHaveCSS("animation-iteration-count", "infinite");
    expect(await dot.evaluate((el) => el.getAnimations().length)).toBe(1);

    await card(page, "Opens with a slide").click();
    const panel = page.getByTestId("task-panel");
    await expect(panel).toHaveCSS("animation-name", "ushabti-panel-in");
    await expect(panel).toHaveCSS("animation-duration", "0.18s");
    await expect(panel).toHaveCSS("animation-timing-function", "cubic-bezier(0.2, 0, 0, 1)");
    await page.screenshot({ path: testInfo.outputPath("seen-panel-open.png") });
  });

  test("under reduced motion the panel and the pulse stand still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { task } = await project(page);
    await task("Opens quietly");
    await page.reload();

    const dot = page.getByTestId("live-dot");
    await expect(dot).toHaveCSS("animation-name", "ushabti-pulse");
    const pulse = await dot.evaluate((el) => getComputedStyle(el).animationDuration);
    expect(parseFloat(pulse)).toBeLessThan(0.001);

    await card(page, "Opens quietly").click();
    const panel = page.getByTestId("task-panel");
    await expect(panel).toHaveCSS("animation-name", "ushabti-panel-in");
    const slide = await panel.evaluate((el) => getComputedStyle(el).animationDuration);
    expect(parseFloat(slide)).toBeLessThan(0.001);
    await expect(panel).toHaveCSS("opacity", "1");
  });

  test("under reduced motion neither a card nor a menu moves", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { task } = await project(page);
    await page.reload();
    await watchCards(page);
    await task("Arrives quietly");
    const { first: arrived, log } = await seenCard(page, "Arrives quietly");
    expect(arrived.name, log).toBe("ushabti-card-in");
    /* The page's one reduced-motion rule ends every animation before a frame. */
    expect(parseFloat(arrived.duration), log).toBeLessThan(0.001);

    const menu = await openViewMenu(page);
    const duration = await menu.evaluate((el) => getComputedStyle(el).animationDuration);
    expect(parseFloat(duration)).toBeLessThan(0.001);
    await expect(menu).toHaveCSS("opacity", "1");
    await expect(menu).toHaveCSS("transform", "none");
  });
});
