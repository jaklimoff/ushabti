import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The end to end shards run inside the Playwright image, which carries the
 * browser of one Playwright release. A package one release ahead looks for a
 * browser the image does not hold, and every spec fails with a missing path
 * that names neither version. The gate runs this file alone, and the shards
 * wait for the gate, so a bump that forgets the tag stops here before a shard
 * starts, with both numbers in one line. The job `unit` runs it again with
 * every other unit test.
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

  it("runs the unit tests and the build in the same image, because the component tests need its browser", () => {
    for (const name of ["unit", "gate"]) {
      const tag = job(name).match(/mcr\.microsoft\.com\/playwright:v([\d.]+)-noble/)?.[1];
      if (tag !== installed) {
        throw new Error(
          `ci.yml runs the job ${name} in the Playwright ${tag ?? "(no)"} image, but @playwright/test is ${installed}. Change the image tag to v${installed}-noble.`,
        );
      }
    }
  });

  it("checks the image tag in the gate, before any shard starts", () => {
    expect(job("gate")).toContain("run: npm test -- src/lib/__tests__/ci.test.ts\n");
  });

  it("runs the unit tests beside the gate, with the whole history and a trusted checkout", () => {
    const unit = job("unit");
    expect(unit).not.toMatch(/\n {4}needs:/);
    expect(unit).toContain("run: npm test\n");
    expect(unit).toMatch(/fetch-depth: 0\n/);
    expect(unit).toContain('git config --global --add safe.directory "$GITHUB_WORKSPACE"');
    expect(job("gate")).not.toMatch(/\n {4}needs:/);
  });

  it("starts the unit tests' container with an init process, and ends a hung job after 20 minutes", () => {
    const unit = job("unit");
    expect(unit).toMatch(/\n {4}container:\n(?: {6}[^\n]*\n)* {6}options: --init\n/);
    expect(unit).toMatch(/\n {4}timeout-minutes: 20\n/);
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

  it("checks format, lint, types and the build once, in the gate, and the unit tests once, in unit", () => {
    for (const step of ["format:check", "npm run lint", "npm run typecheck", "npm run build"]) {
      expect(job("gate")).toContain(step);
      expect(job("unit")).not.toContain(step);
      expect(job("e2e")).not.toContain(step);
    }
    expect(job("gate")).not.toContain("run: npm test\n");
    expect(job("e2e")).not.toContain("npm test");
  });

  it("ends with one job named test that passes only when every other job passed", () => {
    const test = job("test");
    expect(test).toContain("needs: [gate, unit, e2e, changes, docs]");
    expect(test).toContain("if: always()");
    expect(test).toContain('"${{ needs.gate.result }}" = success');
    expect(test).toContain('"${{ needs.unit.result }}" = success');
    expect(test).toContain("the unit tests ended ${{ needs.unit.result }}");
    expect(test).toContain('"${{ needs.e2e.result }}" = success');
    expect(test).toContain('[ "$docs" = ok ]');
  });

  describe("the script of the job test", () => {
    const script = job("test")
      .slice(job("test").indexOf("run: |\n") + "run: |\n".length)
      .replace(/^ {10}/gm, "");

    /** Runs the script with these results, as GitHub fills in the expressions. */
    function run(results: Record<string, string>): { ok: boolean; said: string } {
      const filled = script.replace(
        /\$\{\{ needs\.(\w+)\.(result|outputs\.docs) \}\}/g,
        (_, need, what) =>
          what === "result" ? (results[need] ?? "success") : (results.docsOutput ?? "false"),
      );
      try {
        return { ok: true, said: execFileSync("sh", ["-c", filled], { encoding: "utf8" }) };
      } catch (error) {
        return { ok: false, said: String((error as { stdout: string }).stdout) };
      }
    }

    it("passes when every job passed", () => {
      expect(run({ docs: "skipped" }).ok).toBe(true);
    });

    it.each(["failure", "cancelled", "skipped"])(
      "fails when unit ended %s, and says so",
      (result) => {
        const answer = run({ docs: "skipped", unit: result });
        expect(answer.ok).toBe(false);
        expect(answer.said).toContain(`the unit tests ended ${result}`);
      },
    );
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
  it("bumps @playwright/test in a pull request of its own, since the image tag must follow it", () => {
    const root = dependabot.slice(0, dependabot.indexOf("directory: /website"));
    const group = root.slice(root.indexOf("patch-and-minor:"), root.indexOf("ignore:"));
    expect(group).toMatch(/\n\s+patterns: \["\*"\]\n/);
    expect(group).toMatch(/\n\s+exclude-patterns: \["@playwright\/test"\]\n/);
  });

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

/**
 * A tag of an outside action can be moved to new code. Pinned to a commit, it
 * cannot, so a bad release can no longer publish an image under our name.
 */
describe("the rights and the pins of the workflows", () => {
  const read = (name: string) =>
    readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), "utf8");
  const docker = read("docker.yml");

  it("gives ci.yml and the gate of docker.yml only the right to read", () => {
    expect(workflow).toMatch(/\npermissions:\n {2}contents: read\n/);
    const gate = docker.slice(docker.indexOf("\n  gate:\n"), docker.indexOf("\n  build:\n"));
    expect(gate).toMatch(/\n {4}permissions:\n {6}contents: read\n {4}\w/);
  });

  it("pins every outside action to a commit, with its version beside it", () => {
    const outside = ["docker.yml", "cleanup.yml"].flatMap(
      (name) => read(name).match(/uses: (?:docker|peter-evans|dataaxiom)\/[^\n]*/g) ?? [],
    );
    expect(outside.length).toBeGreaterThanOrEqual(11);
    for (const line of outside) {
      expect(line).toMatch(/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
  });

  it("never merges a bump of a GitHub Action by itself", () => {
    const merge = read("dependabot-auto-merge.yml");
    expect(merge).toContain("ECOSYSTEM: ${{ steps.meta.outputs.package-ecosystem }}");
    expect(merge).toMatch(
      /if \[ "\$ECOSYSTEM" = "github_actions" \][\s\S]*?echo "small=false"[\s\S]*?elif \[ "\$held"/,
    );
  });
});
