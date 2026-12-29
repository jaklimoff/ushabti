import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { planImport, previewOf } from "@/lib/import/plan";
import { readTrello } from "@/lib/import/trello";
import type { BoardData, ImportPreviewDTO } from "@/lib/types";
import { useBoard } from "@/components/board/store";
import { ME, newProject, renderWithBoard } from "@/test/board";
import ui from "@/components/ui/ui.module.css";
import trello from "@/test/fixtures/trello-small.json";
import { ImportPanel } from "./ImportPanel";
import { SettingsShell } from "./SettingsShell";

/*
 * The import page on a phone. This was a test of `e2e/import.spec.ts`, and
 * its name is the name it had there. The preview is the planner's own answer
 * for the same file the spec picks; what an import writes is
 * `import-route.test.ts`, and one file through the page stayed end to end.
 */

afterEach(async () => {
  await page.viewport(1440, 900);
});

/** The planner's own preview of the fixture, for a project of this shape. */
function previewFor(data: ReturnType<typeof newProject>) {
  const read = readTrello(JSON.stringify(trello));
  if (!read.ok) throw new Error(read.said);
  return previewOf(
    planImport(read.board, {
      properties: data.properties.map((p) => ({
        id: p.id,
        name: p.name,
        type: p.type,
        options: p.options.map((o) => ({ id: o.id, name: o.name })),
      })),
      members: data.members.map((m) => ({ id: m.id, name: m.name })),
      groupPropertyId: data.views[0].groupById,
      already: new Set(),
    }),
  );
}

async function pickFile(data: ReturnType<typeof newProject>, preview: ImportPreviewDTO) {
  await renderWithBoard(
    <SettingsShell initial={data} user={ME} version="test">
      <ImportPanel />
    </SettingsShell>,
    data,
    ({ method, path }) => {
      if (method === "POST" && path.endsWith("/import/preview")) return { body: { preview } };
    },
  );

  const box = page.getByLabelText("The export to bring in");
  await expect.element(box).toBeEnabled();
  await userEvent.upload(
    box,
    new File([JSON.stringify(trello)], "trello.json", { type: "application/json" }),
  );
}

test("the import page reads on a phone", async () => {
  await page.viewport(390, 780);
  const data = newProject();
  await pickFile(data, previewFor(data));
  await expect.element(page.getByText("Launch board")).toBeVisible();
  await expect.element(page.getByText("4 coming")).toBeVisible();

  const doc = document.documentElement;
  expect(Math.max(doc.scrollWidth - doc.clientWidth, 0)).toBe(0);
});

/* What the plan counts is `plan.test.ts`; this is that the page says it. */
test("the preview counts the cards that come with no column", async () => {
  const data = newProject();
  const preview = previewFor(data);
  expect(preview.columnless).toBe(0);
  await pickFile(data, { ...preview, columnless: 2 });
  await expect.element(page.getByText("4 coming")).toBeVisible();
  await expect.element(page.getByText(`2 with no ${preview.group.name}`)).toBeVisible();
});

/* The screen half of "an admin downloads the project". What the file holds
   and who the route lets in is `export-route.test.ts`. */
test("an admin is offered the download before the import, and a member sees no row", async () => {
  const data = newProject();
  data.project = { ...data.project, role: "admin" };
  const admin = await renderWithBoard(<ImportPanel />, data);
  const download = page.getByRole("link", { name: "Download" });
  await expect.element(download).toHaveAttribute("href", `/api/projects/${data.project.id}/export`);
  await expect.element(download).toHaveAttribute("download");
  expect(
    page
      .getByRole("heading", { level: 2 })
      .elements()
      .map((h) => h.textContent),
  ).toEqual(["Export", "Import a board"]);
  await admin.screen.unmount();

  const member = newProject();
  member.project = { ...member.project, role: "member" };
  await renderWithBoard(<ImportPanel />, member);
  await expect
    .element(page.getByRole("heading", { name: "Import and export", level: 1 }))
    .toBeVisible();
  expect(page.getByText("Export", { exact: true }).elements()).toHaveLength(0);
  expect(download.elements()).toHaveLength(0);
});

/* The import writes past the store, so the store has to count it: a board
   read that crossed it answers with the board from before it, and drawing that
   would put the old board back on the screen. */
function ProjectName() {
  const { data } = useBoard();
  return <span data-testid="project-name">{data.project.name}</span>;
}

