import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import {
  createSessionFor,
  DUMMY_HASH,
  HttpError,
  refuseIfLimited,
  refuseLongPassword,
  takeTries,
  verifyPassword,
} from "@/lib/auth";
import { body, broadcast, json, route, str } from "@/lib/api";
import { acceptInvite } from "@/lib/invites";
import {
  addressOf,
  limiter,
  loginByAddress,
  loginByEmail,
  signupByAddress,
} from "@/lib/rate-limit";

export const POST = route(async (req: Request) => {
  const input = await body<{ email?: string; password?: string; invite?: string }>(req);
  // Capped as sign-up caps it, before it becomes a key the limiter keeps for ten minutes.
  const email = str(typeof input.email === "string" ? input.email : "", "Email", {
    max: 200,
    min: 0,
  }).toLowerCase();
  const password = typeof input.password === "string" ? input.password : "";

  /* Two keys, because an attack comes either way: one address trying many
     accounts, or many addresses trying one. A try is held on both before the
     password is checked, so a burst sent at once is checked no more often
     than slow guesses, and a spent key costs nothing to refuse. A spent
     email shuts its owner out too, so its cap is three addresses' worth:
     a guesser on one or two addresses spends only their own. */
  const byAddress = loginByAddress(addressOf(req.headers));
  const byEmail = loginByEmail(email);
  const tries = await takeTries([byAddress, byEmail]);

  let user: typeof users.$inferSelect | undefined;
  let checked: string;
  try {
    refuseLongPassword(password);
    [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    /* An unknown email is checked against a hash nobody has, so it answers no
       sooner than a wrong password and the time says nothing about the account. */
    const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user?.passwordHash || !ok) {
      tries.failed();
      throw new HttpError(401, "Wrong email or password.");
    }
    checked = user.passwordHash;
  } finally {
    // The password was right, or never checked: the try is given back.
    tries.passed();
  }

  /* The password was right, so the tries this account spent were somebody
     mistyping. The address keeps its count: a stranger guessing at one of
     these accounts must not be forgiven by the owner of another. */
  limiter.clear(byEmail);

  /* Signing in from an invite link joins its project, once the password has
     proved who this is. An invite that does not work signs nobody in, so the
     page can say why and the person is not left signed in somewhere else. */
  const token = typeof input.invite === "string" && input.invite ? input.invite : null;
  /* A refused token is charged to the sign-up key, as the invite page and the
     accept route charge it, so a known password is no way to walk tokens. */
  const key = signupByAddress(addressOf(req.headers));
  if (token) refuseIfLimited(key);
  let joined: string | null = null;
  try {
    joined = token ? await acceptInvite(token, { id: user.id, email }) : null;
  } catch (err) {
    if (err instanceof HttpError) limiter.hit(key);
    throw err;
  }
  if (joined) await broadcast({ projectId: joined, scope: "project" });

  await createSessionFor(user.id, checked);
  return json({
    user: { id: user.id, email, name: user.name, color: user.color, emoji: user.avatarEmoji },
    joined,
  });
});
