import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `.setmaat/release/unit.sh`, the half of the release check that runs the unit
 * tests in CI's image (USH-559). v0.66.0 was tagged on a commit whose browser
 * tests failed on Linux only. The run itself needs Docker, so it is proved by
 * hand; this holds the parts that must not drift.
 */
const UNIT_SH = path.resolve(process.cwd(), ".setmaat/release/unit.sh");
const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8");

describe(".setmaat/release/unit.sh", () => {
  it("runs in the image the unit job of ci.yml names, read from that file", () => {
    const unit = read(".github/workflows/ci.yml").match(
      /\n {2}unit:\n[\s\S]*?(mcr\.microsoft\.com\/playwright:v[\d.]+-noble)/,
    )?.[1];
    const image = execFileSync("sh", [UNIT_SH, "--image"], { encoding: "utf8" }).trim();
    expect(unit).toBeDefined();
    expect(image).toBe(unit);
    expect(read(".setmaat/release/unit.sh")).not.toMatch(/playwright:v\d/);
  });

  it("fails and says so when Docker does not answer", () => {
    const run = spawnSync("sh", [UNIT_SH], {
      encoding: "utf8",
      env: { ...process.env, DOCKER_HOST: "unix:///nonexistent/docker.sock" },
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Docker is not running");
  });

  it("is run by the release check before the end to end suite", () => {
    const yaml = read(".setmaat/project.yaml");
    const release = yaml.slice(yaml.indexOf("\n  release:\n"));
    const check = release.match(/\n {6}check: (.*)\n/)?.[1];
    expect(check).toBe("sh .setmaat/release/unit.sh && sh .setmaat/e2e.sh");
  });
});
