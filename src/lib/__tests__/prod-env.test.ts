import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { directDatabaseUrl, poolMax } from "@/db/url";
import { gatewayHeaders } from "../gateway";
import { signupIsOpen } from "../signup";
import { trustedProxies, trustedProxiesConfig } from "../trusted-proxies";
import { privateAddressesAllowed } from "../webhook-address";

/**
 * Compose reads `.env` only to fill a `${…}` in the file, so a setting the
 * file does not name never reaches the server. Each one is passed empty when
 * unset, which is why an empty value has to read exactly as a missing one.
 */
const SETTINGS = [
  "USHABTI_SIGNUP",
  "USHABTI_WEBHOOK_PRIVATE",
  "DATABASE_POOL_MAX",
  "DATABASE_DIRECT_URL",
  "USHABTI_GATEWAY_HEADERS",
  "USHABTI_TRUSTED_PROXIES",
];

function appEnvironment(): string {
  const file = readFileSync(new URL("../../../docker-compose.prod.yml", import.meta.url), "utf8");
  const app = file.slice(file.indexOf("\n  app:"));
  return app.slice(app.indexOf("environment:"), app.indexOf("ports:"));
}

describe("docker-compose.prod.yml", () => {
  it.each(SETTINGS)("passes %s from .env to the app, empty when unset", (name) => {
    expect(appEnvironment()).toContain(`${name}: \${${name}:-}`);
  });

  it("keeps files in a volume of their own, and an empty FILES_DIR turns them off", () => {
    const file = readFileSync(new URL("../../../docker-compose.prod.yml", import.meta.url), "utf8");
    // One dash and no colon: empty in .env stays empty.
    expect(appEnvironment()).toContain("FILES_DIR: ${FILES_DIR-/data/files}\n");
    expect(file).toContain("      - files-data:/data/files\n");
    expect(file.slice(file.indexOf("\nvolumes:"))).toContain("\n  files-data:");
    const image = readFileSync(new URL("../../../Dockerfile", import.meta.url), "utf8");
    expect(image).toContain("mkdir -p /data/files && chown node:node /data/files");
    expect(image).not.toMatch(/^ENV.*FILES_DIR/m);
  });

  it("keeps a bounded log for both services", () => {
    const file = readFileSync(new URL("../../../docker-compose.prod.yml", import.meta.url), "utf8");
    expect(file).toMatch(/&logging\n {2}driver: json-file\n {2}options:\n {4}max-size: "10m"/);
    const [db, app] = file.slice(file.indexOf("\n  db:")).split("\n  app:");
    for (const service of [db, app]) expect(service).toContain("\n    logging: *logging\n");
  });
});

describe("an empty setting reads as an unset one", () => {
  it("keeps sign-up open", () => {
    expect(signupIsOpen({ USHABTI_SIGNUP: "" })).toBe(true);
    expect(signupIsOpen({})).toBe(true);
    expect(signupIsOpen({ USHABTI_SIGNUP: "closed" })).toBe(false);
    expect(signupIsOpen({ USHABTI_SIGNUP: "Closed" })).toBe(false);
  });

  it("keeps a private webhook refused", () => {
    expect(privateAddressesAllowed({ USHABTI_WEBHOOK_PRIVATE: "" })).toBe(false);
    expect(privateAddressesAllowed({})).toBe(false);
    expect(privateAddressesAllowed({ USHABTI_WEBHOOK_PRIVATE: "1" })).toBe(true);
  });

  it("keeps the gateway step off", () => {
    expect(gatewayHeaders({ USHABTI_GATEWAY_HEADERS: "" })).toEqual([]);
    expect(gatewayHeaders({})).toEqual([]);
    expect(gatewayHeaders({ USHABTI_GATEWAY_HEADERS: "X-Gate" })).toEqual(["X-Gate"]);
  });

  it("reads the address behind one proxy", () => {
    expect(trustedProxies({ USHABTI_TRUSTED_PROXIES: "" })).toBe(1);
    expect(trustedProxies({})).toBe(1);
    expect(trustedProxies({ USHABTI_TRUSTED_PROXIES: "2" })).toBe(2);
    expect(trustedProxiesConfig({ USHABTI_TRUSTED_PROXIES: "" }).why).toBeNull();
    expect(trustedProxiesConfig({ USHABTI_TRUSTED_PROXIES: " 3 " })).toEqual({
      hops: 3,
      why: null,
    });
  });

  it.each(["0", "-1", "1.5", "two", "1e2", "2,3"])(
    "reads %s as 1, with a sentence to log",
    (value) => {
      const config = trustedProxiesConfig({ USHABTI_TRUSTED_PROXIES: value });
      expect(config.hops).toBe(1);
      expect(config.why).toContain("USHABTI_TRUSTED_PROXIES");
    },
  );

  it("keeps the pool at 12", () => {
    expect(poolMax({ DATABASE_POOL_MAX: "" })).toBe(12);
    expect(poolMax({})).toBe(12);
    expect(poolMax({ DATABASE_POOL_MAX: "5" })).toBe(5);
    expect(poolMax({ DATABASE_POOL_MAX: "0" })).toBe(12);
  });

  it("keeps live updates on DATABASE_URL", () => {
    const url = "postgres://u:p@db:5432/ushabti";
    expect(directDatabaseUrl({ DATABASE_URL: url, DATABASE_DIRECT_URL: "" })).toBe(url);
    expect(directDatabaseUrl({ DATABASE_URL: url })).toBe(url);
  });
});
