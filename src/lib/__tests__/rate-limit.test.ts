import { describe, expect, it } from "vitest";
import {
  addressOf,
  createLimiter,
  loginByAddress,
  LOGIN_EMAIL_TRIES,
  loginByEmail,
  MAX_KEYS,
  passwordByAddress,
  passwordByUser,
  resetByAddress,
  retryAfterSeconds,
  signupByAddress,
  SWEEP_MS,
  tokenByAddress,
  TRIES,
  triesOf,
  tooManyMessage,
  WINDOW_MS,
} from "../rate-limit";

/** A moment to count from. The clock is an argument, so no test waits. */
const T0 = Date.UTC(2026, 8, 20, 9, 0, 0);

const MINUTE = 60_000;

function fail(limiter: ReturnType<typeof createLimiter>, key: string, times: number, at: number) {
  for (let i = 0; i < times; i += 1) limiter.hit(key, at);
}

describe("the limiter", () => {
  it("allows the tries and refuses the one after them", () => {
    const limiter = createLimiter();
    fail(limiter, "login:ip:10.0.0.1", TRIES - 1, T0);
    expect(limiter.limited("login:ip:10.0.0.1", T0)).toBe(false);

    limiter.hit("login:ip:10.0.0.1", T0);
    expect(limiter.limited("login:ip:10.0.0.1", T0)).toBe(true);
  });

  it("counts each key on its own", () => {
    const limiter = createLimiter();
    fail(limiter, "signup:ip:10.0.0.9", TRIES, T0);
    expect(limiter.limited("signup:ip:10.0.0.9", T0)).toBe(true);
    expect(limiter.limited("signup:ip:10.0.0.8", T0)).toBe(false);
    expect(limiter.limited("login:ip:10.0.0.1", T0)).toBe(false);
  });

  it("says how long is left, counting from the oldest failure", () => {
    const limiter = createLimiter();
    fail(limiter, "signup:ip:10.0.0.1", TRIES, T0);

    expect(limiter.waitMs("signup:ip:10.0.0.1", T0)).toBe(WINDOW_MS);
    expect(limiter.waitMs("signup:ip:10.0.0.1", T0 + 2 * MINUTE)).toBe(WINDOW_MS - 2 * MINUTE);
    // A key with tries left waits for nothing.
    expect(limiter.waitMs("signup:ip:10.0.0.2", T0)).toBe(0);
  });

  it("forgets a failure once the window has passed", () => {
    const limiter = createLimiter();
    fail(limiter, "token:ip:10.0.0.1", TRIES, T0);
    expect(limiter.limited("token:ip:10.0.0.1", T0 + WINDOW_MS - 1)).toBe(true);
    expect(limiter.limited("token:ip:10.0.0.1", T0 + WINDOW_MS + 1)).toBe(false);
  });

  it("lets the count slide, so ten spread over an hour never trip it", () => {
    const limiter = createLimiter();
    for (let i = 0; i < TRIES * 3; i += 1) limiter.hit("login:ip:10.0.0.1", T0 + i * 5 * MINUTE);
    expect(limiter.limited("login:ip:10.0.0.1", T0 + TRIES * 3 * 5 * MINUTE)).toBe(false);
  });

  it("drops an old key on the next write, so memory does not grow", () => {
    const limiter = createLimiter();
    fail(limiter, "login:ip:10.0.0.1", TRIES, T0);
    expect(limiter.size()).toBe(1);

    // Nothing runs on a timer: the sweep happens the next time anything writes.
    limiter.hit("login:ip:10.0.0.2", T0 + WINDOW_MS + 1);
    expect(limiter.size()).toBe(1);
    expect(limiter.limited("login:ip:10.0.0.1", T0 + WINDOW_MS + 1)).toBe(false);
  });

  it("sweeps at most once a minute, not on every hit", () => {
    const limiter = createLimiter();
    limiter.hit("a", T0);
    // A sweep runs here; "a" is still live.
    limiter.hit("z", T0 + WINDOW_MS - 30_000);
    // "a" has expired, but the last sweep was 31 seconds ago, so none runs.
    limiter.hit("b", T0 + WINDOW_MS + 1);
    expect(limiter.size()).toBe(3);
    expect(limiter.limited("a", T0 + WINDOW_MS + 1)).toBe(false);
    // A minute after the last sweep the next hit sweeps "a" away.
    limiter.hit("c", T0 + WINDOW_MS - 30_000 + SWEEP_MS);
    expect(limiter.size()).toBe(3);
  });

  it("holds at most MAX_KEYS keys and lets go of the one hit longest ago", () => {
    const limiter = createLimiter();
    fail(limiter, "k0", TRIES, T0);
    fail(limiter, "k1", TRIES, T0);
    for (let i = 2; i < MAX_KEYS; i += 1) limiter.hit(`k${i}`, T0);
    expect(limiter.size()).toBe(MAX_KEYS);

    // Hit again, k0 is the newest; k1 is now the oldest.
    limiter.hit("k0", T0);
    limiter.hit("one more", T0);
    expect(limiter.size()).toBe(MAX_KEYS);
    expect(limiter.limited("k0", T0)).toBe(true);
    expect(limiter.limited("k1", T0)).toBe(false);
  });

  it("keeps at most one row of tries for a key that is being hammered", () => {
    const limiter = createLimiter();
    fail(limiter, "login:ip:10.0.0.1", TRIES * 5, T0);
    expect(limiter.limited("login:ip:10.0.0.1", T0)).toBe(true);
    expect(limiter.waitMs("login:ip:10.0.0.1", T0)).toBe(WINDOW_MS);
  });

  it("forgets a key that is cleared, which is what a good password does", () => {
    const limiter = createLimiter();
    fail(limiter, "login:email:ada@example.com", TRIES, T0);
    limiter.clear("login:email:ada@example.com");
    expect(limiter.limited("login:email:ada@example.com", T0)).toBe(false);
    expect(limiter.size()).toBe(0);
  });
});

