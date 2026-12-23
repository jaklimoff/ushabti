import { beforeEach, describe, expect, it, vi } from "vitest";

/* The password routes, with the database and the session put aside: what is
   under test is the order of the guards and what each answers. scrypt is the
   real one, so the dummy hash is a hash scrypt reads. */

const rows = { current: [] as unknown[] };
const verified: string[] = [];
const hashed: string[] = [];
const resets: string[] = [];
/** The change's writes and the cookie it sets, in order. */
const steps: string[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => undefined,
    set: (name: string) => void steps.push(`cookie ${name}`),
    delete: () => {},
  }),
  headers: async () => new Headers(),
}));
vi.mock("@/db", () => {
  const chain = {
    from: () => chain,
    where: () => chain,
    limit: async () => rows.current,
    set: () => chain,
    returning: async () => [{ id: "u-1" }],
    then: (done: (v: unknown) => unknown) => Promise.resolve(undefined).then(done),
  };
  return {
    db: {
      select: () => chain,
      transaction: async (run: (tx: unknown) => Promise<unknown>) => {
        const out = await run({
          update: () => (steps.push("update"), chain),
          delete: () => (steps.push("delete sessions"), chain),
          insert: () => ({
            values: async (row: { userId: string }) => void steps.push(`insert ${row.userId}`),
          }),
        });
        steps.push("commit");
        return out;
      },
    },
  };
});
vi.mock("@/lib/personal-tokens", () => ({ revokeAllPersonalTokens: async () => {} }));
vi.mock("@/lib/invites", () => ({ acceptInvite: async () => null }));
vi.mock("@/lib/resets", () => ({
  useResetToken: async (_token: string, password: string) => {
    resets.push(password);
    return null;
  },
}));
vi.mock("@/lib/auth", async () => {
  const real = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth");
  return {
    ...real,
    requireUser: async () => ({ id: "u-1", kind: "human" }),
    currentSessionId: async () => "s-1",
    createSession: async () => {},
    createSessionFor: async () => {},
    verifyPassword: async (password: string, stored: string) => {
      verified.push(stored);
      return real.verifyPassword(password, stored);
    },
    hashPassword: async (password: string) => {
      hashed.push(password);
      return real.hashPassword(password);
    },
  };
});

const { DUMMY_HASH, MAX_PASSWORD, hashPassword } = await import("@/lib/auth");
const { limiter } = await import("@/lib/rate-limit");
const password = await import("../password/route");
const login = await import("../login/route");
const register = await import("../register/route");
const reset = await import("../reset/route");

let address = 0;
function post(data: unknown, from = `198.51.100.${(address += 1)}`) {
  return new Request("http://localhost/api/auth/x", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": from },
    body: JSON.stringify(data),
  });
}

const call = (handler: (req: Request, ctx: unknown) => Promise<Response>, req: Request) =>
  handler(req, {});

const long = "x".repeat(MAX_PASSWORD + 1);

beforeEach(() => {
  rows.current = [];
  verified.length = 0;
  hashed.length = 0;
  resets.length = 0;
  steps.length = 0;
  limiter.clear("password:user:u-1");
});

