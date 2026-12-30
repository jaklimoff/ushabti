import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ME } from "@/test/board";
import { EVERYTHING } from "@/lib/inbox-choice";
import type { InboxPage, InboxRow } from "@/lib/inbox";
import { SidebarProvider } from "@/components/ui/SidebarProvider";
import { Inbox } from "@/components/inbox/Inbox";

/*
 * What the Inbox draws: the questions that wait in a group above the list,
 * and the two lines of a row on a phone. What a read answers is
 * inbox-route.test.ts.
 */

const HOUR = 60 * 60_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

const row = (n: number, hours: number, more: Partial<InboxRow> = {}): InboxRow => ({
  taskId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  key: `HAR-${n}`,
  title: `Task ${n}`,
  archived: false,
  projectId: "00000000-0000-4000-8000-00000000000a",
  projectName: "Harbour",
  projectColor: "#7aa8f0",
  timeZone: "UTC",
  at: ago(hours),
  lineAt: ago(hours),
  more: 0,
  actor: { id: "x", name: "Ada", color: "#6d5bd0", emoji: null, kind: "human", gone: false },
  said: "commented",
  excerpt: "Some words about the work that run on for a while",
  waitingSince: null,
  why: "You commented",
  comment: true,
  following: true,
  ...more,
});
const asks = (n: number, hours: number, more: Partial<InboxRow> = {}) =>
  row(n, hours, {
    said: "asks you",
    waitingSince: ago(hours),
    why: null,
    comment: false,
    ...more,
  });

const answer = (more: Partial<InboxPage>): InboxPage => ({
  waiting: [],
  rows: [],
  seenAt: null,
  earlier: false,
  choice: EVERYTHING,
  projects: [{ id: "00000000-0000-4000-8000-00000000000a", name: "Harbour", color: "#7aa8f0" }],
  ...more,
});

let rings: (() => void)[] = [];
let answers: (path: string) => unknown = () => ({});
let sent: { path: string; body: unknown }[] = [];

