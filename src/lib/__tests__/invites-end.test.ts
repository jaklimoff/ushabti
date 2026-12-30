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

  it("New link makes the presser the sender, so the first sender's removal no longer ends it", async () => {
    const { owner, admin, p } = await ownerAndAdmin();
    const theirs = await invite(admin, p.id, "admin");
    const before = (await board(owner, p.id)).invites;

    const again = await api(owner).post(
      `/api/projects/${p.id}/invites/${encodeURIComponent(theirs.email)}`,
      {},
    );
    expect(again.status).toBe(201);
    const answer = await again.json();
    expect(answer).toEqual({
      invite: { email: theirs.email, createdAt: expect.any(String), live: true, role: "admin" },
      link: expect.stringMatching(/\/invite\/ushi_[\w-]{43}$/),
      emailed: false,
    });
    const token = answer.link.split("/invite/")[1];

    // The old link reads as any dead one; the new one opens the project.
    expect(await opens(theirs.token)).toBe(false);
    expect(await opens(token)).toBe(true);
    const read = (await board(owner, p.id)).invites;
    expect(read).toEqual(
      before.map((i: { email: string }) =>
        i.email === theirs.email ? { ...i, invitedBy: owner.id } : i,
      ),
    );

    // The old sender's removal leaves it; the new sender's would end it.
    await ok(api(owner).del(`/api/projects/${p.id}/members/${admin.id}`));
    expect(await opens(token)).toBe(true);
    await ok(api(theirs.guest).post("/api/invites/accept", { token }));
    const joined = (await board(owner, p.id)).members.find(
      (m: { id: string }) => m.id === theirs.guest.id,
    );
    expect(joined.role).toBe("admin");
  });

  it("New link mends an expired invite for 7 days from the press", async () => {
    const { owner, p } = await ownerAndAdmin();
    const sent = await invite(owner, p.id);
    await db
      .update(projectInvites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(and(eq(projectInvites.projectId, p.id), eq(projectInvites.email, sent.email)));
    expect((await board(owner, p.id)).invites[0].live).toBe(false);

    const pressed = Date.now();
    const answer = await ok<{ link: string }>(
      api(owner).post(`/api/projects/${p.id}/invites/${encodeURIComponent(sent.email)}`, {}),
    );
    expect(await opens(answer.link.split("/invite/")[1])).toBe(true);
    const [row] = await db
      .select({ expiresAt: projectInvites.expiresAt })
      .from(projectInvites)
      .where(and(eq(projectInvites.projectId, p.id), eq(projectInvites.email, sent.email)));
    const week = 7 * 24 * 60 * 60 * 1000;
    expect(row.expiresAt!.getTime()).toBeGreaterThanOrEqual(pressed + week - 1000);
    expect(row.expiresAt!.getTime()).toBeLessThanOrEqual(Date.now() + week + 1000);
    expect((await board(owner, p.id)).invites[0].live).toBe(true);
  });

  it("New link is refused to a member and an agent, and a gone invite answers the same for any email", async () => {
    const { owner, admin, p } = await ownerAndAdmin();
    const member = await person("Mo Member");
    await join(p.id, member, "member");
    const sent = await invite(owner, p.id);
    const path = `/api/projects/${p.id}/invites/${encodeURIComponent(sent.email)}`;
    expect((await api(member).post(path, {})).status).toBe(403);
    const helper = await agent(owner, p.id, "Helper");
    expect((await helper.api.post(path, {})).status).toBe(403);
    expect(await opens(sent.token)).toBe(true);

    // Any admin may press it on any invite.
    await ok(api(admin).post(path, {}));

    // A spent invite, and an email that has an account and none, answer alike.
    await ok(api(owner).del(path));
    const gone = await api(owner).post(path, {});
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: "No invite uses that email." });
    const stranger = await api(owner).post(
      `/api/projects/${p.id}/invites/${encodeURIComponent("nobody-here@example.com")}`,
      {},
    );
    expect(stranger.status).toBe(404);
    expect(await stranger.json()).toEqual({ error: "No invite uses that email." });
  });

  it("the board an agent reads still carries no invites", async () => {
    const { owner, p } = await ownerAndAdmin();
    await invite(owner, p.id);
    const helper = await agent(owner, p.id, "Helper");
    const read = await board(helper.caller, p.id);
    expect(read.invites).toEqual([]);
  });
});
