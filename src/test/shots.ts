import { expect, inject } from "vitest";
import { page, type Locator } from "vitest/browser";

declare module "vitest" {
  export interface ProvidedContext {
    shots: string;
  }
}

/* Set by `.setmaat/shots.sh`: where the screens for the loop's reviewer go.
   Empty takes none. */
const shots = inject("shots");
let taken = "";

function nameOf(): string {
  const { currentTestName, testPath } = expect.getState();
  const file = (testPath ?? "").replace(/^.*\//, "").replace(/\.test\.tsx$/, "");
  const test = (currentTestName ?? "").replace(/^.* > /, "");
  return `${file}-${test}`.replace(/[^A-Za-z0-9]+/g, "-").slice(0, 90);
}

/** The screen as it is now stands for this test, when the end of the test is
    not what the reviewer should see: a phone width put back, a menu closed.
    Given an element, the screen is that element, scrolled into view.
    `shots.sh` shows such a screen before any other of its file. */
export async function seen(element?: Element | Locator): Promise<void> {
  if (!shots) return;
  taken = nameOf();
  /* A screen that cannot be taken costs the reviewer one picture, never the test. */
  await page.screenshot({ path: `${shots}/seen-${taken}.png`, element }).catch(() => undefined);
}

/** The screen at the end of a test, unless the test took its own. */
export async function endShot(): Promise<void> {
  if (!shots) return;
  const name = nameOf();
  if (taken !== name)
    await page.screenshot({ path: `${shots}/${name}.png` }).catch(() => undefined);
  taken = "";
}