describe("a try held while a password is checked", () => {
  const key = "login:ip:10.0.0.9";

  it("counts against the cap, so a burst holds no more tries than the cap", () => {
    const limiter = createLimiter();
    const taken = Array.from({ length: 200 }, () => limiter.take([key], T0));
    expect(taken.filter((t) => "held" in t)).toHaveLength(TRIES);
    expect(taken.filter((t) => "busy" in t)).toHaveLength(200 - TRIES);
  });

  it("becomes a failure when wrong, and the cap then refuses", async () => {
    const limiter = createLimiter();
    const held = Array.from({ length: TRIES }, () => limiter.take([key], T0));
    const waiting = limiter.take([key], T0);
    if (!("busy" in waiting)) throw new Error("expected a wait");
    for (const t of held) if ("held" in t) t.held.failed(T0);
    await waiting.busy;
    expect(limiter.take([key], T0)).toEqual({ refusedMs: WINDOW_MS });
  });

  it("is given back when right, so a wait gets its turn", async () => {
    const limiter = createLimiter();
    const held = Array.from({ length: TRIES }, () => limiter.take([key], T0));
    const waiting = limiter.take([key], T0);
    if (!("busy" in waiting)) throw new Error("expected a wait");
    const first = held[0];
    if ("held" in first) first.held.passed();
    await waiting.busy;
    expect("held" in limiter.take([key], T0)).toBe(true);
    expect(limiter.size()).toBe(0);
  });

  it("ends once: a pass after a failure gives nothing back twice", () => {
    const limiter = createLimiter();
    const taken = limiter.take([key], T0);
    if (!("held" in taken)) throw new Error("expected a try");
    taken.held.failed(T0);
    taken.held.passed();
    for (let i = 0; i < TRIES - 1; i += 1) expect("held" in limiter.take([key], T0)).toBe(true);
    expect("busy" in limiter.take([key], T0)).toBe(true);
  });

  it("holds every key or none", () => {
    const limiter = createLimiter();
    const other = "login:email:ada@example.com";
    fail(limiter, key, TRIES, T0);
    expect("refusedMs" in limiter.take([other, key], T0)).toBe(true);
    for (let i = 0; i < LOGIN_EMAIL_TRIES; i += 1) {
      expect("held" in limiter.take([other], T0)).toBe(true);
    }
  });
});

