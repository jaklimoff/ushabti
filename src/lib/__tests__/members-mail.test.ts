import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The two routes that may email a link, driven with mail off, on and failing.
 *
 * The end-to-end test can run only one half on CI, because the server's
 * environment decides mail and CI starts the server with it on. This runs
 * both: what an answer carries, and that the write is over before the send
 * starts, so a send that fails takes nothing back.
 */
const fake = vi.hoisted(() => {
  /** What happened, in order: the writes and the send share one list. */
  const steps: string[] = [];
  /** The rows each `select … limit` answers, one list per call, in order. */
  let selects: unknown[][] = [];
  const chain = (rows: () => unknown[]) => {
    const builder: Record<string, unknown> = {};
    for (const name of [
      "from",
      "innerJoin",
      "leftJoin",
      "where",
      "limit",
      "values",
      "onConflictDoUpdate",
      "set",
      "returning",
    ]) {
      builder[name] = () => builder;
    }
    builder.then = (ok: (rows: unknown[]) => unknown) => Promise.resolve(rows()).then(ok);
    return builder;
  };
  return {
    steps,
    /** Who calls; the limit test takes a fresh one. */
    actor: "owner-1",
    answer(...lists: unknown[][]) {
      selects = lists;
    },
    db: {
      transaction: async (write: (tx: unknown) => Promise<unknown>) => {
        const out = await write({});
        steps.push("commit");
        return out;
      },
      select: () => chain(() => selects.shift() ?? []),
      insert: () =>
        chain(() => {
          steps.push("insert");
          return [{ email: "new@example.com", createdAt: new Date("2026-09-28T10:00:00Z") }];
        }),
      update: () =>
        chain(() => {
          fake.steps.push("update");
          return [
            {
              email: "new@example.com",
              createdAt: new Date("2026-09-28T10:00:00Z"),
              role: "admin",
            },
          ];
        }),
    },
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: fake.db }));
vi.mock("@/lib/activity", () => ({
  logActivityIn: vi.fn(async () => {
    fake.steps.push("activity");
    return async () => void fake.steps.push("ring");
  }),
}));
vi.mock("@/lib/queries", () => ({
  projectName: vi.fn(async () => "Launch"),
  withProjectLock: (_id: string, work: (tx: unknown) => Promise<unknown>) =>
    fake.db.transaction(() => work(fake.db)),
}));
vi.mock("@/lib/resets", () => ({
  makeResetToken: vi.fn(async () => {
    fake.steps.push("token");
    return "ushr_abc";
  }),
}));
vi.mock("@/lib/mail", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/mail")>();
  return { ...real, sendMail: vi.fn() };
});
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...real,
    guard: vi.fn(async () => ({
      user: { id: fake.actor, name: "Ada Owner", kind: "human" },
      membership: { role: "owner" },
    })),
    broadcast: vi.fn(),
  };
});

const { sendMail } = await import("@/lib/mail");
const invites = await import("@/app/api/projects/[projectId]/members/route");
const resets = await import("@/app/api/projects/[projectId]/members/[userId]/reset/route");
const again = await import("@/app/api/projects/[projectId]/invites/[email]/route");

const PROJECT = "7f1d2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b";
const MEMBER = "1a2b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d";
let caller = 0;
/** Headers the next requests add, such as a forwarded host a proxy let through. */
let extra: Record<string, string> = {};

