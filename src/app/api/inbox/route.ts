import { requireActor } from "@/lib/auth";
import { humanOnly, json, route } from "@/lib/api";
import { readBefore, readInbox } from "@/lib/inbox-read";

export const dynamic = "force-dynamic";

/* One page of the person's Inbox across every project they are in. An
   agent keeps `/activity`, so its token is refused, as on Home. */
export const GET = route(async (req: Request) => {
  const user = await requireActor();
  humanOnly(user);
  const url = new URL(req.url);
  const before = readBefore(url.searchParams.get("before"), url.searchParams.get("beforeTask"));
  return json(await readInbox({ id: user.id, name: user.name }, before));
});
