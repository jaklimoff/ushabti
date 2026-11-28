import { describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { ViewKind } from "@/lib/types";
import { newProject, propertyOf, renderWithBoard } from "@/test/board";
import { BoardShell } from "./BoardApp";
import { loaded, warmCanvas } from "./warm";

/*
 * A view pill fetches its canvas on hover, so the press that follows finds
 * the chunk already here. That path once handed `dynamic()` a thenable with
 * no `catch`, and the board threw instead of drawing the view.
 */

const CHUNK = { list: "list", timeline: "timeline", roadmap: "roadmap" } as const;

async function pressWarmed(kind: Exclude<ViewKind, "board">, name: string) {
  const data = newProject();
  data.views.push({
    ...data.views[0],
    id: crypto.randomUUID(),
    name,
    kind,
    groupById: kind === "roadmap" ? propertyOf(data, "Status").id : null,
    position: "z0000000",
    isDefault: false,
  });
  const errors: unknown[] = [];
  const caught = (e: ErrorEvent | PromiseRejectionEvent) =>
    errors.push("reason" in e ? e.reason : e.error);
  window.addEventListener("error", caught);
  window.addEventListener("unhandledrejection", caught);
  try {
    await renderWithBoard(<BoardShell initialTask={null} />, data);
    warmCanvas(kind);
    await expect.poll(() => loaded[CHUNK[kind]]).toBeDefined();
    await page.getByTestId("view-pill").filter({ hasText: name }).click();
    await expect.element(page.getByTestId(`${kind}-view`)).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    window.removeEventListener("error", caught);
    window.removeEventListener("unhandledrejection", caught);
  }
}

describe("A view whose canvas was already fetched", () => {
  test("a list opens", async () => {
    await pressWarmed("list", "Rows");
  });

  test("a timeline opens", async () => {
    await pressWarmed("timeline", "Dates");
  });

  test("a roadmap opens", async () => {
    await pressWarmed("roadmap", "Plan");
  });
});