describe("a change of password", () => {
  it("refuses the eleventh wrong guess with 429 and Retry-After, per person", async () => {
    rows.current = [{ passwordHash: await hashPassword("the right one") }];
    for (let i = 0; i < 10; i += 1) {
      const res = await call(password.POST, post({ current: "a guess", next: "new password" }));
      expect(res.status).toBe(403);
    }
    // A new address does not buy the person a fresh ten.
    const res = await call(password.POST, post({ current: "the right one", next: "new password" }));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("counts per address too", async () => {
    rows.current = [{ passwordHash: await hashPassword("the right one") }];
    const from = "203.0.113.50";
    for (let i = 0; i < 10; i += 1) {
      await call(password.POST, post({ current: "a guess", next: "new password" }, from));
      limiter.clear("password:user:u-1");
    }
    const res = await call(
      password.POST,
      post({ current: "the right one", next: "x".repeat(9) }, from),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
  });

  it("changes it when the current one is right", async () => {
    rows.current = [{ passwordHash: await hashPassword("the right one") }];
    hashed.length = 0;
    const res = await call(password.POST, post({ current: "the right one", next: "new password" }));
    expect(res.status).toBe(200);
    expect(hashed).toEqual(["new password"]);
  });

  it("deletes every session, this one too, and sets a new one after the commit", async () => {
    rows.current = [{ passwordHash: await hashPassword("the right one") }];
    const res = await call(password.POST, post({ current: "the right one", next: "new password" }));
    expect(res.status).toBe(200);
    // The delete names the person and keeps no session; the new one is written in the same transaction.
    expect(steps).toEqual([
      "update",
      "delete sessions",
      "insert u-1",
      "commit",
      "cookie ushabti_session",
    ]);
  });

  it("refuses a password over 256 characters before hashing either", async () => {
    rows.current = [{ passwordHash: "scrypt$00$00" }];
    for (const data of [
      { current: long, next: "new password" },
      { current: "the right one", next: long },
    ]) {
      const res = await call(password.POST, post(data));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/at most 256/);
    }
    expect(verified).toEqual([]);
    expect(hashed).toEqual([]);
  });

  it("takes a password of exactly 256 characters", async () => {
    const edge = "y".repeat(MAX_PASSWORD);
    rows.current = [{ passwordHash: await hashPassword(edge) }];
    hashed.length = 0;
    const res = await call(password.POST, post({ current: edge, next: edge }));
    expect(res.status).toBe(200);
  });
});

describe("sign-in", () => {
  it("checks an unknown email against the dummy hash, and answers as for a wrong password", async () => {
    rows.current = [];
    const res = await call(
      login.POST,
      post({ email: "nobody@example.com", password: "whatever1" }),
    );
    expect(res.status).toBe(401);
    expect(verified).toEqual([DUMMY_HASH]);
  });

  it("checks an account with no password against the dummy hash too", async () => {
    rows.current = [{ id: "a-1", email: "agent@example.com", passwordHash: null }];
    const res = await call(login.POST, post({ email: "agent@example.com", password: "whatever1" }));
    expect(res.status).toBe(401);
    expect(verified).toEqual([DUMMY_HASH]);
  });

  it("refuses a password over 256 characters before hashing", async () => {
    const res = await call(login.POST, post({ email: "someone@example.com", password: long }));
    expect(res.status).toBe(400);
    expect(verified).toEqual([]);
  });

  it("refuses an email over 200 characters before it becomes a key", async () => {
    const before = limiter.size();
    const email = `${"e".repeat(200)}@example.com`;
    const res = await call(login.POST, post({ email, password: "whatever1" }));
    expect(res.status).toBe(400);
    expect(limiter.size()).toBe(before);
    expect(verified).toEqual([]);
  });
});

describe("a burst of sign-ins from one address", () => {
  it("checks at most ten of 200 wrong passwords sent at once", async () => {
    rows.current = [
      { id: "u-2", email: "burst@example.com", passwordHash: await hashPassword("right one") },
    ];
    verified.length = 0;
    const from = "203.0.113.70";
    const answers = await Promise.all(
      Array.from({ length: 200 }, () =>
        call(login.POST, post({ email: "burst@example.com", password: "a guess" }, from)),
      ),
    );
    expect(verified.length).toBeLessThanOrEqual(10);
    expect(answers.filter((res) => res.status === 401)).toHaveLength(verified.length);
    expect(answers.filter((res) => res.status === 429)).toHaveLength(200 - verified.length);
  });

  it("lets 20 right sign-ins sent at once all through", async () => {
    rows.current = [
      { id: "u-3", email: "team@example.com", passwordHash: await hashPassword("right one") },
    ];
    const from = "203.0.113.71";
    const answers = await Promise.all(
      Array.from({ length: 20 }, () =>
        call(login.POST, post({ email: "team@example.com", password: "right one" }, from)),
      ),
    );
    expect(answers.map((res) => res.status)).toEqual(Array(20).fill(200));
  });
});

describe("sign-up and reset", () => {
  it("sign-up refuses a password over 256 characters before hashing", async () => {
    const res = await call(
      register.POST,
      post({ email: "new@example.com", name: "New", password: long }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/at most 256/);
    expect(hashed).toEqual([]);
  });

  it("reset refuses a password over 256 characters before it is used", async () => {
    const res = await call(reset.POST, post({ token: "ushr_x", password: long }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/at most 256/);
    expect(resets).toEqual([]);
  });
});
