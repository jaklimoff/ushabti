import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));

/* The command's copy of the rules of a link, opened with the web's own code.
   If the two drift apart, a link the command prints stops working. */

const { db, pool } = await import("@/test/db");
const { passwordResets, personalTokens, sessions, users } = await import("@/db/schema");
const { hashToken } = await import("@/lib/agents");
const { RESET_MS, RESET_PREFIX } = await import("@/lib/reset-link");
const { accountOfToken, makeResetToken, useResetToken } = await import("@/lib/resets");
const script = await import("../../../scripts/reset-password.mjs");

async function person(email: string, passwordHash: string | null = "x") {
  const [row] = await db
    .insert(users)
    .values({ email, name: "Ada Lovelace", passwordHash, color: "#888888" })
    .returning({ id: users.id });
  return row!.id;
}

/* The reader compares the moments in milliseconds, so two links of one
   millisecond would both be the newest. People are slower than that. */
const later = () => new Promise((done) => setTimeout(done, 5));

async function linkOf(email: string) {
  await later();
  const answer = await script.makeResetLink(pool, email);
  if (!answer.made) throw new Error(`no link: ${answer.why}`);
  return answer;
}

describe("node scripts/reset-password.mjs", () => {
  it("keeps the web's prefix and length of a link", () => {
    expect(script.RESET_PREFIX).toBe(RESET_PREFIX);
    expect(script.RESET_MS).toBe(RESET_MS);
  });

  it("stores only the digest, for 24 hours, made by nobody", async () => {
    const id = await person("digest@example.com");
    const { token } = await linkOf("  Digest@Example.COM ");
    expect(token.startsWith(RESET_PREFIX)).toBe(true);
    // 32 random bytes in base64url.
    expect(token.slice(RESET_PREFIX.length)).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const rows = await db.select().from(passwordResets).where(eq(passwordResets.userId, id));
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.hash).toBe(hashToken(token));
    expect(row.madeBy).toBeNull();
    const life = row.expiresAt.getTime() - row.createdAt.getTime();
    expect(Math.abs(life - RESET_MS)).toBeLessThan(5_000);
    expect(await accountOfToken(token)).toBe(id);
  });

  it("opens through the web's own reset, once, and signs the account out everywhere", async () => {
    const id = await person("once@example.com");
    await db
      .insert(sessions)
      .values({ id: "s-once", userId: id, expiresAt: new Date(Date.now() + 60_000) });
    await db
      .insert(personalTokens)
      .values({ userId: id, name: "cli", hash: "h-once", prefix: "p" });
    const { token } = await linkOf("once@example.com");

    expect(await useResetToken(token, "a new password")).toBe(id);
    expect(await useResetToken(token, "another password")).toBeNull();
    expect(await accountOfToken(token)).toBeNull();
    expect(await db.select().from(sessions).where(eq(sessions.userId, id))).toEqual([]);
    const [kept] = await db.select().from(personalTokens).where(eq(personalTokens.userId, id));
    expect(kept!.revokedAt).not.toBeNull();
  });

  it("ends an older link, and a newer one from the web ends its own", async () => {
    const id = await person("newer@example.com");
    const first = await linkOf("newer@example.com");
    const second = await linkOf("newer@example.com");
    expect(await accountOfToken(first.token)).toBeNull();
    expect(await accountOfToken(second.token)).toBe(id);

    await later();
    const web = await makeResetToken(id, null);
    expect(await accountOfToken(second.token)).toBeNull();
    expect(await useResetToken(second.token, "a new password")).toBeNull();

    const third = await linkOf("newer@example.com");
    expect(await accountOfToken(web)).toBeNull();
    expect(await accountOfToken(third.token)).toBe(id);
  });

  it("drops the rows that are spent, as the web does", async () => {
    const id = await person("sweep@example.com");
    const { token } = await linkOf("sweep@example.com");
    await useResetToken(token, "a new password");
    await linkOf("sweep@example.com");
    const rows = await db.select().from(passwordResets).where(eq(passwordResets.userId, id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.usedAt).toBeNull();
  });

  it("names an email nobody uses, an agent and an account with no password, and writes nothing", async () => {
    const before = (await db.select().from(passwordResets)).length;
    expect(await script.makeResetLink(pool, "nobody@example.com")).toEqual({
      made: false,
      why: "no-account",
      email: "nobody@example.com",
    });
    await db
      .insert(users)
      .values({ email: "bot@example.com", name: "Bot", kind: "agent", color: "#888888" });
    expect(await script.makeResetLink(pool, "bot@example.com")).toMatchObject({ why: "agent" });
    await person("nopass@example.com", null);
    expect(await script.makeResetLink(pool, "nopass@example.com")).toMatchObject({
      why: "no-password",
    });
    expect(await script.makeResetLink(pool, "   ")).toEqual({ made: false, why: "no-email" });
    expect((await db.select().from(passwordResets)).length).toBe(before);
  });

  it("starts the link with USHABTI_URL, or with localhost and a word to change it", () => {
    const made = { made: true as const, token: "ushr_t", name: "Ada", email: "ada@example.com" };
    const origin = script.boardOrigin("https://board.example.com/");
    expect(origin).toBe("https://board.example.com");
    const set = script.linkLines(made, origin);
    expect(set).toContain("  https://board.example.com/reset/ushr_t");
    expect(set).toContain("It works once, for 24 hours.");
    expect(set).toContain("The old password works until the link is used.");
    expect(set.join("\n")).not.toContain("localhost");

    expect(script.boardOrigin("board.example.com")).toBeNull();
    expect(script.boardOrigin(undefined)).toBeNull();
    const unset = script.linkLines(made, null).join("\n");
    expect(unset).toContain("http://localhost:3000/reset/ushr_t");
    expect(unset).toContain("put the address of the board in place of http://localhost:3000");
  });
});
