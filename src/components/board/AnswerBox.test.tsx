import { byTestId, gone } from "@/test/locate";
import { afterEach, describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { AgentRunDTO, BoardData, CommentDTO, MemberDTO, TaskDTO } from "@/lib/types";
import {
  detailOf,
  minutesAgo,
  newProject,
  renderWithBoard,
  withAgent,
  withRun,
  withTask,
  type Answer,
} from "@/test/board";
import { fillBox, liveValue } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * Going to an agent's question: every way to it opens Comments, brings the
 * question into view under the tab row and puts the focus in the comment box.
 * The ways are the "N for you" list, the amber strip in the panel head and a
 * link with `answer=1`. The links themselves are `AnswerLinks.test.tsx`; the
 * address a whole page reads, Back and a reload are `e2e/waiting.spec.ts`.
 */

const TASK = /^\/api\/tasks\/([0-9a-f-]+)$/;

const card = (title: string) => byTestId("card").filter({ hasText: title });
const box = byTestId("comment-box");
const head = byTestId("panel-head-run");

/** Thirty lines of description, so the comments start well below a window. */
const LONG = Array.from(
  { length: 30 },
  (_, i) => `Line ${i + 1} of the description, long enough to read as a line.`,
).join("\n\n");

/** Over 200 characters, with bold words and a numbered list. */
const QUESTION = [
  "Which store should the queue use? I looked at both of the ones we already run, and each of them can carry the load we expect this year without trouble, so the choice is about what we keep up.",
  "",
  "1. **Postgres**, with a table and `SKIP LOCKED`",
  "2. **SQLite**, in a file beside the server",
].join("\n");

let seq = 0;
function commentBy(who: MemberDTO, body: string, minutes: number): CommentDTO {
  seq += 1;
  return {
    id: `00000000-0000-4000-8000-${String(900000000000 + seq)}`,
    body,
    createdAt: minutesAgo(minutes),
    editedAt: null,
    byProject: false,
    via: null,
    author: { id: who.id, name: who.name, color: who.color, emoji: who.emoji, kind: who.kind },
  };
}

type Asked = {
  data: BoardData;
  task: TaskDTO;
  asker: MemberDTO;
  run: AgentRunDTO;
  comments: CommentDTO[];
  question: CommentDTO | null;
};

/** A task with a long description where Asker waits on a question. */
function asked({ status = "waiting", withComment = true, body = QUESTION } = {}): Asked {
  const data = newProject();
  const asker = withAgent(data, "Asker");
  withTask(data, "Another task", { Status: "Todo" });
  const task = withTask(data, "Pick a queue", { Status: "Todo" });
  task.description = LONG;
  const flat = body.replace(/\s+/g, " ").trim();
  const step =
    status === "handed_over" ? "review" : flat.length > 200 ? `${flat.slice(0, 197)}…` : flat;
  const run = withRun(data, task, asker, { status: status as AgentRunDTO["status"], step });
  const comments = [
    commentBy(asker, "I started on this.", 90),
    commentBy(asker, "An older note that asks nothing.", 60),
  ];
  const question = withComment ? commentBy(asker, body, 30) : null;
  if (question) comments.push(question);
  comments.push(commentBy(asker, "One more note after the question.", 20));
  return { data, task, asker, run, comments, question };
}

function serve({ data, comments }: Asked): Answer {
  return ({ method, path }) => {
    const id = method === "GET" ? TASK.exec(path)?.[1] : undefined;
    const task = data.tasks.find((t) => t.id === id);
    if (!task) return;
    const run = data.runs.find((r) => r.taskId === task.id) ?? null;
    return {
      body: {
        task: detailOf(task, {
          comments: task.title === "Pick a queue" ? comments : [],
          run: run && { ...run, steps: [], log: [], logMore: false },
        }),
      },
    };
  };
}

const settle = () =>
  new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50))),
  );

function rectOf(testId: string, within?: Element) {
  const el = (within ?? document).querySelector(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`No ${testId}`);
  return el.getBoundingClientRect();
}

/** The question and the whole box are inside the window, and the question
    stands at the top of the scrolling part, under the tab row. */
