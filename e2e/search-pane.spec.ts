import { expect, test } from "@playwright/test";
import { createProject, register, unique } from "./helpers";

type Property = { id: string; name: string; options: { id: string; name: string }[] };

/*
 * The pane beside the palette's hits, on a real server: the task under the
 * cursor, drawn from the board the browser already holds. What it draws for
 * each type is `src/components/board/SearchPane.test.tsx`.
 */
test("the palette shows the task under the cursor beside the hits", async ({ page }, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Pane"));
  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const property = (name: string) => board.properties.find((p: Property) => p.name === name);
  const option = (name: string, value: string) =>
    property(name).options.find((o: { name: string }) => o.name === value).id;

  const make = async (title: string, values: Record<string, unknown>) => {
    const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, description: "", values },
    });
    expect(made.ok()).toBeTruthy();
    return (await made.json()).task as { id: string };
  };
  await make("Drag and drop that feels right", {
    [property("Status").id]: option("Status", "In Progress"),
    [property("Priority").id]: option("Priority", "Urgent"),
    [property("Labels").id]: [option("Labels", "ux"), option("Labels", "feature")],
  });
  await make("Reorder a column with a drag", {});
  await page.reload();

  const pane = page.getByTestId("search-pane");
  const dialog = page.getByRole("dialog", { name: "Find a task" });

  // Under 900 px the list stands alone.
  await page.setViewportSize({ width: 800, height: 820 });
  await page.getByTestId("task-count").click();
  await page.keyboard.press("/");
  await page.getByTestId("search-box").fill("drag");
  await expect(page.getByTestId("search-hit")).toHaveCount(2);
  await expect(pane).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("seen-pane-narrow.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Wide, the pane stands beside the hits. The palette keeps the words.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId("search-button").click();
  await expect(page.getByTestId("search-hit")).toHaveCount(2);
  await expect(pane).toContainText("Drag and drop that feels right");

  // Moving to the next hit moves the pane, and asks the server nothing.
  const asked: string[] = [];
  const listen = (request: { url(): string }) => {
    if (!request.url().includes("/presence")) asked.push(request.url());
  };
  page.on("request", listen);
  await page.keyboard.press("ArrowDown");
  await expect(pane).toContainText("Reorder a column with a drag");
  await expect(page.getByTestId("search-pane-values")).toHaveCount(0);
  await page.getByTestId("search-hit").first().hover();
  await expect(pane).toContainText("Drag and drop that feels right");
  expect(asked).toEqual([]);
  page.off("request", listen);

  // A press on the pane opens the task.
  await pane.click();
  await expect(page.getByTestId("task-title")).toHaveText("Drag and drop that feels right");
  await page.getByRole("button", { name: "Close task" }).click();

  // Ends on the pane with its values, for the screenshot.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByTestId("search-box")).toHaveValue("drag");
  await expect(pane).toContainText("Drag and drop that feels right");
  await expect(page.getByTestId("search-pane-label")).toHaveText(["Status", "Priority", "Labels"]);
  await expect(pane).toContainText("In Progress");
  await expect(pane).toContainText("Urgent");
  await expect(pane).toContainText("ux");
  await expect(pane.getByTestId("search-pane-made")).toContainText("Made");
  await expect(page.getByTestId("search-pane-accent")).toBeVisible();

  // The list keeps 400 px and the pane takes the rest of 940.
  await expect.poll(async () => Math.round((await dialog.boundingBox())!.width)).toBe(940);
  const hitsBox = (await page.getByRole("listbox").boundingBox())!;
  const paneBox = (await pane.boundingBox())!;
  expect(paneBox.x).toBeGreaterThan(hitsBox.x + hitsBox.width - 1);
  await page.screenshot({ path: testInfo.outputPath("seen-pane.png") });
});
