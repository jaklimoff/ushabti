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
  const dialog = page.getByRole("dialog", { name: "Search or jump to" });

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
    // The stream may ask for the board at any moment; that is no key's request.
    const url = request.url();
    if (!url.includes("/presence") && !/\/board(\?|$)/.test(url)) asked.push(url);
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

/* Strings that survive minifying, one from each library the lazy Markdown loads. */
const MARKED = "input parameter is undefined or null";
const DOMPURIFY = "uponSanitizeElement";

/*
 * The description, the run and the parent, on a real server. The board's first
 * load carries neither marked nor DOMPurify: the pane's description comes
 * through the lazy Markdown, so they arrive only once it draws.
 */
test("the pane shows the description, the run and the parent, and the first load stays light", async ({
  page,
  request,
}, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Pane words"));
  const made = async (data: Record<string, unknown>) => {
    const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { description: "", values: {}, ...data },
    });
    expect(res.ok()).toBeTruthy();
    return (await res.json()).task as { id: string; key: string };
  };
  const epic = await made({ title: "Sign in without a password" });
  const part = await made({
    title: "Passkey login",
    parentId: epic.id,
    description: [
      "Sign in with a **passkey** on every device.",
      "",
      `It finishes ${epic.key}, and the \`passkey\` table stays as it is.`,
      "",
      "- [The passkey guide](https://example.com/guide)",
      ...Array.from({ length: 30 }, (_, i) => `- Step ${i + 1} of the long list`),
    ].join("\n"),
  });

  const agent = await page.request.post(`/api/projects/${projectId}/agents`, {
    data: { name: "Builder" },
  });
  const { agent: agentRow } = (await agent.json()) as { agent: { id: string } };
  const minted = await page.request.post(
    `/api/projects/${projectId}/agents/${agentRow.id}/tokens`,
    { data: {} },
  );
  const { secret } = (await minted.json()) as { secret: string };
  const started = await request.post(`/api/tasks/${part.id}/run`, {
    headers: { Authorization: `Bearer ${secret}` },
    data: { goal: "Build the passkey login" },
  });
  expect(started.ok()).toBeTruthy();

  // The first load, read script by script.
  const scripts: Promise<string>[] = [];
  const onScript = (res: import("@playwright/test").Response) => {
    if (res.request().resourceType() === "script") scripts.push(res.text().catch(() => ""));
  };
  page.on("response", onScript);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/p/${projectId}`);
  await expect(page.getByText("Passkey login").first()).toBeVisible();
  await page.waitForLoadState("load");
  const first = await Promise.all(scripts);
  expect(first.length).toBeGreaterThan(0);
  expect(first.filter((b) => b.includes(MARKED))).toHaveLength(0);
  expect(first.filter((b) => b.includes(DOMPURIFY))).toHaveLength(0);

  await page.getByTestId("search-button").click();
  await page.getByTestId("search-box").fill("passkey");
  const pane = page.getByTestId("search-pane");
  await expect(pane).toHaveAttribute("data-task", part.key);

  // The parent and the run, under the title.
  await expect(page.getByTestId("search-pane-parent")).toContainText(epic.key);
  await expect(page.getByTestId("search-pane-parent")).toContainText("Sign in without a password");
  await expect(page.getByTestId("search-pane-run")).toContainText("Builder");
  await expect(page.getByTestId("search-pane-run")).toContainText("Build the passkey login");

  // The description, as the page draws it, marked, cut and faded.
  const md = page.getByTestId("search-pane-markdown");
  await expect(md).toHaveAttribute("data-rendered", "true");
  await expect(md.locator("strong mark")).toHaveText("passkey");
  await expect(md.locator("a mark")).toHaveText("passkey");
  await expect(md.locator("code mark")).toHaveCount(0);
  await expect(md.locator("a[data-task-key] [data-key-code]")).toHaveText(epic.key);
  await expect(page.getByTestId("search-pane-description")).toHaveAttribute("data-cut", "true");
  await expect(page.getByTestId("search-box")).toBeFocused();

  // The library came once the pane asked for it: the reading above is not blind.
  await expect
    .poll(async () => (await Promise.all(scripts)).some((b) => b.includes(DOMPURIFY)))
    .toBe(true);
  page.off("response", onScript);

  // The epic has no parent and no run, and its empty description draws nothing.
  await page.getByTestId("search-box").fill("without a password");
  await expect(pane).toHaveAttribute("data-task", epic.key);
  await expect(page.getByTestId("search-pane-parent")).toHaveCount(0);
  await expect(page.getByTestId("search-pane-run")).toHaveCount(0);
  await expect(page.getByTestId("search-pane-description")).toHaveCount(0);

  // Ends on the part, for the screenshot.
  await page.getByTestId("search-box").fill("passkey");
  await expect(page.getByTestId("search-pane-markdown")).toHaveAttribute("data-rendered", "true");
  await page.screenshot({ path: testInfo.outputPath("seen-pane-description.png") });

  // A press on the link opens the task and goes nowhere else.
  // The link takes no pointer, so the press goes where the pointer is.
  const at = (await md.locator("a[href^='https']").boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.getByTestId("task-title")).toHaveText("Passkey login");
  expect(page.url()).toContain(`/p/${projectId}`);
});