async function landsOnQuestion(questionId: string | null) {
  await expect.element(box).toHaveFocus();
  await expect
    .element(page.getByRole("tab", { name: /^Comments/ }))
    .toHaveAttribute("aria-selected", "true");
  /* Wait for the editor, the description and the comments to have drawn. */
  await settle();
  await settle();
  const composer = rectOf("comment-composer");
  expect(composer.top).toBeGreaterThanOrEqual(0);
  expect(composer.bottom).toBeLessThanOrEqual(window.innerHeight + 0.5);
  if (!questionId) {
    expect(document.querySelector("[data-marked]")).toBeNull();
    return;
  }
  const question = document.querySelector(`[data-comment-id="${questionId}"]`)!;
  expect(question.hasAttribute("data-marked")).toBe(true);
  const q = question.getBoundingClientRect();
  const tabs = document.querySelector('[role="tablist"]')!.getBoundingClientRect();
  expect(q.top).toBeGreaterThanOrEqual(0);
  expect(q.bottom).toBeLessThanOrEqual(window.innerHeight);
  /* When the two fit, the question is at the top, just under the tabs, or
     as near as the panel scrolls. */
  const scroller = document.querySelector<HTMLElement>("[data-panel-scroll]")!;
  const atEnd = scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1;
  if (composer.bottom - q.top <= window.innerHeight - tabs.bottom && !atEnd) {
    expect(Math.abs(q.top - tabs.bottom)).toBeLessThanOrEqual(2);
  }
  expect(q.top).toBeGreaterThanOrEqual(tabs.bottom - 2);
  expect(scroller.scrollTop).toBeGreaterThan(0);
}

/** The caret of a live editor, as an offset into its words. */
function caretOf(testId: string): number {
  const el = page.getByTestId(testId).element() as unknown as {
    cmTile?: { root?: { view?: { state: { selection: { main: { head: number } } } } } };
  };
  return el.cmTile!.root!.view!.state.selection.main.head;
}

afterEach(async () => {
  const url = new URL(window.location.href);
  url.search = "";
  window.history.replaceState(null, "", url.toString());
  await page.viewport(1440, 900);
});

