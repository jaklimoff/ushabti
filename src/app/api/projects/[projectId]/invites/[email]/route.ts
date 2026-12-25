import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectInvites } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import { broadcast, clientIdOf, guard, json, adminOnly, route, signedInOnly } from "@/lib/api";
import { sendInvite } from "@/lib/invite-send";

type Ctx = { params: Promise<{ projectId: string; email: string }> };

const NO_INVITE = "No invite uses that email.";

function emailOf(raw: string): string {
  try {
    return decodeURIComponent(raw).toLowerCase();
  } catch {
    throw new HttpError(400, "That is not an email address.");
  }
}

/**
 * New link: the invite takes a new link in place of the old, which stops
 * working in the same statement. It keeps its email, its role and its place
 * in the list; whoever pressed becomes its sender, so it ends when they may
 * no longer invite. The answer is the one adding a member gives.
 */
export const POST = route<Ctx>(async (req, ctx) => {
  const { projectId, email: raw } = await ctx.params;
  const { user: actor, membership } = await guard(projectId);
  adminOnly(actor, membership, "make an invite link");
  signedInOnly(actor);
  const email = emailOf(raw);

  return sendInvite({
    req,
    actor,
    projectId,
    what: "make an invite link",
    missing: () => new HttpError(404, NO_INVITE),
    write: async (tx, link) => {
      const [written] = await tx
        .update(projectInvites)
        .set({ invitedBy: actor.id, hash: link.hash, expiresAt: link.expiresAt })
        .where(and(eq(projectInvites.projectId, projectId), eq(projectInvites.email, email)))
        .returning({
          email: projectInvites.email,
          createdAt: projectInvites.createdAt,
          role: projectInvites.role,
        });
      return written;
    },
  });
});

/** Withdraws an invite. The email can no longer sign up through a closed board. */
export const DELETE = route<Ctx>(async (req, ctx) => {
  const { projectId, email: raw } = await ctx.params;
  const { user, membership } = await guard(projectId);
  adminOnly(user, membership, "withdraw an invite");
  signedInOnly(user);
  const email = emailOf(raw);

  const gone = await db
    .delete(projectInvites)
    .where(and(eq(projectInvites.projectId, projectId), eq(projectInvites.email, email)))
    .returning({ email: projectInvites.email });
  if (!gone.length) throw new HttpError(404, NO_INVITE);

  await broadcast({ projectId, scope: "project", clientId: clientIdOf(req) });
  return json({ ok: true });
});
