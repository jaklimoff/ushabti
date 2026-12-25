import { and, eq, isNull, lte, or } from "drizzle-orm";
import { projectInvites, projectMembers, users } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import { body, guard, adminOnly, route, str, signedInOnly } from "@/lib/api";
import { sendInvite } from "@/lib/invite-send";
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

  return sendInvite({
    req,
    actor,
    projectId,
    what: "add members",
    missing: () => new HttpError(409, "That email is already invited."),
    write: async (tx, link, senderRole) => {
      askRoleRule(senderRole, role);

      /* Somebody already here is the one answer that names an account, and
         the asker can already read it on People. */
      const [already] = await tx
        .select({ id: users.id })
        .from(projectMembers)
        .innerJoin(users, eq(users.id, projectMembers.userId))
        .where(and(eq(projectMembers.projectId, projectId), eq(users.email, email)))
        .limit(1);
      if (already) throw new HttpError(409, "That person is already a member.");

      /* Every email gets an invite, whether it has an account or not, and the
         answer is the same. Nobody is put in a project without saying yes,
         and the answer never tells whether an email is registered. Whoever
         opens the link joins by signing in as that email, or by signing up
         with it, even through a closed sign-up. The email alone opens
         nothing. */
      /* A dead invite — old, or made before invites had links — takes the
         new link in its place; a live one is refused, so a second Add never
         kills a link by accident. New link is the way to replace a live one.
         One statement, so two admins inviting the same email at once cannot
         both get a link. */
      const [written] = await tx
        .insert(projectInvites)
        .values({
          projectId,
          email,
          invitedBy: actor.id,
          hash: link.hash,
          expiresAt: link.expiresAt,
          role,
        })
        .onConflictDoUpdate({
          target: [projectInvites.projectId, projectInvites.email],
          set: {
            invitedBy: actor.id,
            createdAt: link.now,
            hash: link.hash,
            expiresAt: link.expiresAt,
            role,
          },
          setWhere: or(isNull(projectInvites.hash), lte(projectInvites.expiresAt, link.now)),
        })
        .returning({
          email: projectInvites.email,
          createdAt: projectInvites.createdAt,
          role: projectInvites.role,
        });
      return written;
    },
  });
});
