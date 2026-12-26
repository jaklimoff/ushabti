import { describe, expect, it } from "vitest";
import { plainOf, plainQuestion } from "@/lib/plain-words";
import { questionComment, taskLink } from "@/lib/question";
import { runLine } from "@/lib/run-state";

const reis = { id: "a-1" };
const said = (id: string, author: string | null, body: string) => ({
  id,
  body,
  author: author ? { id: author } : null,
});

describe("the comment of a question", () => {
  it("is the newest one of the agent that asked which begins with the step", () => {
    const long = `${"word ".repeat(60).trim()} and the end`;
    const step = `${long.slice(0, 197)}…`;
    const comments = [
      said("c1", "a-1", long),
      said("c2", "h-1", long),
      said("c3", "a-1", `${long}\n\nAsked again.`),
      said("c4", "a-1", "Something else"),
    ];
    expect(questionComment({ step, agent: reis }, comments)?.id).toBe("c3");
  });

  it("matches a question whose lines the step put on one", () => {
    const body = "Which one?\n\n1. **Postgres**\n2. SQLite";
    const step = body.replace(/\s+/g, " ");
    expect(questionComment({ step, agent: reis }, [said("c1", "a-1", body)])?.id).toBe("c1");
  });

  it("is none when the agent asked with no comment, or another wrote it", () => {
    const step = "Which service owns the queue?";
    expect(questionComment({ step, agent: reis }, [])).toBeNull();
    expect(questionComment({ step, agent: reis }, [said("c1", "h-1", step)])).toBeNull();
    expect(questionComment({ step: "", agent: reis }, [said("c1", "a-1", "x")])).toBeNull();
  });
});

describe("the link to a task", () => {
  it("carries answer=1 only when it opens the answer box", () => {
    expect(taskLink("p 1", "USH-14")).toBe("/p/p%201?task=USH-14");
    expect(taskLink("p-1", "USH-14", { answer: true })).toBe("/p/p-1?task=USH-14&answer=1");
    expect(taskLink("p-1", "USH-14", { answer: true, origin: "https://b.example" })).toBe(
      "https://b.example/p/p-1?task=USH-14&answer=1",
    );
  });
});

describe("a question in plain words", () => {
  const question = [
    "We need a store for the **queue**, and I found two that fit. The first is `Postgres`, which we",
    "already run; the second is _SQLite_, which is lighter but [has limits](https://sqlite.org).",
    "",
    "1. **Postgres**, with a table and `SKIP LOCKED`",
    "2. ~~Redis~~ SQLite, in a file beside the server",
    "",
    "- [ ] a box",
  ].join("\n");

  it("keeps a line for each line, and the numbers of a list, with no marks", () => {
    expect(plainQuestion(question)).toBe(
      [
        "We need a store for the queue, and I found two that fit. The first is Postgres, which we",
        "already run; the second is SQLite, which is lighter but has limits.",
        "1. Postgres, with a table and SKIP LOCKED",
        "2. Redis SQLite, in a file beside the server",
        "a box",
      ].join("\n"),
    );
  });

  it("leaves the Inbox's excerpt as it was, with no numbers", () => {
    expect(plainOf("1. **one**\n2. two")).toBe("one two");
  });

  it("is what a waiting run's line says, cut step and all", () => {
    const step = question.replace(/\s+/g, " ").slice(0, 197) + "…";
    const line = runLine({ status: "waiting", step, goal: "" });
    expect(line).not.toMatch(/\*\*|`|_SQLite_|\]\(/);
    expect(line).toContain("has limits. 1. Postg…");
    expect(runLine({ status: "running", step: "**bold** step", goal: "" })).toBe("**bold** step");
  });
});
