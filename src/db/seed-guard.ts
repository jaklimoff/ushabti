/**
 * Says why the demo seed must not run here, or null when it may. The seed
 * adds two accounts with a known password and a fixed agent token, and
 * replaces the demo owner's USH project, so it belongs on a development
 * database only. NODE_ENV is unset when somebody runs it from a laptop at a
 * production URL, so the accounts already there are asked as well.
 */
export const SEED_ANYWAY = "--anyway";

export type SeedAccount = { email: string | null; kind: string };

export function seedRefusal(input: {
  nodeEnv: string | undefined;
  argv: readonly string[];
  accounts: readonly SeedAccount[];
  demoEmails: readonly string[];
}): string | null {
  if (input.nodeEnv === "production") {
    return "The demo seed refuses to run with NODE_ENV=production, because it adds accounts with a known password.";
  }
  if (input.argv.includes(SEED_ANYWAY)) return null;
  const demo = new Set(input.demoEmails.map((e) => e.toLowerCase()));
  const others = input.accounts.filter(
    (a) => a.kind !== "agent" && !demo.has((a.email ?? "").toLowerCase()),
  );
  if (others.length === 0) return null;
  const n = others.length;
  return `The demo seed refuses to run: this database holds ${n} ${n === 1 ? "account" : "accounts"} that ${n === 1 ? "is" : "are"} not the demo's. Run it with ${SEED_ANYWAY} to seed anyway.`;
}