describe("Going to an agent's question", () => {
  for (const [width, height] of [
    [1440, 900],
    [390, 780],
  ]) {
    test(`a pick in N for you lands on the question and the box, at ${width}x${height}`, async () => {
      await page.viewport(width, height);
      const fake = asked();
      await renderWithBoard(<BoardShell initialTask={null} />, fake.data, serve(fake));

      await byTestId("waiting-count").click();
      await byTestId("waiting-row").first().click();
      await landsOnQuestion(fake.question!.id);
    });
  }

  test("the head strip leads from the Agent tab to the question, every press, with no step", async () => {
    const fake = asked();
    await renderWithBoard(<BoardShell initialTask={null} />, fake.data, serve(fake));
    await card("Pick a queue").click();
    await page.getByRole("tab", { name: "Agent" }).click();
    await expect.element(byTestId("agent-tab")).toHaveAttribute("aria-selected", "true");
    const address = window.location.href;
    const steps = window.history.length;

    await head.click();
    await landsOnQuestion(fake.question!.id);
    expect(window.location.href).toBe(address);
    expect(window.history.length).toBe(steps);

    // The person scrolls away; a second press goes there again.
    const scroller = document.querySelector<HTMLElement>("[data-panel-scroll]")!;
    scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    scroller.scrollTop = 0;
    await settle();
    expect(rectOf("comment-composer").top).toBeGreaterThan(window.innerHeight);
    await head.click();
    await landsOnQuestion(fake.question!.id);
    expect(window.history.length).toBe(steps);
  });

  test("once the person scrolls, the panel moves nothing more by itself", async () => {
    const fake = asked();
    await renderWithBoard(<BoardShell initialTask={null} />, fake.data, serve(fake));
    await byTestId("waiting-count").click();
    await byTestId("waiting-row").first().click();
    await landsOnQuestion(fake.question!.id);

    const scroller = document.querySelector<HTMLElement>("[data-panel-scroll]")!;
    scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    scroller.scrollTop = 0;
    // Something above draws again and moves everything; the panel stays put.
    const fields = scroller.firstElementChild as HTMLElement;
    fields.style.paddingTop = "300px";
    await settle();
    expect(scroller.scrollTop).toBe(0);
  });

  test("with no comment that holds the question, the box alone comes into view", async () => {
    const fake = asked({ withComment: false });
    await renderWithBoard(<BoardShell initialTask={null} />, fake.data, serve(fake));
    await byTestId("waiting-count").click();
    await byTestId("waiting-row").first().click();
    await landsOnQuestion(null);
  });

  for (const status of ["running", "handed_over"] as const) {
    test(`a ${status} run's strip still opens the Agent tab`, async () => {
      const fake = asked({ status });
      if (status === "running") fake.run.step = "Reading the route";
      await renderWithBoard(<BoardShell initialTask={null} />, fake.data, serve(fake));
      await card("Pick a queue").click();
      await page.getByRole("tab", { name: /^Comments/ }).click();
      await expect.element(box).toBeVisible();
      await expect.element(head).toHaveAccessibleName(/Open the Agent tab$/);
      await head.click();
      await expect.element(byTestId("agent-tab")).toHaveAttribute("aria-selected", "true");
      await gone(box);
      expect(document.querySelector("[data-marked]")).toBeNull();
    });
  }

  test("a draft typed earlier stays word for word, with the caret after it", async () => {
    const fake = asked();
    await renderWithBoard(<BoardShell initialTask={null} />, fake.data, serve(fake));
    await card("Pick a queue").click();
    await page.getByRole("tab", { name: /^Comments/ }).click();
    const draft = "Postgres, I think.\n\nBecause we";
    await fillBox(draft, "comment-box");
    // Away to another task and back, by the waiting list.
    await card("Another task").click();
    /* That task has no run, so it opens on a comment box of its own. */
    await expect.element(byTestId("task-title")).toHaveTextContent("Another task");
    await expect.poll(() => liveValue("comment-box")).toBe("");
    await byTestId("waiting-count").click();
    await byTestId("waiting-row").first().click();
    await landsOnQuestion(fake.question!.id);
    expect(liveValue("comment-box")).toBe(draft);
    expect(caretOf("comment-box")).toBe(draft.length);
  });

  test("a long question reads whole and plain in the head, and plain on the card and the list", async () => {
    const fake = asked();
    await renderWithBoard(<BoardShell initialTask={null} />, fake.data, serve(fake));
    const marks = /\*\*|`/;

    // The card keeps its two lines, in plain words.
    const onCard = card("Pick a queue").getByTestId("card-run-step");
    await expect.element(onCard).toBeVisible();
    expect(onCard.element().textContent).not.toMatch(marks);
    expect(getComputedStyle(onCard.element()).webkitLineClamp).toBe("2");

    // The waiting list's row, on one line.
    await byTestId("waiting-count").click();
    const row = byTestId("waiting-row").first();
    await expect.element(row).toMatchTextContent(/Which store should the queue use\?/);
    expect(row.element().textContent).not.toMatch(marks);
    await userEvent.keyboard("{Escape}");

    await card("Pick a queue").click();
    const line = head.getByTestId("card-run-step");
    await expect.element(line).toMatchTextContent(/2\. SQLite, in a file beside the server/);
    const words = line.element().textContent!;
    expect(words.length).toBeGreaterThan(200);
    expect(words).toContain("1. Postgres, with a table and SKIP LOCKED");
    expect(words).not.toMatch(marks);
    expect(getComputedStyle(line.element()).webkitLineClamp).toBe("8");
    await expect
      .element(head)
      .toHaveAccessibleName(
        /^Asker asks: Which store should the queue use\? .* 1\. Postgres, with a table and SKIP LOCKED 2\. SQLite, in a file beside the server, waiting .+\. Go to the answer box$/,
      );
  });
});

describe("An address that asks for the answer box", () => {
  function opened(fake: Asked, search: string) {
    const url = new URL(window.location.href);
    url.search = search;
    window.history.replaceState(null, "", url.toString());
  }

  test("opens on the question and the box when the run waits", async () => {
    const fake = asked();
    opened(fake, `?task=${fake.task.key}&answer=1`);
    await renderWithBoard(
      <BoardShell initialTask={fake.task.key} initialAnswer />,
      fake.data,
      serve(fake),
    );
    await landsOnQuestion(fake.question!.id);
  });

  test("opens as the plain link does once the question is answered", async () => {
    const fake = asked({ status: "running" });
    fake.run.step = "Reading the answer";
    opened(fake, `?task=${fake.task.key}&answer=1`);
    await renderWithBoard(
      <BoardShell initialTask={fake.task.key} initialAnswer />,
      fake.data,
      serve(fake),
    );
    await expect.element(byTestId("agent-tab")).toHaveAttribute("aria-selected", "true");
    await gone(box);
  });

  test("leaves the answer to a link that points at a comment", async () => {
    const fake = asked();
    const linked = fake.comments[0];
    opened(fake, `?task=${fake.task.key}&comment=${linked.id}&answer=1`);
    await renderWithBoard(
      <BoardShell initialTask={fake.task.key} initialComment={linked.id} initialAnswer />,
      fake.data,
      serve(fake),
    );
    await expect
      .element(page.getByTestId("comment").filter({ hasText: "I started on this." }))
      .toHaveAttribute("data-marked", "");
    await settle();
    expect(document.activeElement?.getAttribute("data-testid")).not.toBe("comment-box");
    expect(
      document.querySelector(`[data-comment-id="${fake.question!.id}"][data-marked]`),
    ).toBeNull();
  });
});
