import "server-only";
import { and, eq } from "drizzle-orm";
import { projectMembers } from "@/db/schema";
import { HttpError } from "@/lib/auth";
import { adminOnly, broadcast, clientIdOf, json } from "@/lib/api";
import { inviteMail, sendMail } from "@/lib/mail";
import { linkOrigin } from "@/lib/origin";
import { limiter, spendMail } from "@/lib/rate-limit";
import { projectName, withProjectLock, type Tx } from "@/lib/queries";
import { mintToken } from "@/lib/agents";
import { INVITE_DAYS, INVITE_MS, INVITE_PREFIX } from "@/lib/invite-link";

/** What the writer of an invite puts on its row: the new link's hash and end. */
export type InviteLink = { hash: string; expiresAt: Date; now: Date };

/** The row a writer answers, or nothing when it wrote none. */
export type WrittenInvite = { email: string; createdAt: Date; role: string };

/**
 * Makes an invite link, has `write` put it on a row, and mails it. Adding a
 * member and New link are the same act from here on, so both routes call
 * this and only the statement differs.
 *
 * The write runs under the project lock, with the sender's role read again
 * inside it. A removal ends the sender's invites under the same lock, so an
 * invite sent at that moment is either ended by it or refused here: none
 * outlives it. `missing` is what to answer when `write` wrote nothing.
 */
export async function sendInvite({
  req,
  actor,
  projectId,
  what,
  write,
  missing,
}: {
  req: Request;
  actor: { id: string; name: string; kind: string };
  projectId: string;
  /** The act, as `adminOnly` says it. */
  what: string;
  write: (tx: Tx, link: InviteLink, senderRole: string) => Promise<WrittenInvite | undefined>;
  missing: () => HttpError;
}): Promise<Response> {
  /* A mailed link starts with the server's own address, whatever the
     request's headers say; the screen shows the same link. Read before the
     write, so an address it refuses leaves no invite without a link. */
  const { origin, mail } = linkOrigin(req);
  const minted = mintToken(INVITE_PREFIX);

  const invite = await withProjectLock(projectId, async (tx) => {
    const [sender] = await tx
      .select({ role: projectMembers.role })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, actor.id)))
      .limit(1);
    if (!sender) throw new HttpError(404, "Project not found.");
    adminOnly(actor, sender, what);
    const now = new Date();
    return write(
      tx,
      { hash: minted.hash, expiresAt: new Date(now.getTime() + INVITE_MS), now },
      sender.role,
    );
  });
  if (!invite) throw missing();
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
}
