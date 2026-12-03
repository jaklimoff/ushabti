import { beforeEach, describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import { ME, newProject, renderWithBoard } from "@/test/board";
import { pushed, replaced } from "@/test/next-navigation";
import { UserMenu } from "./UserMenu";

/*
 * Sign out used to have no catch: a refused one did nothing on the screen
 * and left a rejection nobody handled.
 */

beforeEach(() => {
  pushed.length = 0;
  replaced.length = 0;
});

const LOGOUT = "/api/auth/logout";

describe("the user menu", () => {
  test("a refused sign-out says so and stays on the page", async () => {
    const { sent } = await renderWithBoard(<UserMenu user={ME} />, newProject(), (asked) =>
      asked.path === LOGOUT ? { status: 500, body: { error: "Nope." } } : undefined,
    );
    await page.getByTestId("user-name").click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect.poll(() => sent("POST", /\/logout$/).length).toBe(1);
    await expect
      .poll(() => page.getByTestId("toast").query()?.textContent)
      .toBe("Could not sign out. You are still signed in.");
    expect(replaced).toEqual([]);
    // It can be asked again.
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect.poll(() => sent("POST", /\/logout$/).length).toBe(2);
  });

  test("a sign-out that worked goes to sign in", async () => {
    await renderWithBoard(<UserMenu user={ME} />, newProject());
    await page.getByTestId("user-name").click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect.poll(() => replaced).toEqual(["/login"]);
  });
});
