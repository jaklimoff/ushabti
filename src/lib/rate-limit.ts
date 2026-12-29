/**
 * Slows a guessing attack on sign-in, sign-up and agent tokens.
 *
 * It counts failures and never successes. The people who sign in every morning
 * must never meet it, and a team signing up on its first day would otherwise
 * spend the budget of the address they all share.
 *
 * A password is a try held before it is checked, with `take`: a burst sent at
 * once would otherwise all be checked before the first failure was counted.
 * A held try counts against the cap; a wrong password turns it into a
 * failure and a right one gives it back. A caller that finds the cap full of
 * held tries waits for one of them to end instead of being refused, so
 * people signing in right at once from one address never refuse each other.
 *
 * One thing is counted although it worked: an email the server sends for
 * somebody, because there the success is what a stranger would be after.
 *
 * Everything is in memory. One server is the only deployment today, so a count
 * per process is enough; two processes would each keep a count of their own.
 * Nothing here reads the database, the clock is an argument, and the numbers
 * are not configurable, so a unit test drives the whole rule.
 */

import { callerOf } from "./ip-address";
import { trustedProxies } from "./trusted-proxies";

/** How many failures one key may carry before it is refused. */
export const TRIES = 10;

/** How many failed sign-ins one email may carry: three addresses' worth.
    Refusing an email shuts its owner out too, even with the right password,
    so it must take more than one or two addresses to do it. Each address is
    still held to `TRIES` by its own key. */
export const LOGIN_EMAIL_TRIES = 3 * TRIES;

/** How long one failure is remembered. */
export const WINDOW_MS = 10 * 60 * 1000;

export type Limiter = {
  /** Counts one failure against this key. */
  hit(key: string, now?: number): void;
  /** Whether this key has spent its tries. */
  limited(key: string, now?: number): boolean;
  /** How long until this key has a try again. Zero while it has one. */
  waitMs(key: string, now?: number): number;
  /** Forgets this key. A success on sign-in does this to the email. */
  clear(key: string): void;
  /** Holds one try on each of these keys, when every one of them has room. */
  take(keys: string[], now?: number): Taken;
  /** How many keys are remembered. The test reads it; nothing else does. */
  size(): number;
};

/** A try on a password, held until its check ends. Only the first end counts. */
export type Held = {
  /** The password was wrong: the try becomes a failure on every key. */
  failed(now?: number): void;
  /** The password was right, or was never checked: the try is given back. */
  passed(): void;
};

/** What `take` answers: the try, a wait for the held ones, or a refusal. */
export type Taken = { held: Held } | { busy: Promise<void> } | { refusedMs: number };

/** How many keys one process remembers. A flood of new addresses evicts the oldest. */
export const MAX_KEYS = 10_000;

/** How often the expired keys are swept out, at most. */
export const SWEEP_MS = 60 * 1000;

const LOGIN_EMAIL = "login:email:";

/** How many failures this key may carry. Read off the key, so no caller can
    count one key against two caps. */
export function triesOf(key: string): number {
  return key.startsWith(LOGIN_EMAIL) ? LOGIN_EMAIL_TRIES : TRIES;
}

export function createLimiter(): Limiter {
  /** A key, and the moments it failed: oldest first, at most its cap of them.
      The map's own order is the order the keys were last hit, oldest first. */
  const failures = new Map<string, number[]>();
  /** How many tries each key holds that are being checked now. */
  const held = new Map<string, number>();
  /** Whoever waits for a held try to end. Every end wakes them all to ask again. */
  let waiters: (() => void)[] = [];
  let sweptAt = -Infinity;

  const release = (keys: string[]) => {
    for (const key of keys) {
      const left = (held.get(key) ?? 0) - 1;
      if (left > 0) held.set(key, left);
      else held.delete(key);
    }
    const woken = waiters;
    waiters = [];
    for (const wake of woken) wake();
  };

  const live = (times: number[], now: number) => times.filter((at) => at > now - WINDOW_MS);

  const within = (key: string, now: number) => live(failures.get(key) ?? [], now);

  /* Sweep on write, so an address nobody tried again is forgotten without a
     timer to run, but at most once a minute: a flood of keys must not make
     every hit walk all of them. A stale key read in between is harmless,
     because every read filters by the window. */
  const sweep = (now: number) => {
    if (now - sweptAt < SWEEP_MS) return;
    sweptAt = now;
    for (const [other, times] of failures) {
      const kept = live(times, now);
      if (kept.length) failures.set(other, kept);
      else failures.delete(other);
    }
  };

  const limiter: Limiter = {
    hit(key, now = Date.now()) {
      sweep(now);
      const times = within(key, now);
      times.push(now);
      // Moved to the end, so the first key is always the one hit longest ago.
      failures.delete(key);
      // The count never has to climb above the limit, and this bounds the row.
      failures.set(key, times.slice(-triesOf(key)));
      while (failures.size > MAX_KEYS) {
        const oldest = failures.keys().next().value as string;
        failures.delete(oldest);
      }
    },

    limited(key, now = Date.now()) {
      return within(key, now).length >= triesOf(key);
    },

    waitMs(key, now = Date.now()) {
      const times = within(key, now);
      const tries = triesOf(key);
      if (times.length < tries) return 0;
      // The key has a try again when the oldest of the tries is forgotten.
      return times[times.length - tries] + WINDOW_MS - now;
    },

    clear(key) {
      failures.delete(key);
    },

    take(keys, now = Date.now()) {
      const refusedMs = Math.max(0, ...keys.map((key) => limiter.waitMs(key, now)));
      if (refusedMs > 0) return { refusedMs };
      const full = keys.some(
        (key) => within(key, now).length + (held.get(key) ?? 0) >= triesOf(key),
      );
      if (full) return { busy: new Promise<void>((wake) => void waiters.push(wake)) };
      for (const key of keys) held.set(key, (held.get(key) ?? 0) + 1);
      let ended = false;
      return {
        held: {
          failed(at = Date.now()) {
            if (ended) return;
            ended = true;
            for (const key of keys) limiter.hit(key, at);
            release(keys);
          },
          passed() {
            if (ended) return;
            ended = true;
            release(keys);
          },
        },
      };
    },

    size() {
      return failures.size;
    },
  };
  return limiter;
}