test("a board read that crosses the import is not drawn", async () => {
  const data = newProject();
  const preview = previewFor(data);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let board: BoardData = data;
  const { sent, ring } = await renderWithBoard(
    <>
      <ProjectName />
      <ImportPanel />
    </>,
    data,
    ({ method, path }) => {
      if (method === "POST" && path.endsWith("/import/preview")) return { body: { preview } };
      if (method === "POST" && path.endsWith("/import"))
        return { body: { made: { importId: "i", tasks: 4, options: 1, already: 0 } } };
      if (method === "GET" && path.endsWith("/board")) return { body: board };
    },
    {
      hold: ({ method, path }) =>
        method === "POST" && path.endsWith("/import") ? held : undefined,
    },
  );
  const box = page.getByLabelText("The export to bring in");
  await expect.element(box).toBeEnabled();
  await userEvent.upload(
    box,
    new File([JSON.stringify(trello)], "trello.json", { type: "application/json" }),
  );
  await page.getByRole("button", { name: "Import 4 tasks" }).click();
  await expect.poll(() => sent("POST", /\/import$/).length).toBe(1);

  // A read goes out and is answered while the import is still out.
  board = { ...data, project: { ...data.project, name: "From before the import" } };
  const before = sent("GET", /\/board$/).length;
  ring();
  await expect.poll(() => sent("GET", /\/board$/).length).toBeGreaterThan(before);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await expect.element(page.getByTestId("project-name")).toHaveTextContent(data.project.name);

  // Once the import is answered the board is read again, and that read lands.
  board = { ...data, project: { ...data.project, name: "After the import" } };
  release();
  await expect.element(page.getByText("4 tasks and 1 option are on the board.")).toBeVisible();
  await expect.element(page.getByTestId("project-name")).toHaveTextContent("After the import");
});

/* A box that kept the file would hear nothing when the same file is picked
   again, so the page empties it once it holds the file. */
test("the same file picked again is read again", async () => {
  const data = newProject();
  const preview = previewFor(data);
  const { sent } = await renderWithBoard(<ImportPanel />, data, ({ method, path }) => {
    if (method === "POST" && path.endsWith("/import/preview")) return { body: { preview } };
  });
  const box = page.getByLabelText("The export to bring in");
  const again = new File([JSON.stringify(trello)], "trello.json", { type: "application/json" });
  await expect.element(box).toBeEnabled();
  await userEvent.upload(box, again);
  await expect.element(page.getByText("4 coming")).toBeVisible();
  expect((box.element() as HTMLInputElement).value).toBe("");

  await page.getByRole("button", { name: "Choose another file" }).click();
  await expect.element(page.getByText("4 coming")).not.toBeInTheDocument();
  await userEvent.upload(box, again);
  await expect.element(page.getByText("4 coming")).toBeVisible();
  expect(sent("POST", /\/import\/preview$/)).toHaveLength(2);
  expect((box.element() as HTMLInputElement).value).toBe("");
});

test("the link in the note of the file box is underlined", async () => {
  await renderWithBoard(<ImportPanel />, newProject());
  const link = page.getByRole("link", { name: "the export query" });
  await expect.element(link).toBeVisible();
  expect(getComputedStyle(link.element()).textDecorationLine).toBe("underline");
});

test("a finished import offers Open the board as its main button", async () => {
  const data = newProject();
  const preview = previewFor(data);
  await renderWithBoard(<ImportPanel />, data, ({ method, path }) => {
    if (method === "POST" && path.endsWith("/import/preview")) return { body: { preview } };
    if (method === "POST" && path.endsWith("/import"))
      return { body: { made: { importId: "i", tasks: 4, options: 1, already: 0 } } };
    if (method === "GET" && path.endsWith("/board")) return { body: data };
  });
  const box = page.getByLabelText("The export to bring in");
  await expect.element(box).toBeEnabled();
  await userEvent.upload(
    box,
    new File([JSON.stringify(trello)], "trello.json", { type: "application/json" }),
  );
  await page.getByRole("button", { name: "Import 4 tasks" }).click();
  const open = page.getByRole("link", { name: "Open the board" });
  await expect.element(open).toHaveAttribute("href", `/p/${data.project.id}`);
  await expect.element(open).toHaveClass(ui.btn, ui.primary);
  await expect
    .element(page.getByRole("button", { name: "Bring another board in" }))
    .toHaveClass(ui.btn, ui.ghost);
});