beforeEach(async () => {
  rings = [];
  sent = [];
  answers = () => ({});
  await page.viewport(1440, 900);
  vi.stubGlobal(
    "EventSource",
    class {
      readyState = 1;
      addEventListener(kind: string, fn: () => void) {
        if (kind === "change") rings.push(fn);
      }
      removeEventListener() {}
      close() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      sent.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify(answers(path)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const show = (first: InboxPage) =>
  render(
    <SidebarProvider projects={[]} lists={[]} folded>
      <Inbox user={ME} first={first} />
    </SidebarProvider>,
  );
const keysIn = (testId: string) =>
  [
    ...document.querySelectorAll(
      `[data-testid=${testId}] [data-testid=inbox-row], [data-testid=${testId}] [data-testid=inbox-line]`,
    ),
  ].map((el) => /HAR-\d+/.exec(el.textContent ?? "")?.[0] ?? "line");

test("the questions that wait stand under their own heading, and the line is in the list only", async () => {
  await show(
    answer({ waiting: [asks(1, 9), asks(2, 2)], rows: [row(3, 1), row(4, 8)], seenAt: ago(5) }),
  );
  await expect
    .element(page.getByRole("heading", { level: 2, name: "Waiting for you" }))
    .toBeVisible();
  expect(keysIn("inbox-waiting")).toEqual(["HAR-1", "HAR-2"]);
  expect(keysIn("inbox-rows")).toEqual(["HAR-3", "line", "HAR-4"]);
  await expect.element(page.getByTestId("inbox-waiting")).toMatchTextContent(/waiting 9h/);
  await expect.element(page.getByTestId("inbox-new")).toHaveTextContent("2 new");
  await expect
    .element(page.getByText("What concerns you, in every project you are in.", { exact: true }))
    .toBeVisible();
});

test("a look moves the cursor to the newest line of the group too", async () => {
  const newest = asks(1, 1);
  await show(answer({ waiting: [newest], rows: [row(2, 3)], seenAt: ago(2) }));
  await expect
    .poll(() => sent.find((s) => s.path === "/api/inbox/seen")?.body)
    .toEqual({ at: newest.at });
  /* The list holds nothing new and the group does, so the line does not deny it. */
  await expect.element(page.getByTestId("inbox-line")).toMatchTextContent(/^You last looked/);
});

test("with nothing waiting there is no heading, and with only questions no empty list", async () => {
  const screen = await show(answer({ rows: [row(1, 1)] }));
  await expect.element(page.getByTestId("inbox-rows")).toBeVisible();
  expect(page.getByRole("heading", { level: 2 }).elements()).toHaveLength(0);
  await screen.unmount();
  await show(answer({ waiting: [asks(1, 1)] }));
  await expect.element(page.getByTestId("inbox-waiting")).toBeVisible();
  expect(page.getByText("Nothing here yet").elements()).toHaveLength(0);
});

test("an answered question takes its own place in the list, under the first page too", async () => {
  const held = [row(1, 1), row(2, 2), row(4, 4)];
  await show(answer({ waiting: [asks(3, 3)], rows: held, seenAt: ago(0) }));
  await expect.element(page.getByTestId("inbox-waiting")).toBeVisible();
  /* The first page now ends above the task, so the page reads on to it. */
  answers = (path) =>
    path === "/api/inbox"
      ? answer({ rows: [held[0], held[1]], earlier: true })
      : path.startsWith("/api/inbox?before=")
        ? answer({ rows: [row(3, 3, { said: "asked you" }), held[2]] })
        : {};
  for (const ring of rings) ring();
  await expect
    .poll(() => keysIn("inbox-rows"))
    .toEqual(["line", "HAR-1", "HAR-2", "HAR-3", "HAR-4"]);
  expect(page.getByTestId("inbox-waiting").elements()).toHaveLength(0);
});

test("a question asked while the page is open leaves the list for the group", async () => {
  await show(answer({ rows: [row(1, 1), row(2, 2)] }));
  await expect.element(page.getByTestId("inbox-rows")).toBeVisible();
  answers = (path) =>
    path === "/api/inbox" ? answer({ waiting: [asks(2, 0)], rows: [row(1, 1)] }) : {};
  for (const ring of rings) ring();
  await expect.poll(() => keysIn("inbox-waiting")).toEqual(["HAR-2"]);
  expect(keysIn("inbox-rows")).toEqual(["HAR-1"]);
});

test("on a phone every row shows a title of forty characters, and nothing passes the card", async () => {
  await page.viewport(390, 780);
  const title = "Payments fail when the card has no expiry";
  expect(title.length).toBeGreaterThanOrEqual(40);
  const long = { title, key: "HAR-1234" };
  await show(
    answer({
      waiting: [asks(1, 9, long)],
      rows: [
        row(2, 1, long),
        row(3, 2, {
          ...long,
          archived: true,
          more: 12,
          said: "mentioned you in the description",
          actor: { ...row(3, 2).actor!, name: "Maximiliana Featherstonehaugh" },
        }),
      ],
      seenAt: ago(5),
    }),
  );
  await expect.element(page.getByTestId("inbox-rows")).toBeVisible();
  await document.fonts.ready;
  const rows = page.getByTestId("inbox-row").elements();
  expect(rows).toHaveLength(3);
  for (const el of rows) {
    const words = [...el.querySelectorAll("span")].find((s) => s.textContent === title)!;
    expect(words.scrollWidth, "the title is whole").toBeLessThanOrEqual(words.clientWidth);
    const edge = el.getBoundingClientRect().right;
    for (const part of el.querySelectorAll("*")) {
      expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
    }
    /* The project is a dot to the eye and a name to a screen reader. */
    const name = [...el.querySelectorAll("span")].filter((s) => s.textContent === "Harbour").pop()!;
    expect(name.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(getComputedStyle(name).display).not.toBe("none");
  }
  /* The excerpt gives way before the sentence does. */
  const said = page.getByTestId("inbox-waiting").getByTestId("inbox-said").element();
  const natural = document.createRange();
  natural.selectNodeContents(said);
  expect(said.getBoundingClientRect().width).toBeGreaterThanOrEqual(
    natural.getBoundingClientRect().width,
  );
  for (const id of ["inbox-follow", "inbox-why"]) {
    for (const el of page.getByTestId(id).elements()) expect(el.getClientRects()).toHaveLength(0);
  }
  /* The filters start where the list does. */
  const left = document.querySelector("[data-testid=inbox-choice]")!.getBoundingClientRect().left;
  const picker = page.getByRole("combobox", { name: "Project", exact: true }).element();
  expect(picker.getBoundingClientRect().left).toBe(left);
  expect(getComputedStyle(picker, "::before").content).toBe("none");
});

test("a row unfollowed a moment ago still says so when the page gets narrow", async () => {
  await show(answer({ rows: [row(1, 1)] }));
  await page.getByTestId("inbox-follow").click();
  await expect.element(page.getByTestId("inbox-why")).toHaveTextContent("Unfollowed");
  await page.viewport(390, 780);
  await expect.element(page.getByTestId("inbox-why")).toBeVisible();
  await expect.element(page.getByTestId("inbox-follow")).not.toBeVisible();
});
