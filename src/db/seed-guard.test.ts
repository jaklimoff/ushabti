import { describe, expect, it } from "vitest";
import { SEED_ANYWAY, seedRefusal } from "./seed-guard";

const demoEmails = ["demo@ushabti.local", "friend@ushabti.local"];
const demo = [
  { email: "demo@ushabti.local", kind: "human" },
  { email: "friend@ushabti.local", kind: "human" },
];
const agent = { email: "builder@agents.local", kind: "agent" };
const stranger = { email: "ana@example.com", kind: "human" };

describe("seedRefusal", () => {
  it("lets an empty dev database be seeded", () => {
    expect(seedRefusal({ nodeEnv: "development", argv: [], accounts: [], demoEmails })).toBeNull();
    expect(seedRefusal({ nodeEnv: undefined, argv: [], accounts: [], demoEmails })).toBeNull();
  });

  it("lets a database that holds only the demo and its agents be seeded again", () => {
    expect(
      seedRefusal({ nodeEnv: undefined, argv: [], accounts: [...demo, agent], demoEmails }),
    ).toBeNull();
  });

  it("refuses under NODE_ENV=production, even with the flag and no accounts", () => {
    for (const argv of [[], [SEED_ANYWAY]]) {
      expect(seedRefusal({ nodeEnv: "production", argv, accounts: [], demoEmails })).toMatch(
        /NODE_ENV=production/,
      );
    }
  });

  it("refuses when somebody else has an account", () => {
    const said = seedRefusal({
      nodeEnv: undefined,
      argv: [],
      accounts: [...demo, stranger],
      demoEmails,
    });
    expect(said).toMatch(/1 account that is not the demo's/);
    expect(said).toContain(SEED_ANYWAY);
  });

  it("matches the demo emails whatever their case", () => {
    expect(
      seedRefusal({
        nodeEnv: undefined,
        argv: [],
        accounts: [{ email: "Demo@Ushabti.local", kind: "human" }],
        demoEmails,
      }),
    ).toBeNull();
  });

  it("seeds anyway when told to", () => {
    expect(
      seedRefusal({ nodeEnv: undefined, argv: [SEED_ANYWAY], accounts: [stranger], demoEmails }),
    ).toBeNull();
  });
});