/* The one limiter this process counts in. It lives on globalThis because the
   production build compiles this file twice, into the route chunks and the
   page chunks, and two limiters let ten tries through as twenty. */
const globalForLimiter = globalThis as unknown as { __ushabtiLimiter?: Limiter };
export const limiter =
  globalForLimiter.__ushabtiLimiter ?? (globalForLimiter.__ushabtiLimiter = createLimiter());

/* The keys. They live together so that nothing else invents another. */
export const loginByAddress = (address: string) => `login:ip:${address}`;
export const loginByEmail = (email: string) => `${LOGIN_EMAIL}${email}`;
export const signupByAddress = (address: string) => `signup:ip:${address}`;
export const tokenByAddress = (address: string) => `token:ip:${address}`;
/* A reset link is a long random token, so this counts a stranger walking the
   address space. There is no key for the account: the address is all a dead
   link tells us, and a key per account would say that the account is real. */
export const resetByAddress = (address: string) => `reset:ip:${address}`;
/* A change of password checks the current one, so a stolen session could
   guess it. Counted per person and per address, as a reset is. */
export const passwordByUser = (userId: string) => `password:user:${userId}`;
export const passwordByAddress = (address: string) => `password:ip:${address}`;
/* A send is a try in itself, not a failure: every email the server sends for
   somebody is one they chose the address and the words of. Counted per
   person and per address, so neither a new account nor a new network buys a
   fresh ten. */
export const mailByUser = (userId: string) => `mail:user:${userId}`;
export const mailByAddress = (address: string) => `mail:ip:${address}`;
/* A forgot request is counted every time, whether or not an account uses the
   email, so a limit says nothing about the account. The email is the one the
   caller typed, lowercased, and not an account id for the same reason. */
export const forgotByAddress = (address: string) => `forgot:ip:${address}`;
export const forgotByEmail = (email: string) => `forgot:email:${email}`;
/* A crash report from a signed-in browser is a try in itself: counted per
   person, so a page that throws in a loop writes ten lines, not thousands. */
export const clientErrorsByUser = (userId: string) => `client-error:user:${userId}`;

/**
 * Who is calling.
 *
 * In production Ushabti sits behind a proxy, which says who the client is in
 * `x-forwarded-for`. Next passes a header the caller sent untouched, and a
 * proxy that appends keeps it at the front, so the front is the caller's own
 * word. The address is read from the right instead: `hops` places from the
 * end, which is the value the outermost of our proxies wrote. A header shorter
 * than that has come through fewer proxies than we were told, so its first
 * value is the nearest thing to the client there is. With no proxy Next fills
 * the header in from the socket, one value, so the default of 1 answers both.
 *
 * `callerOf` then turns the value into the caller it counts as, so every key
 * above that takes an address counts a whole IPv6 /64 as one.
 */
export function addressOf(
  headers: { get(name: string): string | null },
  hops: number = trustedProxies(),
): string {
  const values = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (values.length === 0) return "unknown";
  return callerOf(values[Math.max(0, values.length - hops)]);
}

/** What a `Retry-After` header says: whole seconds, never zero. */
export function retryAfterSeconds(ms: number): number {
  return Math.max(1, Math.ceil(ms / 1000));
}

/** What the person reads. It says how long, because "later" helps nobody. */
export function tooManyMessage(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return `Too many tries. Wait ${minutes} ${minutes === 1 ? "minute" : "minutes"} and try again.`;
}

/**
 * Whether this person may make the server send one more email, and spends the
 * try when they may. Refused, nothing is spent: the write still happens and
 * the page shows the link to send by hand, exactly as for a send that failed.
 */
export function spendMail(
  on: Limiter,
  headers: { get(name: string): string | null },
  userId: string,
  now = Date.now(),
): boolean {
  const keys = [mailByUser(userId), mailByAddress(addressOf(headers))];
  if (keys.some((key) => on.limited(key, now))) return false;
  for (const key of keys) on.hit(key, now);
  return true;
}
