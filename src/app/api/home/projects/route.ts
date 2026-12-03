import { requireActor } from "@/lib/auth";
import { humanOnly, json, route } from "@/lib/api";
import { inboxCount } from "@/lib/inbox-read";
import { listProjectsNow } from "@/lib/queries";

export const dynamic = "force-dynamic";

/* Every project of the person, with who is at work in each, read afresh on
   every request. A page reads it again when its stream rings `elsewhere`. An
   agent's token opens one project and is refused. The Inbox's count rides
   on the same read, one statement more, so the sidebar needs no second one. */
export const GET = route(async () => {
  const user = await requireActor();
  humanOnly(user);
  const [projects, inbox] = await Promise.all([listProjectsNow(user.id), inboxCount(user.id)]);
  return json({ projects, inbox });
});
