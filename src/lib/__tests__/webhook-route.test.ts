import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));
/* A test send is queued and the sender kicked; nothing here may ring a real URL. */
vi.mock("@/lib/webhooks", async (load) => ({
  ...(await load<typeof import("@/lib/webhooks")>()),
  kickSender: () => undefined,
}));

const { db } = await import("@/db");
const { webhookDeliveries, webhooks } = await import("@/db/schema");
const { agent, api, join, ok, person, project } = await import("@/test/route");

type Caller = Awaited<ReturnType<typeof person>>;
type Method = "patch" | "post" | "del" | "get";

/** The four handlers of one webhook, each with what it is sent. */
const HANDLERS: { name: string; method: Method; tail: string; data?: unknown }[] = [
  { name: "PATCH", method: "patch", tail: "", data: { active: false } },
  { name: "POST", method: "post", tail: "", data: {} },
  { name: "DELETE", method: "del", tail: "" },
  { name: "GET count", method: "get", tail: "/count" },
];

function send(who: Caller | null, h: (typeof HANDLERS)[number], path: string) {
  const a = api(who);
  const url = `${path}${h.tail}`;
  if (h.method === "patch") return a.patch(url, h.data);
  if (h.method === "post") return a.post(url, h.data);
  if (h.method === "del") return a.del(url);
  return a.get(url);
}

async function hookOf(owner: Caller, projectId: string) {
  const made = await ok<{ webhook: { id: string }; secret: string }>(
    api(owner).post(`/api/projects/${projectId}/webhooks`, { url: "https://example.com/hook" }),
  );
  return { id: made.webhook.id, secret: made.secret };
}

/** Two projects, each with a webhook, and somebody of every kind on the first. */
async function setting() {
  const owner = await person("Rhea");
  const admin = await person("Ada");
  const member = await person("Moss");
  const p = await project(owner);
  const other = await project(owner);
  await join(p.id, admin, "admin");
  await join(p.id, member, "member");
  const bot = await agent(owner, p.id);
  const hook = await hookOf(owner, p.id);
  const theirs = await hookOf(owner, other.id);
  return { owner, admin, member, bot, p, other, hook, theirs };
}

const stillThere = async (id: string) =>
  (await db.select().from(webhooks).where(eq(webhooks.id, id))).length === 1;

describe.each(HANDLERS)("The webhook route $name", (h) => {
  it("lets an admin in", async () => {
    const s = await setting();
    const res = await send(s.admin, h, `/api/projects/${s.p.id}/webhooks/${s.hook.id}`);
    expect(res.status).toBe(h.name === "POST" ? 202 : 200);
  });

  it("refuses a member and an agent token, and changes nothing", async () => {
    const s = await setting();
    const path = `/api/projects/${s.p.id}/webhooks/${s.hook.id}`;
    expect((await send(s.member, h, path)).status).toBe(403);
    expect((await send(s.bot.caller, h, path)).status).toBe(403);

    const [row] = await db.select().from(webhooks).where(eq(webhooks.id, s.hook.id));
    expect(row).toMatchObject({ active: true, secret: s.hook.secret });
    const queued = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.webhookId, s.hook.id));
    expect(queued).toHaveLength(0);
  });

  it("answers 401 to no session before it answers 404", async () => {
    const s = await setting();
    const real = `/api/projects/${s.p.id}/webhooks/${s.hook.id}`;
    const nowhere = `/api/projects/${s.p.id}/webhooks/00000000-0000-4000-8000-000000000000`;
    const crossed = `/api/projects/${s.p.id}/webhooks/${s.theirs.id}`;
    for (const path of [real, nowhere, crossed]) {
      expect((await send(null, h, path)).status).toBe(401);
    }
    expect(await stillThere(s.hook.id)).toBe(true);
  });

  it("answers 404 to a webhook id of another project, and leaves it alone", async () => {
    const s = await setting();
    const res = await send(s.owner, h, `/api/projects/${s.p.id}/webhooks/${s.theirs.id}`);
    expect(res.status).toBe(404);

    const [row] = await db.select().from(webhooks).where(eq(webhooks.id, s.theirs.id));
    expect(row).toMatchObject({ active: true, secret: s.theirs.secret });
  });
});

describe("Rolling a webhook's secret", () => {
  it("answers the new secret once, and the webhook signs with it from then on", async () => {
    const s = await setting();
    const rolled = await ok<{ secret: string; prefix: string }>(
      api(s.admin).patch(`/api/projects/${s.p.id}/webhooks/${s.hook.id}`, { roll: true }),
    );
    expect(rolled.secret).not.toBe(s.hook.secret);
    expect(rolled.secret.startsWith(rolled.prefix)).toBe(true);

    const [row] = await db.select().from(webhooks).where(eq(webhooks.id, s.hook.id));
    expect(row.secret).toBe(rolled.secret);
    expect(row.prefix).toBe(rolled.prefix);

    // The list shows the new prefix and never the secret.
    const listed = await ok<{ webhooks: { id: string; prefix: string }[] }>(
      api(s.admin).get(`/api/projects/${s.p.id}/webhooks`),
    );
    expect(listed.webhooks.find((w) => w.id === s.hook.id)?.prefix).toBe(rolled.prefix);
    expect(JSON.stringify(listed)).not.toContain(rolled.secret);

    // The other project's webhook kept its own.
    const [theirs] = await db.select().from(webhooks).where(eq(webhooks.id, s.theirs.id));
    expect(theirs.secret).toBe(s.theirs.secret);
  });
});