/** A request from its own address, so the mail limit never joins in. */
function request(path: string, body?: unknown, address?: string) {
  caller += 1;
  return new Request(`http://10.0.0.5:3000${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      host: "board.example.com",
      "x-forwarded-proto": "https",
      "x-forwarded-for": address ?? `192.0.2.${caller}`,
      ...extra,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function invite(address?: string) {
  // The sender is the owner, no account uses the email, and it is not invited yet.
  fake.answer([{ role: "owner" }], [], []);
  const res = await invites.POST(
    request(`/api/projects/${PROJECT}/members`, { email: "new@example.com" }, address),
    {
      params: Promise.resolve({ projectId: PROJECT }),
    },
  );
  return { status: res.status, body: await res.json() };
}

/** New link on the invite of new@example.com. */
async function newLink(address?: string) {
  fake.answer([{ role: "owner" }]);
  const res = await again.POST(
    request(`/api/projects/${PROJECT}/invites/new%40example.com`, undefined, address),
    { params: Promise.resolve({ projectId: PROJECT, email: "new%40example.com" }) },
  );
  return { status: res.status, body: await res.json() };
}

async function reset() {
  fake.answer(
    [{ id: MEMBER, name: "Bo Member", email: "bo@example.com", kind: "human", role: "member" }],
    // With mail off, the member's projects: only this one, under the owner.
    [{ target: "member", actor: "owner" }],
  );
  const res = await resets.POST(request(`/api/projects/${PROJECT}/members/${MEMBER}/reset`), {
    params: Promise.resolve({ projectId: PROJECT, userId: MEMBER }),
  });
  return { status: res.status, body: await res.json() };
}

const send = vi.mocked(sendMail);

beforeEach(() => {
  extra = {};
  fake.steps.length = 0;
  send.mockReset();
  send.mockImplementation(async () => {
    fake.steps.push("send");
    return true;
  });
});
afterEach(() => vi.unstubAllEnvs());

function mail(on: boolean, url = "https://board.example.com/") {
  vi.stubEnv("SMTP_URL", on ? "smtp://127.0.0.1:2525" : "");
  vi.stubEnv("MAIL_FROM", on ? "board@example.com" : "");
  vi.stubEnv("USHABTI_URL", on ? url : "");
}

describe("with no SMTP_URL", () => {
  it("an invite answers its own link, with emailed: false, and sends nothing", async () => {
    mail(false);
    const answer = await invite();
    expect(answer.status).toBe(201);
    expect(answer.body).toEqual({
      invite: { email: "new@example.com", createdAt: "2026-09-28T10:00:00.000Z", live: true },
      link: expect.stringMatching(/^https:\/\/board\.example\.com\/invite\/ushi_[\w-]{43}$/),
      emailed: false,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("a reset link answers as before, with emailed: false, and sends nothing", async () => {
    mail(false);
    const answer = await reset();
    expect(answer.status).toBe(201);
    expect(answer.body).toEqual({
      link: "https://board.example.com/reset/ushr_abc",
      emailed: false,
    });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("with mail off and a forwarded scheme nobody can read", () => {
  it("refuses the invite before it is written, so a retry is not 'already invited'", async () => {
    mail(false);
    extra = { "x-forwarded-proto": "javascript" };
    const refused = await invite();
    expect(refused.status).toBe(400);
    expect(fake.steps).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("with mail on and no USHABTI_URL", () => {
  it("mails nothing and shows the link built from the request, as with mail off", async () => {
    mail(true, "");
    const invited = await invite();
    expect(invited.body.emailed).toBe(false);
    expect(invited.body.link).toMatch(/^https:\/\/board\.example\.com\/invite\/ushi_/);

    const made = await reset();
    expect(made.status).toBe(201);
    expect(made.body).toEqual({ link: "https://board.example.com/reset/ushr_abc", emailed: false });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("with mail on", () => {
  it("a reset mail and an invite mail carry the configured address, whatever x-forwarded-host says", async () => {
    mail(true, "https://tasks.example.org");
    extra = { "x-forwarded-host": "evil.example.net", "x-forwarded-proto": "http" };

    const invited = await invite();
    expect(invited.body.emailed).toBe(true);
    expect(invited.body.link).toMatch(/^https:\/\/tasks\.example\.org\/invite\/ushi_/);
    expect(send.mock.calls[0][0].text).toContain(`\n${invited.body.link}\n`);

    const made = await reset();
    expect(made.body).toEqual({ emailed: true });
    expect(send.mock.calls[1][0].text).toContain("\nhttps://tasks.example.org/reset/ushr_abc\n");
    for (const [letter] of send.mock.calls) expect(letter.text).not.toContain("evil.example");
  });

  it("an invite is written, then emailed with the configured address", async () => {
    mail(true);
    const answer = await invite();
    expect(answer.body.emailed).toBe(true);
    expect(fake.steps).toEqual(["insert", "commit", "send"]);
    const [letter] = send.mock.calls[0];
    expect(letter.to).toBe("new@example.com");
    expect(letter.text).toContain(`\n${answer.body.link}\n`);
    expect(letter.text).toContain("Ada Owner invited you to the project Launch");
  });

  it("a reset link is written, then emailed to the member, and never answered", async () => {
    mail(true);
    const answer = await reset();
    expect(answer.status).toBe(201);
    expect(answer.body).toEqual({ emailed: true });
    expect(JSON.stringify(answer.body)).not.toContain("ushr_");
    expect(fake.steps).toEqual(["token", "activity", "commit", "ring", "send"]);
    const [letter] = send.mock.calls[0];
    expect(letter.to).toBe("bo@example.com");
    expect(letter.text).toContain("\nhttps://board.example.com/reset/ushr_abc\n");
  });

  it("a send that fails answers emailed: false, keeps the invite, and still hides the link", async () => {
    mail(true);
    send.mockImplementation(async () => {
      fake.steps.push("send");
      return false;
    });

    const invited = await invite();
    expect(invited.status).toBe(201);
    expect(invited.body.invite.email).toBe("new@example.com");
    expect(invited.body.emailed).toBe(false);

    const made = await reset();
    expect(made.status).toBe(201);
    expect(made.body).toEqual({ emailed: false });
    expect(fake.steps).toEqual([
      "insert",
      "commit",
      "send",
      "token",
      "activity",
      "commit",
      "ring",
      "send",
    ]);
  });

  it("stops sending after ten from one caller, and still writes the invite", async () => {
    mail(true);
    fake.actor = "owner-limit";
    for (let i = 0; i < 10; i += 1) expect((await invite("203.0.113.77")).body.emailed).toBe(true);
    const refused = await invite("203.0.113.77");
    expect(refused.status).toBe(201);
    expect(refused.body.invite.email).toBe("new@example.com");
    expect(refused.body.emailed).toBe(false);
    expect(send).toHaveBeenCalledTimes(10);
  });
});

describe("New link", () => {
  // A caller of its own, so the limit tests before leave it nothing spent.
  let callers = 0;
  beforeEach(() => {
    callers += 1;
    fake.actor = `owner-new-link-${callers}`;
  });

  it("with mail off answers what an add answers, and sends nothing", async () => {
    mail(false);
    const answer = await newLink();
    expect(answer.status).toBe(201);
    expect(answer.body).toEqual({
      invite: {
        email: "new@example.com",
        createdAt: "2026-09-28T10:00:00.000Z",
        live: true,
        role: "admin",
      },
      link: expect.stringMatching(/^https:\/\/board\.example\.com\/invite\/ushi_[\w-]{43}$/),
      emailed: false,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("with mail on is written, then emailed as an added member's is", async () => {
    mail(true, "https://tasks.example.org");
    const answer = await newLink();
    expect(answer.body.emailed).toBe(true);
    expect(answer.body.link).toMatch(/^https:\/\/tasks\.example\.org\/invite\/ushi_/);
    expect(fake.steps).toEqual(["update", "commit", "send"]);
    const [letter] = send.mock.calls[0];
    expect(letter.to).toBe("new@example.com");
    expect(letter.text).toContain(`\n${answer.body.link}\n`);
    expect(letter.text).toContain("Ada Owner invited you to the project Launch");
  });

  it("a send that fails takes nothing back", async () => {
    mail(true);
    send.mockImplementation(async () => {
      fake.steps.push("send");
      return false;
    });
    const answer = await newLink();
    expect(answer.status).toBe(201);
    expect(answer.body.emailed).toBe(false);
    expect(answer.body.link).toMatch(/\/invite\/ushi_/);
    expect(fake.steps).toEqual(["update", "commit", "send"]);
  });

  it("shares the limit on sends with adding a member", async () => {
    mail(true);
    for (let i = 0; i < 5; i += 1) expect((await invite("203.0.113.88")).body.emailed).toBe(true);
    for (let i = 0; i < 5; i += 1) expect((await newLink("203.0.113.88")).body.emailed).toBe(true);
    const refused = await newLink("203.0.113.88");
    expect(refused.status).toBe(201);
    expect(refused.body.emailed).toBe(false);
    expect(send).toHaveBeenCalledTimes(10);
  });
});