describe("the cap of sign-in by email", () => {
  const email = loginByEmail("ada@example.com");

  it("is three addresses' worth, and every other key keeps ten", () => {
    expect(LOGIN_EMAIL_TRIES).toBe(30);
    expect(triesOf(email)).toBe(LOGIN_EMAIL_TRIES);
    for (const key of [
      loginByAddress("10.0.0.1"),
      signupByAddress("10.0.0.1"),
      tokenByAddress("10.0.0.1"),
      resetByAddress("10.0.0.1"),
      passwordByUser("u1"),
      passwordByAddress("10.0.0.1"),
    ])
      expect(triesOf(key)).toBe(TRIES);
  });

  it("is not spent by one or two addresses' worth of failures", () => {
    const limiter = createLimiter();
    fail(limiter, email, 2 * TRIES, T0);
    expect(limiter.limited(email, T0)).toBe(false);
    expect(limiter.waitMs(email, T0)).toBe(0);
  });

  it("refuses the try after thirty, and waits for the oldest of them", () => {
    const limiter = createLimiter();
    fail(limiter, email, LOGIN_EMAIL_TRIES - 1, T0);
    expect(limiter.limited(email, T0 + MINUTE)).toBe(false);
    limiter.hit(email, T0 + MINUTE);
    expect(limiter.limited(email, T0 + MINUTE)).toBe(true);
    expect(limiter.waitMs(email, T0 + MINUTE)).toBe(WINDOW_MS - MINUTE);
  });

  it("keeps thirty in its row when it is hammered, not ten", () => {
    const limiter = createLimiter();
    fail(limiter, email, LOGIN_EMAIL_TRIES * 2, T0);
    expect(limiter.limited(email, T0)).toBe(true);
    expect(limiter.waitMs(email, T0)).toBe(WINDOW_MS);
  });
});

describe("what the caller is told", () => {
  it("rounds the wait up to whole minutes and says one of them properly", () => {
    expect(tooManyMessage(10 * MINUTE)).toBe("Too many tries. Wait 10 minutes and try again.");
    expect(tooManyMessage(7 * MINUTE + 1)).toBe("Too many tries. Wait 8 minutes and try again.");
    expect(tooManyMessage(20_000)).toBe("Too many tries. Wait 1 minute and try again.");
    expect(tooManyMessage(0)).toBe("Too many tries. Wait 1 minute and try again.");
  });

  it("rounds Retry-After up to whole seconds and never says zero", () => {
    expect(retryAfterSeconds(10 * MINUTE)).toBe(600);
    expect(retryAfterSeconds(1_400)).toBe(2);
    expect(retryAfterSeconds(0)).toBe(1);
  });
});

