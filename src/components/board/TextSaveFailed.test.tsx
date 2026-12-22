import { describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { commentDraftKey, draftOf } from "@/lib/draft";
import type { Sent } from "@/test/board";
import { ME, newProject, renderWithBoard, withTask } from "@/test/board";
import { boxValue, fillBox, intoDescription, liveValue, serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * A save that fails, as during a deploy, keeps the words that were typed on
 * screen in the block a refused save draws, and Try again sends them from the
 * base they were typed on. A comment edit opens its box again instead, and the
 * composer keeps what was typed while a comment was on its way.
 */

const TASK = /^\/api\/tasks\/[0-9a-f-]+$/;
const ITEM = /^\/api\/checklist\/[0-9a-f-]+$/;
const COMMENT = /^\/api\/comments\/[0-9a-f-]+$/;
const COMMENTS = /^\/api\/tasks\/[0-9a-f-]+\/comments$/;
const byTestId = (id: string) => page.getByTestId(id);
const mod = (key: string) => userEvent.keyboard(`{ControlOrMeta>}${key}{/ControlOrMeta}`);

/** A board whose writes answer 503 while `down` is on. */
async function deploying(extra = "") {
  const data = newProject();
  const task = withTask(data, "Shared words", { Status: "Todo" });
  const other = withTask(data, "Other words", { Status: "Todo" });
  const server = serving(data, ME);
  if (extra) server.comment(task, extra, { ...ME, kind: "human" });
  const state = { down: true };
  const answer = (sent: Sent) =>
    state.down && sent.method !== "GET"
      ? { status: 503, body: { error: "The server is restarting." } }
      : server.answer(sent);
  let release: (() => void) | null = null;
  const holding = { on: false };
  const drawn = await renderWithBoard(<BoardShell initialTask={task.key} />, data, answer, {
    hold: (sent) =>
      holding.on && sent.method === "POST" && COMMENTS.test(sent.path)
        ? new Promise<void>((done) => (release = done))
        : undefined,
  });
  await expect.element(byTestId("task-panel")).toBeVisible();
  return {
    ...drawn,
    ...server,
    data,
    task,
    other,
    state,
    holding,
    release: () => release?.(),
  };
}

describe("A save that fails keeps the words", () => {
  test("a description whose save answers 503 stays and can be sent again", async () => {
    const { sent, taskOf, task, state } = await deploying();

    await intoDescription();
    await fillBox("Typed during a deploy.");
    await mod("{Enter}");

    const block = byTestId("save-failed");
    await expect.element(block).toMatchTextContent("This did not save");
    await expect
      .element(block.getByTestId("changed-mine"))
      .toHaveTextContent("Typed during a deploy.");
    expect(block.getByTestId("changed-theirs").elements()).toHaveLength(0);
    expect(taskOf(task.id)!.description).toBe("");

    state.down = false;
    await block.getByRole("button", { name: "Try again" }).click();
    await expect.element(block).not.toBeInTheDocument();
    await expect.poll(boxValue).toBe("Typed during a deploy.");
    expect(taskOf(task.id)!.description).toBe("Typed during a deploy.");
    // The second try carries the base the words were typed on.
    expect(sent("PATCH", TASK).map((r) => r.body)).toEqual([
      expect.objectContaining({ description: "Typed during a deploy.", baseDescription: "" }),
      expect.objectContaining({ description: "Typed during a deploy.", baseDescription: "" }),
    ]);
  });

  test("a try again still meets a change somebody made meanwhile", async () => {
    const { wrote, task, state, data, ring } = await deploying();

    await intoDescription();
    await fillBox("Mine.");
    await mod("{Enter}");
    const block = byTestId("save-failed");
    await expect.element(block).toBeVisible();

    state.down = false;
    wrote(task, { description: "Theirs." }, { ...data.members[0], kind: "human" });
    ring();
    await block.getByRole("button", { name: "Try again" }).click();
    const question = byTestId("changed-while-typing");
    await expect.element(question.getByTestId("changed-theirs")).toHaveTextContent("Theirs.");
    await expect.element(question.getByTestId("changed-mine")).toHaveTextContent("Mine.");
  });

  test("the title keeps its words after a failed save", async () => {
    const { sent, taskOf, task, state } = await deploying();

    await byTestId("task-title").fill("A new title");
    await userEvent.keyboard("{Enter}");
    const block = byTestId("save-failed");
    await expect.element(block.getByTestId("changed-mine")).toHaveTextContent("A new title");

    state.down = false;
    await block.getByRole("button", { name: "Try again" }).click();
    await expect.element(block).not.toBeInTheDocument();
    await expect.element(byTestId("task-title")).toHaveTextContent("A new title");
    expect(taskOf(task.id)!.title).toBe("A new title");
    expect(sent("PATCH", TASK).map((r) => r.body)).toEqual([
      expect.objectContaining({ title: "A new title", baseTitle: "Shared words" }),
      expect.objectContaining({ title: "A new title", baseTitle: "Shared words" }),
    ]);
  });

  test("a checklist item keeps its words after a failed save", async () => {
    const { sent, item, task, state, ring } = await deploying();
    item(task, "First step");
    ring();

    await page.getByText("First step").click();
    await expect.poll(() => (document.activeElement as HTMLInputElement).value).toBe("First step");
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}Better step");
    await userEvent.keyboard("{Enter}");
    const block = byTestId("save-failed");
    await expect.element(block.getByTestId("changed-mine")).toHaveTextContent("Better step");

    state.down = false;
    await block.getByRole("button", { name: "Try again" }).click();
    await expect.element(block).not.toBeInTheDocument();
    await expect.element(page.getByText("Better step")).toBeVisible();
    expect(sent("PATCH", ITEM).map((r) => r.body)).toEqual([
      { text: "Better step", baseText: "First step" },
      { text: "Better step", baseText: "First step" },
    ]);
  });

  test("a failed description of one task shows nothing on the next", async () => {
    const { other } = await deploying();

    await intoDescription();
    await fillBox("Typed during a deploy.");
    await mod("{Enter}");
    await expect.element(byTestId("save-failed")).toBeVisible();

    await byTestId("card").filter({ hasText: other.title }).click();
    await expect.element(byTestId("task-title")).toHaveTextContent(other.title);
    expect(byTestId("save-failed").elements()).toHaveLength(0);
    await expect.poll(boxValue).toBe("");
  });
});

describe("A comment keeps its words", () => {
  test("a comment edit that fails opens again with its draft", async () => {
    const { sent, state } = await deploying("The tests are gren");
    await expect.element(byTestId("comment-markdown")).toHaveTextContent("The tests are gren");

    await byTestId("comment").hover();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await fillBox("The tests are green", "comment-editor");
    await mod("{Enter}");

    await expect.element(byTestId("comment-editor")).toBeVisible();
    await expect.poll(() => liveValue("comment-editor")).toBe("The tests are green");
    await expect.element(byTestId("comment-markdown")).not.toBeInTheDocument();

    state.down = false;
    await page.getByRole("button", { name: "Update" }).click();
    await expect.element(byTestId("comment-editor")).not.toBeInTheDocument();
    await expect.element(byTestId("comment-markdown")).toHaveTextContent("The tests are green");
    expect(sent("PATCH", COMMENT).map((r) => r.body)).toEqual([
      { body: "The tests are green", baseBody: "The tests are gren" },
      { body: "The tests are green", baseBody: "The tests are gren" },
    ]);
  });

  test("words typed while a comment is sent are there after it lands", async () => {
    const { state, holding, release, data, task } = await deploying();
    state.down = false;
    holding.on = true;

    await fillBox("First note", "comment-box");
    await page.getByRole("button", { name: "Comment" }).click();
    await expect.poll(() => holding.on && liveValue("comment-box")).toBe("First note");
    await mod("{End}");
    document.execCommand("insertText", false, "\nStill typing");
    await expect.poll(() => liveValue("comment-box")).toBe("First note\nStill typing");

    release();
    await expect.element(byTestId("comment-markdown")).toHaveTextContent("First note");
    await expect.poll(() => liveValue("comment-box")).toBe("Still typing");
    expect(draftOf(commentDraftKey(data.project.id, task.id))).toBe("Still typing");
  });
});
