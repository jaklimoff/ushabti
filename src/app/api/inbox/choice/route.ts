import { requireActor } from "@/lib/auth";
import { body, humanOnly, json, route } from "@/lib/api";
import { readInbox, writeInboxChoice } from "@/lib/inbox-read";

export const dynamic = "force-dynamic";

/* What the person's Inbox shows: the kinds, one project and who acted. It is
   written whole on a press, read afresh first, and answered with the first
   page under it, so the page draws what was written. It moves one screen and
   the sidebar's count, so it rings no stream. An agent has no Inbox. */
export const PUT = route(async (req: Request) => {
  const user = await requireActor();
  humanOnly(user);
  await writeInboxChoice(user.id, await body<unknown>(req));
  return json(await readInbox({ id: user.id, name: user.name }));
});
