import { afterEach, describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { AttachmentDTO } from "@/lib/types";
import { ME, detailOf, newProject, renderWithBoard, withTask } from "@/test/board";
import { serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";
import { FilesStrip } from "./FilesStrip";

/*
 * The files of an archived task say once when they go. Each test here was a
 * test of `e2e/file-retention-apply.spec.ts`: the first is the whole of it,
 * the panel included. The words
 * and the day are `removed-file.test.ts`; the sweep is
 * `file-retention-apply.test.ts`.
 */

const DAY = 24 * 60 * 60 * 1000;

function video(n: number, size: number): AttachmentDTO & { removed: null } {
  const id = `00000000-0000-4000-8000-00000000f${String(n).padStart(3, "0")}`;
  return {
    id,
    taskId: "00000000-0000-4000-8000-000000000001",
    uploaderId: ME.id,
    name: `recording-${n}.mp4`,
    mime: "video/mp4",
    size,
    width: null,
    height: null,
    createdAt: new Date(Date.now() - 30 * DAY).toISOString(),
    removedAt: null,
    url: `/api/attachments/${id}`,
    removed: null,
  };
}

const address = window.location.href;
afterEach(() => {
  window.history.replaceState(null, "", address);
});

describe("Files on an archived task", () => {
  /* The whole of the e2e test: the panel opens the archived task, and hands
     the strip the day it was archived. */
  test("an archived task opened in the panel says once when its videos go", async () => {
    const data = newProject();
    const old = withTask(data, "Has recordings", { Status: "Done" });
    data.tasks = data.tasks.filter((t) => t !== old);
    old.archivedAt = new Date(Date.now() - 5 * DAY).toISOString();
    data.archived.push({
      id: old.id,
      number: old.number,
      key: old.key,
      title: old.title,
      position: old.position,
      archivedAt: old.archivedAt,
      shippedIn: null,
    });
    const files = [video(1, 1024), video(2, 2048)].map(({ removed: _, ...f }) => ({
      ...f,
      taskId: old.id,
    }));
    const server = serving(data, ME, [old]);
    await renderWithBoard(<BoardShell initialTask={old.key} />, data, (sent) =>
      sent.method === "GET" && sent.path === `/api/tasks/${old.id}`
        ? { body: { task: detailOf(old, { attachments: files }) } }
        : server.answer(sent),
    );
    const strip = page.getByTestId("task-panel").getByTestId("files");
    await expect.element(strip).toBeVisible();
    await expect.poll(() => strip.getByTestId("file").elements().length).toBe(2);
    const going = strip.getByTestId("files-going");
    await expect.poll(() => going.elements().length).toBe(1);
    expect(going.element().textContent).toMatch(
      /^Videos on this task are removed on \d{1,2}\s[A-Z][a-z]{2}(\s\d{4})?\.$/,
    );
  });

  test("an archived task says once when its videos go", async () => {
    const files = [video(1, 1024), video(2, 2048)];
    const archivedAt = new Date(Date.now() - 5 * DAY).toISOString();
    await renderWithBoard(
      <FilesStrip
        files={files}
        archivedAt={archivedAt}
        meId={ME.id}
        send={(write) => write()}
        reload={async () => undefined}
        onError={() => undefined}
      />,
      newProject(),
    );
    const strip = page.getByTestId("files");
    await expect.element(strip).toBeVisible();
    expect(strip.getByTestId("file").elements()).toHaveLength(2);
    // Thirty days from an archive five days ago: one line above both files.
    const going = strip.getByTestId("files-going");
    expect(going.elements()).toHaveLength(1);
    expect(going.element().textContent).toMatch(
      /^Videos on this task are removed on \d{1,2}\s[A-Z][a-z]{2}(\s\d{4})?\.$/,
    );
  });

  test("a task that is not archived says nothing of when its files go", async () => {
    await renderWithBoard(
      <FilesStrip
        files={[video(1, 1024)]}
        meId={ME.id}
        send={(write) => write()}
        reload={async () => undefined}
        onError={() => undefined}
      />,
      newProject(),
    );
    await expect.element(page.getByTestId("files")).toBeVisible();
    expect(page.getByTestId("files-going").elements()).toHaveLength(0);
  });
});
