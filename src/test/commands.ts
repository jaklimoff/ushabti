import type { BrowserCommand } from "vitest/node";

/*
 * Commands run beside the browser, in Node, where Playwright's own mouse is.
 * dnd-kit and the panel's grip listen to pointer events and need real
 * movement, which `userEvent.dragAndDrop` does not give them: it presses,
 * jumps once and lets go. So the walk is the e2e helper `dragOnto`'s, in the
 * page's own coordinates.
 */

type Point = { x: number; y: number };

/**
 * Lets go of the mouse, and comes back only once a press can land again.
 * dnd-kit swallows the click that follows a drop: its pointer sensor puts a
 * `click` listener on the document that stops every click, and takes it off
 * on a timer of 50 ms. Every test of a file shares that document, so a test
 * that ended on a drop left the trap to the next one, whose first press was
 * lost with nothing on the page to say so (USH-608). A timer set after
 * dnd-kit's, and longer, fires after it however late both are.
 */
async function release(context: Parameters<BrowserCommand<[]>>[0]) {
  const { page, frame } = context as unknown as {
    page: import("playwright").Page;
    frame: () => Promise<import("playwright").Frame>;
  };
  await page.mouse.up();
  await (await frame()).evaluate(() => new Promise((done) => setTimeout(done, 60)));
}

/** Presses at `from`, walks to `to` in small steps and lets go there. */
const drag: BrowserCommand<[from: Point, to: Point]> = async (context, from, to) => {
  await hold(context, from, to);
  await release(context);
};

/**
 * Presses at `from` and walks to `to`, as `drag` does, and keeps the button
 * down, so a test can read what a held drag shows and press a key in it.
 * `letGo` ends it.
 */
const hold: BrowserCommand<[from: Point, to: Point]> = async (context, from, to) => {
  if (context.provider.name !== "playwright") throw new Error("drag needs Playwright.");
  const { page, frame } = context as unknown as {
    page: import("playwright").Page;
    frame: () => Promise<import("playwright").Frame>;
  };
  /* A box measured inside the test is measured in the iframe the test is
     drawn in, and the mouse moves in the page around it. */
  const at = await (await (await frame()).frameElement()).boundingBox();
  const x = (p: Point) => p.x + (at?.x ?? 0);
  const y = (p: Point) => p.y + (at?.y ?? 0);

  await page.mouse.move(x(from), y(from));
  await page.mouse.down();
  await page.mouse.move(x(from) + 6, y(from) + 6, { steps: 4 });
  const steps = 20;
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(
      x(from) + ((to.x - from.x) * i) / steps,
      y(from) + ((to.y - from.y) * i) / steps,
    );
    if (i % 5 === 0) await page.waitForTimeout(24);
  }
  await page.waitForTimeout(140);
};

/** Lets go of the button `hold` kept down, where the mouse is. */
const letGo: BrowserCommand<[]> = async (context) => release(context);

/** Moves the mouse to `to` with no button down, in small steps: a hover. */
const glide: BrowserCommand<[from: Point, to: Point]> = async (context, from, to) => {
  if (context.provider.name !== "playwright") throw new Error("glide needs Playwright.");
  const { page, frame } = context as unknown as {
    page: import("playwright").Page;
    frame: () => Promise<import("playwright").Frame>;
  };
  const at = await (await (await frame()).frameElement()).boundingBox();
  const x = (p: Point) => p.x + (at?.x ?? 0);
  const y = (p: Point) => p.y + (at?.y ?? 0);
  await page.mouse.move(x(from), y(from));
  await page.mouse.move(x(to), y(to), { steps: 10 });
  await page.waitForTimeout(60);
};

/** Turns the page's reduced motion on or off, as the person's system would. */
const reduceMotion: BrowserCommand<[on: boolean]> = async (context, on) => {
  if (context.provider.name !== "playwright") throw new Error("reduceMotion needs Playwright.");
  const { page } = context as unknown as { page: import("playwright").Page };
  await page.emulateMedia({ reducedMotion: on ? "reduce" : "no-preference" });
};

export const commands = { drag, hold, letGo, glide, reduceMotion };

declare module "vitest/browser" {
  interface BrowserCommands {
    drag: (from: Point, to: Point) => Promise<void>;
    hold: (from: Point, to: Point) => Promise<void>;
    letGo: () => Promise<void>;
    glide: (from: Point, to: Point) => Promise<void>;
    reduceMotion: (on: boolean) => Promise<void>;
  }
}
