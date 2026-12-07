import { expect, type Page } from "@playwright/test";
import { hydrated } from "./helpers";

/**
 * Opens a tab of the task panel. The server draws the panel for a `?task=`
 * address, so its tabs are on the page before React owns them, and a click
 * there is lost (USH-612). So it waits for the tab to be React's, and then
 * for the tab to say it is picked.
 */
export async function openTab(page: Page, name: RegExp) {
  const tab = page.getByRole("tab", { name });
  await hydrated(tab);
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}
