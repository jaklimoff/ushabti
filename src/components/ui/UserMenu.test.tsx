import { beforeEach, describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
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

  test("is a menu the keys walk, and Escape gives the focus back", async () => {
    await renderWithBoard(<UserMenu user={ME} />, newProject());
    const trigger = page.getByRole("button", { name: ME.name });
    await trigger.click();
    await expect.element(page.getByRole("menu", { name: "Account" })).toBeVisible();
    const account = page.getByRole("menuitem", { name: "Account" });
    const signOut = page.getByRole("menuitem", { name: "Sign out" });
    await expect.element(account).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(signOut).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(signOut).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await expect.element(account).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect.element(signOut).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(account).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(trigger).toHaveFocus();
  });

  test("holds only items, separators and groups, and the group names the address", async () => {
    await renderWithBoard(<UserMenu user={ME} />, newProject());
    await page.getByRole("button", { name: ME.name }).click();
    const menu = page.getByRole("menu", { name: "Account" });
    await expect.element(menu).toBeVisible();
    const roles = [...menu.element().children].map((child) => child.getAttribute("role"));
    expect(roles).toEqual(["group", "separator", "menuitem"]);
    const group = page.getByRole("group", { name: ME.email });
    await expect.element(group.getByRole("menuitem", { name: "Account" })).toBeVisible();
    // The address is said once, as the group's name, and not again as loose text.
    await expect.element(group.getByText(ME.email)).toHaveAttribute("aria-hidden", "true");
  });
});
