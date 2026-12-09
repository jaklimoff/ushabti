import { describe, expect, test } from "vitest";
import { markFound } from "../mark-found";

function drawn(html: string) {
  const root = document.createElement("div");
  root.innerHTML = html;
  return root;
}

const marks = (root: HTMLElement) =>
  [...root.querySelectorAll("mark")].map((m) => m.textContent ?? "");

describe("markFound", () => {
  test("marks the words where they stand and keeps every tag", () => {
    const root = drawn('<p>The <strong>queue</strong> keeps a <a href="/x">Queue</a> alive.</p>');
    markFound(root, ["queue"]);
    expect(marks(root)).toEqual(["queue", "Queue"]);
    expect(root.querySelector("strong > mark")).not.toBeNull();
    expect(root.querySelector("a[href='/x'] > mark")).not.toBeNull();
    expect(root.textContent).toBe("The queue keeps a Queue alive.");
  });

  test("marks nothing inside code", () => {
    const root = drawn("<p>queue <code>queue</code></p><pre><code>queue</code></pre>");
    markFound(root, ["queue"]);
    expect(marks(root)).toEqual(["queue"]);
    expect(root.querySelector("code mark")).toBeNull();
  });

  test("a second pass takes the first one's marks away", () => {
    const root = drawn("<p>log in with a passkey</p>");
    const before = root.innerHTML;
    markFound(root, ["log", "pass"], "found");
    expect(marks(root)).toEqual(["log", "pass"]);
    expect(root.querySelector("mark")?.className).toBe("found");
    markFound(root, ["key"]);
    expect(marks(root)).toEqual(["key"]);
    markFound(root, []);
    expect(root.innerHTML).toBe(before);
  });
});
