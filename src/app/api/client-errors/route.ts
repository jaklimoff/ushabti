import { refuseIfLimited, requireActor, requireUser } from "@/lib/auth";
import { body, humanOnly, route } from "@/lib/api";
import { CLIENT_ERROR_LIMITS } from "@/lib/client-error";
import { log } from "@/lib/log";
import { loggablePath } from "@/lib/log-path";
import { clientErrorsByUser, limiter } from "@/lib/rate-limit";
import { requestId } from "@/lib/via";

/**
 * What a crash in a signed-in browser leaves in the server log, so the page's
 * "look at the server log" holds for it too. Only a person: an agent has no
 * browser to crash. The line names the user by id and never by email, and
 * carries only the fields the reporter sends, each cut to its length.
 */
export const POST = route(async (req: Request) => {
  humanOnly(await requireActor());
  const user = await requireUser();
  const key = clientErrorsByUser(user.id);
  refuseIfLimited(key);
  /* Every report is a try, so a page stuck in a loop of throws costs ten
     lines and no more. */
  limiter.hit(key);
  const input = await body(req);
  const fields: Record<string, string> = {};
  for (const [name, max] of Object.entries(CLIENT_ERROR_LIMITS)) {
    const value = (input as Record<string, unknown> | null)?.[name];
    if (typeof value === "string" && value) fields[name] = value.slice(0, max);
  }
  /* A browser of an older release still sends the token itself. */
  if (fields.path) fields.path = loggablePath(fields.path);
  log("error", "client", { id: requestId(), user: user.id, ...fields });
  return new Response(null, { status: 204 });
});
