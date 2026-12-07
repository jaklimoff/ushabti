import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

/* The Inbox is off the board, so a change to the board's CSS must not reach it. */
test("the Inbox imports nothing from components/board", () => {
  const source = readFileSync(join(__dirname, "Inbox.tsx"), "utf8");
  expect(source).not.toMatch(/from\s+["'][^"']*components\/board/);
});
