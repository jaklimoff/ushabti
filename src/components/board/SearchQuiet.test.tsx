import { describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import { BoardShell } from "./BoardApp";

/*
 * A closed palette keeps its words, so it opens again on them, and searches
 * nothing while it is shut: a board read on a big project would otherwise
 * search every task again for a list nobody can see.
 */

const counted = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/lib/search", async (original) => {
  const real = await original<typeof import("@/lib/search")>();
  return {
    ...real,
    searchCounted: (...args: Parameters<typeof real.searchCounted>) => {
      counted.calls++;
      return real.searchCounted(...args);
    },
  };
});

const byTestId = (id: string) => page.getByTestId(id);
const settle = () => new Promise((done) => setTimeout(done, 300));

describe("A closed search", () => {
  test("a board read with the words kept runs no search", async () => {
    const data = newProject();
    const renamed = withTask(data, "Log in with a passkey", { Status: "Todo" });
    withTask(data, "Write the login guide", { Status: "Todo" });
    const { ring } = await renderWithBoard(<BoardShell initialTask={null} />, data);

    await byTestId("search-button").click();
    await byTestId("search-box").fill("passkey");
    await expect
      .element(byTestId("search-hit").filter({ hasText: "Log in with a passkey" }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(byTestId("search-box")).not.toBeInTheDocument();
    await settle();

    counted.calls = 0;
    renamed.title = "Sign in with a passkey";
    ring();
    await expect.element(page.getByText("Sign in with a passkey").first()).toBeVisible();
    await settle();
    expect(counted.calls).toBe(0);

    // Opened again, the same words answer for what the task says now.
    await byTestId("search-button").click();
    await expect.element(byTestId("search-box")).toHaveValue("passkey");
    await expect
      .element(byTestId("search-hit").filter({ hasText: "Sign in with a passkey" }))
      .toBeVisible();
    expect(counted.calls).toBeGreaterThan(0);
  });
});
