import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { and, eq, isNotNull } = await import("drizzle-orm");
const { db } = await import("@/db");
const { projectInvites, users } = await import("@/db/schema");
const { acceptInvite, inviteOfToken } = await import("@/lib/invites");
const { INVITE_IS_DEAD } = await import("@/lib/invite-link");
const { agent, api, board, join, ok, person, project } = await import("@/test/route");

/*
 * The invites of somebody who may no longer invite end with that right: a
 * removal, a leave, and an admin made a member each take the open invites
 * they sent in that project, and a link of theirs reads as any dead link.
 */

type Caller = Awaited<ReturnType<typeof person>>;

async function emailOf(who: Caller) {
  const [row] = await db.select({ email: users.email }).from(users).where(eq(users.id, who.id));
  return row.email ?? "";
}

/** An invite to a fresh person, sent by `from`, and the token of its link. */
async function invite(from: Caller, projectId: string, role: "member" | "admin" = "member") {
  const guest = await person("Guest");
  const email = await emailOf(guest);
  const answer = await ok<{ link: string }>(
    api(from).post(`/api/projects/${projectId}/members`, { email, role }),
  );
  return { guest, email, token: answer.link.split("/invite/")[1] };
}

/** Whether the link still opens its project, as the invite page asks. */
async function opens(token: string) {
  return (await inviteOfToken(token)) !== null;
}

async function openSentBy(projectId: string, userId: string) {
  return db
    .select({ email: projectInvites.email })
    .from(projectInvites)
    .where(
      and(
        eq(projectInvites.projectId, projectId),
        eq(projectInvites.invitedBy, userId),
        isNotNull(projectInvites.hash),
      ),
    );
}

async function ownerAndAdmin() {
  const owner = await person("Olga Owner");
  const admin = await person("Ada Admin");
  const p = await project(owner);
  await join(p.id, admin, "admin");
  return { owner, admin, p };
}

describe("the invites of somebody who may no longer invite", () => {
  it("end when an admin is removed, and the link says it does not work any more", async () => {
    const { owner, admin, p } = await ownerAndAdmin();
    const theirs = await invite(admin, p.id, "admin");
    const ownersInvite = await invite(owner, p.id);
    // The same admin in another project keeps the invites they sent there.
    const other = await project(owner);
    await join(other.id, admin, "admin");
    const elsewhere = await invite(admin, other.id);

    const read = await board(owner, p.id);
    expect(read.invites.find((i: { email: string }) => i.email === theirs.email).invitedBy).toBe(
      admin.id,
    );

    await ok(api(owner).del(`/api/projects/${p.id}/members/${admin.id}`));

    expect(await opens(theirs.token)).toBe(false);
    await expect(
      acceptInvite(theirs.token, { id: theirs.guest.id, email: theirs.email }),
    ).rejects.toThrow(INVITE_IS_DEAD);
    const accepted = await api(theirs.guest).post("/api/invites/accept", { token: theirs.token });
    expect(accepted.status).toBe(400);
    expect((await accepted.json()).error).toBe(INVITE_IS_DEAD);

    expect(await opens(ownersInvite.token)).toBe(true);
    expect(await opens(elsewhere.token)).toBe(true);
  });

  it("end when an admin leaves", async () => {
    const { owner, admin, p } = await ownerAndAdmin();
    const theirs = await invite(admin, p.id);
    const ownersInvite = await invite(owner, p.id);

    await ok(api(admin).del(`/api/projects/${p.id}/members/${admin.id}`));

    expect(await opens(theirs.token)).toBe(false);
    expect(await opens(ownersInvite.token)).toBe(true);
  });

  it("end when an admin is made a member", async () => {
    const { owner, admin, p } = await ownerAndAdmin();
    const theirs = await invite(admin, p.id, "admin");
    const ownersInvite = await invite(owner, p.id);

    await ok(api(owner).patch(`/api/projects/${p.id}/members/${admin.id}`, { role: "member" }));

    expect(await opens(theirs.token)).toBe(false);
    expect(await opens(ownersInvite.token)).toBe(true);
    // A member may not invite again either.
    const again = await api(admin).post(`/api/projects/${p.id}/members`, {
      email: "late@example.com",
    });
    expect(again.status).toBe(403);
  });

  it("stay for the old owner after a hand-over, who is an admin after it", async () => {
    const { owner, admin, p } = await ownerAndAdmin();
    const ownersInvite = await invite(owner, p.id, "admin");
    const adminsInvite = await invite(admin, p.id);

    await ok(api(owner).patch(`/api/projects/${p.id}/members/${admin.id}`, { role: "owner" }));

    expect(await opens(ownersInvite.token)).toBe(true);
    expect(await opens(adminsInvite.token)).toBe(true);
    await ok(api(ownersInvite.guest).post("/api/invites/accept", { token: ownersInvite.token }));
  });

  it("an invite sent while its sender is removed leaves no open invite, in either order", async () => {
    for (let round = 0; round < 4; round += 1) {
      const { owner, admin, p } = await ownerAndAdmin();
      const guest = await person("Guest");
      const email = await emailOf(guest);
      const sent = api(admin).post(`/api/projects/${p.id}/members`, { email });
      const removed = api(owner).del(`/api/projects/${p.id}/members/${admin.id}`);
      const [sentRes, removedRes] =
        round % 2 === 0
          ? await Promise.all([sent, removed])
          : (await Promise.all([removed, sent])).reverse();
      expect(removedRes.status).toBe(200);
      expect([201, 403, 404]).toContain(sentRes.status);
      expect(await openSentBy(p.id, admin.id)).toEqual([]);
    }
  });

  it("the board an agent reads still carries no invites", async () => {
    const { owner, p } = await ownerAndAdmin();
    await invite(owner, p.id);
    const helper = await agent(owner, p.id, "Helper");
    const read = await board(helper.caller, p.id);
    expect(read.invites).toEqual([]);
  });
});
