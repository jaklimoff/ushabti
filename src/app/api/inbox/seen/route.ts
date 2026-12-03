import { requireActor } from "@/lib/auth";
import { body, humanOnly, json, route } from "@/lib/api";
import { moveInboxCursor } from "@/lib/inbox-read";

export const dynamic = "force-dynamic";

/* Moves the person's cursor to the newest line their Inbox drew. It moves one
   screen, so it writes no line of the feed and rings no stream. */
export const POST = route(async (req: Request) => {
  const user = await requireActor();
  humanOnly(user);
  const input = await body<{ at?: unknown }>(req);
  const at = typeof input.at === "string" ? input.at : "";
  return json({ seenAt: await moveInboxCursor(user.id, at) });
});