describe("the keys", () => {
  it("keeps the seven apart, so one attack never spends another's budget", () => {
    const address = "203.0.113.7";
    const keys = [
      loginByAddress(address),
      loginByEmail(address),
      signupByAddress(address),
      tokenByAddress(address),
      resetByAddress(address),
      passwordByAddress(address),
      passwordByUser(address),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("names a dead reset link by the address it came from", () => {
    // A key per account would itself say that the account is real.
    expect(resetByAddress("203.0.113.7")).toBe("reset:ip:203.0.113.7");
    expect(resetByAddress("unknown")).toBe("reset:ip:unknown");
  });
});

describe("the address", () => {
  const headers = (value: string | null) => ({ get: () => value });

  it("takes the one value a proxy that replaces the header wrote", () => {
    expect(addressOf(headers("203.0.113.7"))).toBe("203.0.113.7");
    expect(addressOf(headers("203.0.113.7"), 1)).toBe("203.0.113.7");
  });

  it("takes the value our proxy appended, never the one the caller made up", () => {
    // nginx with $proxy_add_x_forwarded_for keeps the caller's header in front.
    expect(addressOf(headers("198.51.100.1, 203.0.113.7"))).toBe("203.0.113.7");
    expect(addressOf(headers("198.51.100.2, 203.0.113.7"))).toBe("203.0.113.7");
    expect(addressOf(headers("10.0.0.1, 198.51.100.1, 203.0.113.7"))).toBe("203.0.113.7");
    expect(addressOf(headers("198.51.100.1,, 203.0.113.7"))).toBe("203.0.113.7");
  });

  it("gives a made-up first address no fresh ten tries behind an appending proxy", () => {
    const limits = createLimiter();
    for (let i = 0; i < TRIES; i++) {
      const key = loginByAddress(addressOf(headers(`198.51.100.${i}, 203.0.113.7`)));
      limits.hit(key, T0);
    }
    const fresh = loginByAddress(addressOf(headers("198.51.100.99, 203.0.113.7")));
    expect(limits.limited(fresh, T0)).toBe(true);
  });

  it("counts one place further left for each proxy more", () => {
    // The caller, the outer proxy, the inner proxy: the inner one wrote the last value.
    expect(addressOf(headers("198.51.100.1, 203.0.113.7, 10.0.0.2"), 2)).toBe("203.0.113.7");
    expect(addressOf(headers("203.0.113.7, 10.0.0.2"), 2)).toBe("203.0.113.7");
    expect(addressOf(headers("198.51.100.1, 203.0.113.7, 10.0.0.2"), 3)).toBe("198.51.100.1");
  });

  it("takes the first value when the header is shorter than the proxies", () => {
    expect(addressOf(headers("203.0.113.7"), 2)).toBe("203.0.113.7");
    expect(addressOf(headers("203.0.113.7, 10.0.0.2"), 3)).toBe("203.0.113.7");
  });

  it("refuses the eleventh wrong password from eleven addresses of one IPv6 /64", () => {
    const limits = createLimiter();
    const from = (i: number) => loginByAddress(addressOf(headers(`2001:db8:1:2:${i}::${i}`)));
    for (let i = 1; i <= TRIES; i++) {
      expect(limits.limited(from(i), T0)).toBe(false);
      limits.hit(from(i), T0);
    }
    expect(limits.limited(from(11), T0)).toBe(true);
  });

  it("keeps two IPv6 /64 networks apart", () => {
    const limits = createLimiter();
    const one = loginByAddress(addressOf(headers("2001:db8:1:2::1")));
    const other = loginByAddress(addressOf(headers("2001:db8:1:3::1")));
    fail(limits, one, TRIES, T0);
    expect(limits.limited(one, T0)).toBe(true);
    expect(limits.limited(other, T0)).toBe(false);
  });

  it("reads one IPv4 address the same however it is written", () => {
    for (const written of [
      "203.0.113.5",
      "203.0.113.5:4711",
      "::ffff:203.0.113.5",
      "::FFFF:cb00:7105",
      "[::ffff:203.0.113.5]:443",
      "::ffff:203.0.113.5:4711",
    ])
      expect(addressOf(headers(written)), written).toBe("203.0.113.5");
    expect(addressOf(headers("203.0.113.6"))).toBe("203.0.113.6");
  });

  it("reads one IPv6 network the same with a port, brackets, a zone or zeros", () => {
    const caller = addressOf(headers("2001:db8::1"));
    for (const written of [
      "[2001:db8::1]:443",
      "[2001:db8::1]",
      "2001:DB8::1",
      "2001:db8::1%eth0",
      "2001:0db8:0000:0000:0000:0000:0000:0001",
      "2001:db8:0:0:0:0:0:1:4711",
    ])
      expect(addressOf(headers(written)), written).toBe(caller);
  });

  it("leaves a value that is no address as it is", () => {
    for (const value of ["unknown", "proxy-a:80", "203.0.113.500", "[nobody]:1", "1:2:3"])
      expect(addressOf(headers(value))).toBe(value);
  });

  it("answers something rather than nothing when the header is missing", () => {
    // One bucket for the unknown is right: it slows them and blames nobody.
    expect(addressOf(headers(null))).toBe("unknown");
    expect(addressOf(headers("  "))).toBe("unknown");
  });
});
