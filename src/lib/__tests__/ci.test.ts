import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The end to end shards run inside the Playwright image, which carries the
 * browser of one Playwright release. A package one release ahead looks for a
 * browser the image does not hold, and every spec fails with a missing path
 * that names neither version. The gate runs this file before any shard starts,
 * so a bump that forgets the tag stops here, with both numbers in one line.
 */
const workflow = readFileSync(
  new URL("../../../.github/workflows/ci.yml", import.meta.url),
  "utf8",
);
const docsWorkflow = readFileSync(
  new URL("../../../.github/workflows/docs.yml", import.meta.url),
  "utf8",
);
const dependabot = readFileSync(
  new URL("../../../.github/dependabot.yml", import.meta.url),
  "utf8",
);
const installed: string = JSON.parse(
  readFileSync(
    new URL("../../../node_modules/@playwright/test/package.json", import.meta.url),
    "utf8",
  ),
).version;

/** The text of one job, from its name to the next job or the end. */
function job(name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  if (start < 0) return "";
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe(".github/workflows/ci.yml", () => {
  it("runs the end to end tests in the Playwright image of the installed version", () => {
    const tag = job("e2e").match(/mcr\.microsoft\.com\/playwright:v([\d.]+)-noble/)?.[1];
    if (tag !== installed) {
      throw new Error(
        `ci.yml runs the end to end tests in the Playwright ${tag ?? "(no)"} image, but @playwright/test is ${installed}. Change the image tag to v${installed}-noble.`,
      );
    }
  });

  it("runs the unit tests in the same image, because the component tests need its browser", () => {
    const tag = job("gate").match(/mcr\.microsoft\.com\/playwright:v([\d.]+)-noble/)?.[1];
    expect(tag).toBe(installed);
  });

  it("installs no browser and no system package", () => {
    expect(workflow).not.toMatch(/playwright install/);
    expect(workflow).not.toMatch(/install-deps|apt(-get)? install/);
  });

  it("splits the end to end tests into three shards after the gate", () => {
    const e2e = job("e2e");
    expect(e2e).toMatch(/needs: gate\n/);
    expect(e2e).toMatch(/shard: \[1, 2, 3\]/);
    expect(e2e).toContain("--shard=${{ matrix.shard }}/3");
    expect(e2e).toContain("fail-fast: false");
  });

  it("gives every shard its own database, reached by the service name", () => {
    const e2e = job("e2e");
    expect(e2e).toMatch(/services:\n\s+postgres:/);
    expect(e2e).toContain("@postgres:5432/");
  });

  it("names each failed shard's results after the shard", () => {
    expect(job("e2e")).toContain("name: playwright-results-${{ matrix.shard }}");
  });

  it("checks format, lint, types and unit tests once, in the gate", () => {
    for (const step of [
      "format:check",
      "npm run lint",
      "npm run typecheck",
      "npm test",
      "npm run build",
    ]) {
      expect(job("gate")).toContain(step);
      expect(job("e2e")).not.toContain(step);
    }
  });

  it("ends with one job named test that passes only when every other job passed", () => {
    const test = job("test");
    expect(test).toContain("needs: [gate, e2e, changes, docs]");
    expect(test).toContain("if: always()");
    expect(test).toContain('"${{ needs.gate.result }}" = success');
    expect(test).toContain('"${{ needs.e2e.result }}" = success');
    expect(test).toContain('[ "$docs" = ok ]');
  });

  it("builds the docs site in CI, with the build the Docs workflow publishes from", () => {
    const docs = job("docs");
    expect(docs).toContain("needs: changes");
    expect(docs).toContain("if: needs.changes.outputs.docs == 'true'");
    expect(docs).toContain("uses: ./.github/workflows/docs-build.yml");
    expect(docsWorkflow).toContain("uses: ./.github/workflows/docs-build.yml");
  });

  it("lets test pass a skipped docs build only when the pull request does not touch the site", () => {
    // A skipped build is fine only on the word of `changes`; a failed,
    // cancelled or skipped-for-another-reason build fails `test`.
    const test = job("test");
    expect(test).toContain('if [ "${{ needs.docs.result }}" = success ]; then');
    expect(test).toContain(
      'elif [ "${{ needs.changes.result }}" = success ] && [ "${{ needs.changes.outputs.docs }}" = false ] && [ "${{ needs.docs.result }}" = skipped ]; then',
    );
    expect(test).toContain("docs=fail\n");
  });

  it("asks every pull request whether it touches the site, with no path filter", () => {
    expect(workflow).toMatch(/\n {2}pull_request:\n/);
    expect(workflow).not.toMatch(/^\s+paths(-ignore)?:/m);
    const changes = job("changes");
    expect(changes).not.toMatch(/\n {4}if:/);
    expect(changes).toContain('git diff --name-only "$BASE...$HEAD"');
  });

  describe("the pattern of the job changes", () => {
    const pattern = new RegExp(job("changes").match(/grep -qE '([^']+)'/)?.[1] ?? "^$");
    const watched = docsWorkflow
      .slice(docsWorkflow.indexOf("paths:"))
      .split("\n")
      .slice(1)
      .map((line) => line.match(/^\s+- "([^"]+)"$/)?.[1])
      .filter((path) => path !== undefined);

    it("matches every path the Docs workflow publishes from", () => {
      expect(watched.length).toBeGreaterThan(5);
      for (const path of watched) {
        expect(path.replace("**", "src/content/docs/index.mdx")).toMatch(pattern);
      }
    });

    it("matches nothing outside them", () => {
      for (const path of [
        "package.json",
        "src/app/page.tsx",
        "README.md",
        "docs/CHANGELOG.md",
        "website.md",
        ".github/workflows/ci.yml",
        "e2e/website/board.spec.ts",
      ]) {
        expect(path).not.toMatch(pattern);
      }
    });
  });
});

describe(".github/workflows/docs.yml", () => {
  it("builds no pull request itself, so CI's build is the one that counts", () => {
    expect(docsWorkflow).not.toMatch(/\n {2}pull_request:/);
  });

  it("publishes only from main", () => {
    expect(docsWorkflow).toContain("publish: ${{ github.ref == 'refs/heads/main' }}");
    expect(docsWorkflow).toContain("if: github.ref == 'refs/heads/main'");
  });
});

describe(".github/dependabot.yml", () => {
  it("holds TypeScript 7 back for the website, with the reason", () => {
    const website = dependabot.slice(
      dependabot.indexOf("directory: /website"),
      dependabot.indexOf("- package-ecosystem: github-actions"),
    );
    expect(website).toMatch(
      /# @astrojs\/check[^\n]*TypeScript 5 and 6 only[\s\S]*# [^\n]*Try again[^\n]*\n[\s\S]*- dependency-name: typescript\n\s+versions: \[">=7"\]/,
    );
  });
});
