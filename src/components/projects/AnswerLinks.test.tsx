import { describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import { ME, newProject, renderWithBoard } from "@/test/board";
import { EVERYTHING } from "@/lib/inbox-choice";
import type { InboxRow } from "@/lib/inbox";
import type { ListRow } from "@/lib/lists";
import { Inbox } from "@/components/inbox/Inbox";
import { ListPage } from "@/components/lists/ListPage";
import { ProjectList, type ProjectRow } from "./ProjectList";

/*
 * Every way to an agent's question off the board links the task with
 * `answer=1`, so the board opens it to the answer box. A row with nothing
 * waiting keeps the plain link. The mail's link is `ask-mail.test.ts`.
 */

const PROJECT = "00000000-0000-4000-8000-00000000000a";

const project: ProjectRow = {
  id: PROJECT,
  name: "Harbour",
  key: "HAR",
  color: "#7aa8f0",
  role: "member",
  waiting: 1,
  handedOver: 0,
};

const row = (n: number, waiting: boolean): ListRow => ({
  id: `00000000-0000-4000-8000-00000000010${n}`,
  key: `HAR-${n}`,
  title: `Task ${n}`,
  projectId: PROJECT,
  color: "#7aa8f0",
  waiting,
  agent: null,
  silent: false,
  chip: null,
  createdAt: "2026-10-01T00:00:00Z",
});

const hrefOf = (key: string) =>
  page.getByRole("link").filter({ hasText: key }).element().getAttribute("href");

describe("A way to a question off the board", () => {
  test("a row marked Waiting for you on Home opens the answer box, and no other row does", async () => {
    const lists = [
      {
        id: "00000000-0000-4000-8000-0000000000d1",
        name: "Mine",
        count: 2,
        rows: [row(1, true), row(2, false)],
      },
    ];
    await renderWithBoard(
      <ProjectList user={ME} projects={[project]} lists={lists} />,
      newProject(),
    );
    await expect.element(page.getByText("Waiting for you", { exact: true })).toBeVisible();
    expect(hrefOf("HAR-1")).toBe(`/p/${PROJECT}?task=HAR-1&answer=1`);
    expect(hrefOf("HAR-2")).toBe(`/p/${PROJECT}?task=HAR-2`);
  });

  test("a row marked Waiting for you on a list's page opens the answer box, and no other row does", async () => {
    const groups = [
      {
        projectId: PROJECT,
        key: "HAR",
        name: "Harbour",
        count: 2,
        rules: [],
        rows: [row(1, true), row(2, false)],
      },
    ];
    await renderWithBoard(
      <ListPage user={ME} list={{ id: "l", name: "Mine" }} groups={groups} />,
      newProject(),
    );
    await expect.element(page.getByTestId("list-row-waiting")).toBeVisible();
    expect(hrefOf("HAR-1")).toBe(`/p/${PROJECT}?task=HAR-1&answer=1`);
    expect(hrefOf("HAR-2")).toBe(`/p/${PROJECT}?task=HAR-2`);
  });

  test("an Inbox row whose question still waits opens the answer box, and no other row does", async () => {
    const inboxRow = (n: number, waitingSince: string | null): InboxRow => ({
      taskId: `00000000-0000-4000-8000-00000000020${n}`,
      key: `HAR-${n}`,
      title: `Task ${n}`,
      archived: false,
      projectId: PROJECT,
      projectName: "Harbour",
      projectColor: "#7aa8f0",
      timeZone: "UTC",
      at: `2026-12-2${n}T10:00:00.000Z`,
      lineAt: `2026-12-2${n}T10:00:00.000Z`,
      more: 0,
      actor: null,
      said: waitingSince ? "asks you" : "mentioned you",
      excerpt: "Which queue?",
      waitingSince,
      why: null,
      comment: false,
      following: false,
    });
    const first = {
      waiting: [inboxRow(1, "2026-12-21T10:00:00.000Z")],
      rows: [inboxRow(2, null)],
      seenAt: null,
      earlier: false,
      choice: EVERYTHING,
      projects: [],
    };
    await renderWithBoard(<Inbox user={ME} first={first} />, newProject());
    const rows = page.getByTestId("inbox-row");
    await expect.poll(() => rows.elements().length).toBe(2);
    const href = (key: string) => rows.filter({ hasText: key }).element().getAttribute("href");
    expect(href("HAR-1")).toBe(`/p/${PROJECT}?task=HAR-1&answer=1`);
    expect(href("HAR-2")).toBe(`/p/${PROJECT}?task=HAR-2`);
  });
});
