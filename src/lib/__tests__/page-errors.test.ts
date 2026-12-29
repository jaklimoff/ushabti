import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The `test` of `e2e/helpers.ts`: a page that throws fails its test. A sample
 * spec is run by Playwright itself, with no server, because the failure comes
 * at the end of a test and only the runner sees it.
 */
const ROOT = process.cwd();

type Result = { status: string; errors: { message: string }[] };
type Suite = {
  specs?: { title: string; tests: { results: Result[] }[] }[];
  suites?: Suite[];
};

const SAMPLE = `
import { expect } from "@playwright/test";
import { test } from "../../e2e/helpers";

const later = (words) => {
  setTimeout(() => {
    throw new Error(words);
  });
  return new Promise((done) => setTimeout(done, 50));
};

test("quiet", async ({ page }) => {
  await page.setContent("<p>fine</p>");
  await expect(page.getByText("fine")).toBeVisible();
});
test("throws", async ({ page }) => {
  await page.evaluate(later, "the clock broke");
});
test("throws in a second tab", async ({ context }) => {
  await (await context.newPage()).evaluate(later, "the tab broke");
});
test.describe("allowed", () => {
  test.use({ pageErrorsAllowed: "it breaks the page on purpose" });
  test("throws on purpose", async ({ page }) => {
    await page.evaluate(later, "meant");
  });
});
test.describe("no reason", () => {
  test.use({ pageErrorsAllowed: " " });
  test("gives no reason", async ({ page }) => {
    await page.evaluate(later, "not said why");
  });
});
`;

let folder = "";
const results = new Map<string, Result>();

beforeAll(() => {
  /* Inside the checkout, so the sample finds Playwright. Git ignores it. */
  mkdirSync(path.join(ROOT, ".vitest"), { recursive: true });
  folder = mkdtempSync(path.join(ROOT, ".vitest/page-errors-"));
  writeFileSync(path.join(folder, "sample.spec.ts"), SAMPLE);
  writeFileSync(
    path.join(folder, "playwright.config.ts"),
    'export default { testDir: ".", outputDir: "./out", retries: 0, workers: 1 };\n',
  );
  const report = path.join(folder, "report.json");
  const ran = spawnSync(
    path.join(ROOT, "node_modules/.bin/playwright"),
    ["test", "--config", path.join(folder, "playwright.config.ts"), "--reporter=json"],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: report },
    },
  );
  expect(ran.status, ran.stdout + ran.stderr).toBe(1);
  const walk = (suite: Suite) => {
    for (const spec of suite.specs ?? []) results.set(spec.title, spec.tests[0].results[0]);
    suite.suites?.forEach(walk);
  };
  walk(JSON.parse(readFileSync(report, "utf8")) as Suite);
}, 60_000);

afterAll(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
});

describe("the test of e2e/helpers.ts", () => {
  it("leaves a test with a quiet page alone", () => {
    expect(results.get("quiet")).toMatchObject({ status: "passed", errors: [] });
  });

  it.each([
    ["throws", "the clock broke"],
    ["throws in a second tab", "the tab broke"],
    ["gives no reason", "not said why"],
  ])("fails the test that %s, with the error's text", (title, words) => {
    const result = results.get(title);
    expect(result?.status).toBe("failed");
    expect(result?.errors[0].message.split("\n")[0]).toContain(
      `Uncaught error in the page: ${words}`,
    );
  });

  it("lets a page throw when the spec gives its reason", () => {
    expect(results.get("throws on purpose")).toMatchObject({ status: "passed", errors: [] });
  });
});

describe("the lint rule of e2e/", () => {
  const lint = async (text: string) => {
    const [result] = await new ESLint({ cwd: ROOT }).lintText(text, {
      filePath: path.join(ROOT, "e2e/new.spec.ts"),
    });
    return result.messages.filter((m) => m.ruleId === "no-restricted-imports");
  };

  it("refuses Playwright's own test, and takes the helper's", async () => {
    expect(await lint('import { expect, test } from "@playwright/test";\n')).toHaveLength(1);
    expect(await lint('import { test as it } from "@playwright/test";\n')).toHaveLength(1);
    expect(await lint('import * as pw from "@playwright/test";\n')).not.toHaveLength(0);
    expect(
      await lint(
        'import { expect, type Page } from "@playwright/test";\nimport { test } from "./helpers";\n',
      ),
    ).toHaveLength(0);
  }, 30_000);
});
