import { expect, test } from "@playwright/test";
import { addListView, addTask, createProject, fillBox, register, unique } from "./helpers";

/**
 * A member a text names with `@Name` reads as a chip with their face, in the
 * card, the panel title and the description. The stored words stay `@Name`,
 * so the title still saves as one plain line. The rules of each state are in
 * `src/components/board/MentionChips.test.tsx`.
 */

test("a name after @ reads as a chip in the card, the title and the description", async ({
  page,
}, testInfo) => {
  await register(page, "Test Person");
  const projectId = await createProject(page, unique("Chips"));
  // An agent to name, so a chip in its own colour stands beside mine.
  expect(
    (
      await page.request.post(`/api/projects/${projectId}/agents`, {
        data: { name: "Code Worker" },
      })
    ).ok(),
  ).toBe(true);
  await page.reload();
  await addTask(page, "Todo", "Rerun the e2e");

  // Picking a name in the title writes @Name and reads as a chip at once.
  const title = page.getByTestId("task-title");
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" for @tes");
  await page.getByTestId("mention-list").getByText("Test Person").click();
  await expect(title.locator("[data-mention]")).toHaveCount(1);
  const saved = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && /\/api\/tasks\/[^/]+$/.test(r.url()),
  );
  await page.keyboard.press("Enter");
  // The title still saves one plain line, with the name as it is written.
  expect((await saved).request().postDataJSON()).toMatchObject({
    title: "Rerun the e2e for @Test Person",
  });

  const card = page.getByTestId("card").filter({ hasText: "Rerun the e2e" });
  await expect(card.locator("[data-mention]")).toHaveAttribute("data-written", "@Test Person");
  // Me, in the accent.
  await expect(card.locator("[data-mention]")).toHaveAttribute("data-tone", "me");

  await fillBox(
    page.getByTestId("live-editor"),
    "Over to @Code Worker and @Test Person, not `@Code Worker`.",
  );
  await fillBox(
    page.getByTestId("comment-box"),
    "@Code Worker rerun it, then hand it to @Test Person",
  );
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  const comment = page.getByTestId("comment-markdown");
  await expect(comment.locator("[data-mention]")).toHaveCount(2);
  // Out of the boxes, so the description reads rendered.
  await page.getByTestId("panel-accent").click();
  await expect(page.getByTestId("live-editor").locator("[data-mention]")).toHaveCount(2);
  await expect(page.getByTestId("live-editor")).not.toBeFocused();

  // The face stands inside the pill, and the chip keeps the line's height.
  for (const chip of await page.locator("[data-mention]").all()) {
    const [pill, face] = await Promise.all([
      chip.evaluate((el) => el.getBoundingClientRect().toJSON()),
      chip.locator("[data-mention-face]").evaluate((el) => el.getBoundingClientRect().toJSON()),
    ]);
    expect(face.top).toBeGreaterThanOrEqual(pill.top - 1);
    expect(face.bottom).toBeLessThanOrEqual(pill.bottom + 1);
  }
  // A one-line card title with a chip is one line tall. The box's room for
  // the chip is padding, which `mention-clip.spec.ts` reads.
  const line = await card.getByTestId("card-title").evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      height:
        el.getBoundingClientRect().height -
        parseFloat(style.paddingTop) -
        parseFloat(style.paddingBottom),
      line: parseFloat(style.lineHeight),
    };
  });
  expect(Math.abs(line.height - line.line)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("seen-mention-chips.png") });

  // A list row draws the same chip.
  await addListView(page, "Everything");
  const row = page.getByTestId("list-row-title").filter({ hasText: "Rerun the e2e" });
  await expect(row.locator("[data-mention]")).toHaveAttribute("data-written", "@Test Person");
  await page.screenshot({ path: testInfo.outputPath("seen-mention-chips-list.png") });
});
