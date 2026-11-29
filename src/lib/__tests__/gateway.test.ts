import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { gatewayConfig, gatewayHeaders, headerFileLines } from "../gateway";

describe("gatewayConfig", () => {
  it("is off and quiet when unset or empty", () => {
    expect(gatewayConfig({})).toEqual({ on: false, why: null });
    expect(gatewayConfig({ USHABTI_GATEWAY_HEADERS: "  " })).toEqual({ on: false, why: null });
  });

  it("reads names, comma separated", () => {
    expect(
      gatewayConfig({ USHABTI_GATEWAY_HEADERS: " CF-Access-Client-Id , CF-Access-Client-Secret," }),
    ).toEqual({ on: true, names: ["CF-Access-Client-Id", "CF-Access-Client-Secret"] });
  });

  it("ignores a value with a colon, and never repeats it", () => {
    const secret = "CF-Access-Client-Secret: s3cr3t-value";
    const config = gatewayConfig({ USHABTI_GATEWAY_HEADERS: `CF-Access-Client-Id,${secret}` });
    expect(config.on).toBe(false);
    const why = config.on ? "" : (config.why ?? "");
    expect(why).toMatch(/names only/);
    expect(why).not.toContain("s3cr3t");
    expect(gatewayHeaders({ USHABTI_GATEWAY_HEADERS: secret })).toEqual([]);
  });

  it("ignores a name no gateway would ask for", () => {
    expect(gatewayHeaders({ USHABTI_GATEWAY_HEADERS: "X Gate" })).toEqual([]);
    expect(gatewayHeaders({ USHABTI_GATEWAY_HEADERS: "X'Gate" })).toEqual([]);
  });
});

describe("headerFileLines", () => {
  const lines = headerFileLines("tasks.example.com", ["X-Id", "X-Secret"]);
  const run = (home: string) =>
    execFileSync("sh", ["-c", `${lines}\nprintf %s "$USHABTI_HEADERS_FILE"`], {
      env: { ...process.env, HOME: home, USHABTI_HEADERS_FILE: "" },
      encoding: "utf8",
    });

  it("makes the file once, mode 600, with empty values, and exports its path", () => {
    const home = mkdtempSync(path.join(tmpdir(), "gateway-"));
    const file = path.join(home, ".config/ushabti/tasks.example.com.headers");
    expect(run(home)).toBe(file);
    expect(readFileSync(file, "utf8")).toBe("X-Id: \nX-Secret: \n");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("never overwrites a file that is already there", () => {
    const home = mkdtempSync(path.join(tmpdir(), "gateway-"));
    run(home);
    const file = path.join(home, ".config/ushabti/tasks.example.com.headers");
    writeFileSync(file, "X-Id: filled\nX-Secret: filled\n");
    expect(run(home)).toBe(file);
    expect(readFileSync(file, "utf8")).toBe("X-Id: filled\nX-Secret: filled\n");
  });
});
