import { and, eq, isNull, lte, or } from "drizzle-orm";
import { projectInvites, projectMembers, users } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import {
  body,
  broadcast,
  clientIdOf,
  guard,
  json,
  adminOnly,
  route,
  str,
  signedInOnly,
} from "@/lib/api";
import { inviteMail, sendMail } from "@/lib/mail";
import { linkOrigin } from "@/lib/origin";
import { limiter, spendMail } from "@/lib/rate-limit";
import { projectName, withProjectLock } from "@/lib/queries";
import { mintToken } from "@/lib/agents";
import { INVITE_DAYS, INVITE_MS, INVITE_PREFIX } from "@/lib/invite-link";
import { roleChangeRefusal } from "@/lib/roles";

type Ctx = { params: Promise<{ projectId: string }> };

/** An invite makes somebody a member and then this role, so it asks the
    rule a role change asks, and says what that rule says. */
function askRoleRule(actor: string, role: unknown): asserts role is "member" | "admin" {
  const refusal = roleChangeRefusal({
    actor,
    target: "member",
    targetKind: "human",
    next: String(role),
    self: false,
  });
  if (refusal) throw new HttpError(refusal.status, refusal.message);
  // The owner is handed over, never invited.
  if (role !== "member" && role !== "admin") {
    throw new HttpError(400, "An invite is for a member or an admin.");
  }
}

export const POST = route<Ctx>(async (req, ctx) => {
  const { projectId } = await ctx.params;
  const { user: actor, membership } = await guard(projectId);
  adminOnly(actor, membership, "add members");
  signedInOnly(actor);

  const input = await body<{ email?: string; role?: unknown }>(req);
  const email = str(input.email, "Email", { max: 200 }).toLowerCase();
  const role = input.role ?? "member";
  askRoleRule(membership.role, role);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "That email address does not look correct.");
  }

  /* A mailed link starts with the server's own address, whatever the
     request's headers say; the screen shows the same link. Read before the
     write, so an address it refuses leaves no invite without a link. */
  const { origin, mail } = linkOrigin(req);
  const minted = mintToken(INVITE_PREFIX);

  /* Under the project lock, with the sender's role read again inside it. A
     removal ends the sender's invites under the same lock, so an invite sent
     at that moment is either ended by it or refused here: none outlives it. */
  const invite = await withProjectLock(projectId, async (tx) => {
    const [sender] = await tx
      .select({ role: projectMembers.role })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, actor.id)))
      .limit(1);
    if (!sender) throw new HttpError(404, "Project not found.");
    adminOnly(actor, sender, "add members");
    askRoleRule(sender.role, role);

    /* Somebody already here is the one answer that names an account, and the
       asker can already read it on People. */
    const [already] = await tx
      .select({ id: users.id })
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(and(eq(projectMembers.projectId, projectId), eq(users.email, email)))
      .limit(1);
    if (already) throw new HttpError(409, "That person is already a member.");

    /* Every email gets an invite, whether it has an account or not, and the
       answer is the same. Nobody is put in a project without saying yes, and
       the answer never tells whether an email is registered. Whoever opens the
       link joins by signing in as that email, or by signing up with it, even
       through a closed sign-up. The email alone opens nothing. */
    const now = new Date();
    /* A dead invite — old, or made before invites had links — takes the new
       link in its place; a live one is refused. One statement, so two admins
       inviting the same email at once cannot both get a link. */
    const [written] = await tx
      .insert(projectInvites)
      .values({
        projectId,
        email,
        invitedBy: actor.id,
        hash: minted.hash,
        expiresAt: new Date(now.getTime() + INVITE_MS),
        role,
      })
      .onConflictDoUpdate({
        target: [projectInvites.projectId, projectInvites.email],
        set: {
          invitedBy: actor.id,
          createdAt: now,
          hash: minted.hash,
          expiresAt: new Date(now.getTime() + INVITE_MS),
          role,
        },
        setWhere: or(isNull(projectInvites.hash), lte(projectInvites.expiresAt, now)),
      })
      .returning({
        email: projectInvites.email,
        createdAt: projectInvites.createdAt,
        role: projectInvites.role,
      });
    return written;
  });
  if (!invite) throw new HttpError(409, "That email is already invited.");
  await broadcast({ projectId, scope: "project", clientId: clientIdOf(req) });

  const link = `${origin}/invite/${minted.token}`;

  /* The invite is written before anything is sent, so a send that fails or
     hangs takes nothing back: the owner still has the link on screen. */
  const emailed =
    mail &&
    spendMail(limiter, req.headers, actor.id) &&
    (await sendMail(
      inviteMail({
        to: invite.email,
        inviter: actor.name,
        project: await projectName(projectId),
        link,
        days: INVITE_DAYS,
      }),
    ));

  return json(
    {
      invite: {
        email: invite.email,
        createdAt: invite.createdAt.toISOString(),
        live: true,
        role: invite.role,
      },
      link,
      emailed,
    },
    201,
  );
});
