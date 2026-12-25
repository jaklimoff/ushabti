import { humanOnly } from "@/lib/api";
import { requireActor } from "@/lib/auth";
import { isPresence } from "@/lib/events";
import { eventStream, type Sse } from "@/lib/event-stream";
import { followMemberships, type Following } from "@/lib/following";
import { holderOf, stillAllowed } from "@/lib/stream-access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Home's doorbell: one connection for every project the person is a member
 * of, so a person with twenty projects does not hold twenty sockets. It rings
 * with a project id and nothing else, and Home answers by reading itself
 * again.
 *
 * A person only. An agent's token opens one project, and that project has a
 * stream of its own.
 *
 * Who the person is a member of is read again on every ping, so a project
 * they join or leave while Home is open starts or stops ringing within one,
 * and the change itself rings once, because Home draws the list of projects.
 * Presence is not sent: Home draws nobody's open task. The session or token
 * is checked again on every ping too, and the stream closes once it is gone.
 */
export async function GET(req: Request) {
  return eventStream(req, async () => {
    const user = await requireActor();
    humanOnly(user);
    const holder = await holderOf(user);
    let following: Following | null = null;
    const ring = ({ send }: Sse, projectId: string) =>
      send(`event: change\ndata: ${JSON.stringify({ projectId })}\n\n`);
    return {
      async hear(sse) {
        following = followMemberships(user.id, (event) => {
          if (!isPresence(event)) ring(sse, event.projectId);
        });
        await following.follow();
      },
      ping(sse) {
        void stillAllowed(holder)
          .then((ok) => {
            if (!ok) sse.end();
          })
          .catch(() => {
            /* a database that does not answer is not a no; the next ping asks */
          });
        void following
          ?.follow()
          .then((moved) => {
            if (moved && !sse.closed()) ring(sse, moved);
          })
          .catch(() => {
            /* the next ping tries again */
          });
      },
      close() {
        following?.close();
      },
    };
  });
}
