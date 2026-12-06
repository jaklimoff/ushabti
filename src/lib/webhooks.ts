import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "@/db";
import { projects, tasks, webhookDeliveries, webhooks } from "@/db/schema";
import { mintToken } from "./agents";
import { privateAddressesAllowed, refuseAddress } from "./webhook-address";
import { PrivateAddressError, postWebhook } from "./webhook-post";
import { HttpError } from "./auth";
import { readId, str } from "./api";
import {
  deliveryHeaders,
  KEEP_DELIVERIES,
  MAX_TRIES,
  nextTryAfter,
  readKinds,
  rings,
  SEND_TIMEOUT_MS,
} from "./webhook-delivery";
import type {
  WebhookDeliveryDTO,
  WebhookDeliveryState,
  WebhookDTO,
  WebhookKind,
  WebhookPayload,
} from "./types";
import { log } from "./log";
import { LOOK_EVERY_MS } from "./ask-sender";

/**
 * The webhooks of a project, and the sender that rings them.
 *
 * The shape of one delivery — its body, its signature and its retry schedule
 * — is in `webhook-delivery.ts`, which reads neither the database nor the
 * clock. This module is the table and the network.
 */

/** A webhook secret says what it is, as an agent token and a reset link do. */
export const WEBHOOK_SECRET_PREFIX = "ushs_";

/** How many due deliveries one pass of the sender takes at a time. */
const BATCH = 20;

/** How many passes one drain makes before it leaves the rest to the next. */
const MAX_PASSES = 20;

/**
 * How many deliveries of a batch are in flight at once.
 *
 * One at a time, twenty shut ports at five seconds each held every project's
 * queue for a hundred seconds, and a **Send a test** on another board waited
 * behind them. Four is enough to stop that, and it is four rather than more
 * because every lane holds a database connection for the answer it writes:
 * the pool is twelve, and a person clicking on the board needs what is left.
 * The drain waits on endpoints, not on the database, so wider lanes buy
 * little and cost the board a connection each.
 */
const SEND_AT_ONCE = 4;

export type MintedSecret = { secret: string; prefix: string };

export function mintSecret(): MintedSecret {
  const minted = mintToken(WEBHOOK_SECRET_PREFIX);
  return { secret: minted.token, prefix: minted.prefix };
}

/* ------------------------------------------------------------------ */
/* Queueing                                                            */
/* ------------------------------------------------------------------ */

/** One feed line, as `logActivityIn` has just written it. */
export type Rung = {
  projectId: string;
  taskId: string | null;
  kind: string;
  at: Date;
  /**
   * The one change these lines belong to, or null: an import, or a ship.
   *
   * An import writes one line on the project and one on every task it made,
   * and a ship one on every task it archived or moved. That is one change, so
   * it is one doorbell: the lines that share this are folded below and ring
   * once. Without it a board of two thousand cards would post two thousand
   * and one deliveries to every receiver, which is a denial of service
   * dressed as an event.
   */
  batchId?: string | null;
};

/**
 * One line per import or ship, and every other line as it came.
 *
 * The line kept is the one about the project, because that is the one that
 * carries the counts in the feed; a receiver reads `/activity` after it, as
 * it does for every other ring. The doorbell says what changed and where,
 * never what, so one ring for one import loses nothing.
 *
 * It folds what one webhook rings for, after its kinds are applied. A ship
 * writes archive lines and value lines, and a webhook that listens only to
 * `value` must still hear the one ring the ship owes it.
 */
export function foldBatches(rung: Rung[]): Rung[] {
  const kept = new Map<string, Rung>();
  for (const line of rung) {
    if (!line.batchId) continue;
    const held = kept.get(line.batchId);
    /* The line about the project wins; the first line of the batch stands in
       until it arrives, so a fold never answers nothing. */
    if (!held || (held.taskId !== null && line.taskId === null)) kept.set(line.batchId, line);
  }

  const done = new Set<string>();
  const out: Rung[] = [];
  for (const line of rung) {
    if (!line.batchId) {
      out.push(line);
      continue;
    }
    if (done.has(line.batchId)) continue;
    done.add(line.batchId);
    out.push(kept.get(line.batchId) ?? line);
  }
  return out;
}

/**
 * Writes one queued delivery for every webhook these feed lines ring.
 *
 * It is called by the ring of `logActivityIn` after the activity row is in, and it touches
 * no network at all: a dead endpoint costs this project one INSERT and
 * nothing else. A project with no webhook pays one indexed read that answers
 * nothing, which is the common case and has to stay cheap.
 */
export async function queueWebhooks(rung: Rung[]): Promise<void> {
  const byProject = new Map<string, Rung[]>();
  for (const line of rung) {
    const list = byProject.get(line.projectId) ?? [];
    list.push(line);
    byProject.set(line.projectId, list);
  }
  for (const [projectId, lines] of byProject) await queueForProject(projectId, lines);
}

async function queueForProject(projectId: string, rung: Rung[]): Promise<void> {
  const hooks = await db
    .select({
      id: webhooks.id,
      kinds: webhooks.kinds,
      projectKey: projects.key,
    })
    .from(webhooks)
    .innerJoin(projects, eq(projects.id, webhooks.projectId))
    .where(and(eq(webhooks.projectId, projectId), eq(webhooks.active, true)));

  if (hooks.length === 0) return;

  /* A key is the project's prefix and the task's number, and neither is on
     the activity row. One read answers for every line of this call. */
  const taskIds = [...new Set(rung.map((r) => r.taskId).filter((id): id is string => id !== null))];
  const numbers = new Map<string, number>();
  if (taskIds.length) {
    const rows = await db
      .select({ id: tasks.id, number: tasks.number })
      .from(tasks)
      .where(inArray(tasks.id, taskIds));
    for (const row of rows) numbers.set(row.id, row.number);
  }

  const now = new Date();
  const rows: (typeof webhookDeliveries.$inferInsert)[] = [];

  for (const hook of hooks) {
    const kinds = readKinds(hook.kinds);
    for (const line of foldBatches(rung.filter((l) => rings(kinds, l.kind)))) {
      const number = line.taskId === null ? undefined : numbers.get(line.taskId);
      const id = randomUUID();
      const payload: WebhookPayload = {
        delivery: id,
        projectId,
        projectKey: hook.projectKey,
        kind: line.kind,
        taskId: line.taskId,
        taskKey: number === undefined ? null : `${hook.projectKey}-${number}`,
        at: line.at.toISOString(),
      };
      /* Due now. The first try is immediate; the gaps are for the retries. */
      rows.push({ id, webhookId: hook.id, body: payload, nextTryAt: now });
    }
  }

  if (rows.length === 0) return;
  await db.insert(webhookDeliveries).values(rows);
  await sweepDeliveries([...new Set(rows.map((r) => r.webhookId))]);
}

/**
 * Keeps the newest deliveries of a webhook and drops the rest.
 *
 * On the write, with no timer, exactly as a new reset link drops the spent
 * links of that account: one row arrives per ring, and nothing ever took one
 * away. A delivery that still has a try left is never swept, however old it
 * is — the sweep is for the record, not for the queue.
 *
 * One statement for every webhook that rang, because this is on the write. A
 * SELECT and a DELETE each cost the writer two round-trips per webhook, so a
 * project with five webhooks paid ten of them for housekeeping. The window
 * numbers each webhook's deliveries newest first, and everything past the
 * twentieth goes.
 *
 * The webhooks are named twice on purpose. The subquery alone leaves the
 * outer half of the statement asking about every row in the table, and the
 * planner reads that as a sequential scan of all of them: the same rule said
 * twice takes it back to the index this webhook's deliveries are on.
 */
async function sweepDeliveries(hookIds: string[]): Promise<void> {
  if (hookIds.length === 0) return;

  await db.execute(sql`
    delete from ${webhookDeliveries}
    using (
      select id,
             row_number() over (partition by webhook_id order by created_at desc) as place
      from ${webhookDeliveries}
      where ${inArray(webhookDeliveries.webhookId, hookIds)}
    ) as ranked
    where ${webhookDeliveries.id} = ranked.id
      and ${inArray(webhookDeliveries.webhookId, hookIds)}
      and ranked.place > ${KEEP_DELIVERIES}
      and ${webhookDeliveries.nextTryAt} is null
  `);
}

/** Queues one delivery by hand, for **Send a test**. */
export async function queueTest(webhookId: string): Promise<void> {
  const [hook] = await db
    .select({ id: webhooks.id, projectId: webhooks.projectId, projectKey: projects.key })
    .from(webhooks)
    .innerJoin(projects, eq(projects.id, webhooks.projectId))
    .where(eq(webhooks.id, webhookId))
    .limit(1);
  if (!hook) return;

  const id = randomUUID();
  const payload: WebhookPayload = {
    delivery: id,
    projectId: hook.projectId,
    projectKey: hook.projectKey,
    /* Its own word, so a receiver can answer a test without reading the feed
       for a line that was never written. */
    kind: "test",
    taskId: null,
    taskKey: null,
    at: new Date().toISOString(),
  };
  await db
    .insert(webhookDeliveries)
    .values({ id, webhookId: hook.id, body: payload, nextTryAt: new Date() });
  await sweepDeliveries([hook.id]);
}

/* ------------------------------------------------------------------ */
/* The sender                                                          */
/* ------------------------------------------------------------------ */

/**
 * One drain at a time in this process.
 *
 * It is a flag rather than a lock in the database, for the same reason the
 * rate limit counts in memory: Ushabti runs as one server. A second process
 * would drain the same queue, and a delivery could go out twice — which the
 * `delivery` id on the body is there to let a receiver answer.
 */
const globalForSender = globalThis as unknown as {
  __ushabtiDraining?: boolean;
  /** A kick that came while a drain ran. That drain owes it one more read. */
  __ushabtiKicked?: boolean;
  __ushabtiLookedAt?: number;
};

/**
 * Starts a drain and does not wait for it.
 *
 * Nothing that writes may await the network, so this is the only way the
 * sender is ever started from a write. It is safe to call on every change:
 * a drain already running is told so, and reads the queue once more before
 * it stops, so the row that was just queued goes with it.
 */
export function kickSender(): void {
  if (globalForSender.__ushabtiDraining) {
    globalForSender.__ushabtiKicked = true;
    return;
  }
  void drainWebhooks().catch((err: unknown) => {
    // A sender that throws must never reach the write that started it, but
    // the log hears it.
    log("error", "webhooks", { error: messageOf(err) });
  });
}

/**
 * Kicks the sender at most once in `LOOK_EVERY_MS`. There is no timer: the
 * stream's ping calls this beside the ask mail, so a retry that falls due on
 * a board nobody reads or writes, where only an agent holds the stream, still
 * goes out within a ping of its time.
 */
export function lookForWebhooks(): void {
  const now = Date.now();
  if (now - (globalForSender.__ushabtiLookedAt ?? 0) < LOOK_EVERY_MS) return;
  globalForSender.__ushabtiLookedAt = now;
  kickSender();
}

/** Sends every delivery that is due. Awaited only by the sender's own tests. */
export async function drainWebhooks(now: () => Date = () => new Date()): Promise<void> {
  if (globalForSender.__ushabtiDraining) {
    globalForSender.__ushabtiKicked = true;
    return;
  }
  globalForSender.__ushabtiDraining = true;
  let full = false;
  try {
    for (let pass = 0; pass < MAX_PASSES; pass += 1) {
      /* A kick from here on may have queued a row this read misses, so it
         is owed one more read. One before it is seen by this read. */
      globalForSender.__ushabtiKicked = false;
      const due = await db
        .select({
          id: webhookDeliveries.id,
          body: webhookDeliveries.body,
          tries: webhookDeliveries.tries,
          url: webhooks.url,
          secret: webhooks.secret,
        })
        .from(webhookDeliveries)
        .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
        .where(
          and(
            isNull(webhookDeliveries.deliveredAt),
            isNotNull(webhookDeliveries.nextTryAt),
            lte(webhookDeliveries.nextTryAt, now()),
            /* Turning a webhook off has to stop it at once, including the
               deliveries already in the queue behind it. Without this a hook
               switched off in the middle of a retry schedule still rang, up
               to half an hour later. */
            eq(webhooks.active, true),
          ),
        )
        .orderBy(asc(webhookDeliveries.nextTryAt))
        .limit(BATCH);

      if (due.length === 0 && !globalForSender.__ushabtiKicked) return;
      if (due.length > 0) await sendBatch(due, now);
    }
    full = true;
  } finally {
    globalForSender.__ushabtiDraining = false;
    /* The passes ran out with a kick still owed: the next drain pays it. A
       drain that ended on an empty read with no kick owes nothing. */
    if (full && globalForSender.__ushabtiKicked) kickSender();
  }
}

/**
 * Sends one batch, `SEND_AT_ONCE` of them at a time.
 *
 * A row is taken by one lane and by no other, so the claim is the one the
 * drain already made: the flag above says one drain in this process, the
 * query says a row is due, and `sendOne` always writes an answer, which takes
 * the row out of the next pass. Nothing here sends a delivery twice.
 *
 * The pass waits for the whole batch before it asks for the next one, so a
 * row that is still in flight is never selected again.
 */
async function sendBatch(due: DueRow[], now: () => Date): Promise<void> {
  let next = 0;
  const take = (): DueRow | null => (next < due.length ? due[next++] : null);

  const lane = async () => {
    for (let row = take(); row !== null; row = take()) await sendOne(row, now());
  };

  /* `sendOne` writes its own failures and does not throw. `allSettled` is for
     the one that somehow does: a lane that fell over must not take the rows
     of the other lanes with it. */
  await Promise.allSettled(Array.from({ length: Math.min(SEND_AT_ONCE, due.length) }, lane));
}

type DueRow = {
  id: string;
  body: unknown;
  tries: number;
  url: string;
  secret: string;
};

/** One try. It always writes an answer, so a row is never due twice over. */
async function sendOne(row: DueRow, now: Date): Promise<void> {
  const payload = row.body as WebhookPayload;
  const body = JSON.stringify(payload);
  const tries = row.tries + 1;

  const allowPrivate = privateAddressesAllowed();
  /* The text is asked again here, for a literal saved before the rule grew.
     A name is asked in the socket's lookup, at the moment of the connect. */
  const refused = refuseAddress(row.url, allowPrivate);
  if (refused) {
    /* No retry: the answer would be the same in half an hour, and each try
       would be another request nobody may make. */
    await db
      .update(webhookDeliveries)
      .set({ tries, code: null, error: refused, nextTryAt: null })
      .where(eq(webhookDeliveries.id, row.id));
    return;
  }

  try {
    const status = await postWebhook(row.url, {
      headers: deliveryHeaders(payload, row.secret, body, now),
      body,
      timeoutMs: SEND_TIMEOUT_MS,
      allowPrivate,
    });
    if (status >= 200 && status < 300) {
      await db
        .update(webhookDeliveries)
        .set({ tries, code: status, error: null, deliveredAt: new Date(), nextTryAt: null })
        .where(eq(webhookDeliveries.id, row.id));
      return;
    }
    await failed(row.id, tries, status, null, now);
  } catch (err) {
    if (err instanceof PrivateAddressError) {
      // No retry, as for a refused literal above.
      await db
        .update(webhookDeliveries)
        .set({ tries, code: null, error: err.message, nextTryAt: null })
        .where(eq(webhookDeliveries.id, row.id));
      return;
    }
    await failed(row.id, tries, null, reasonOf(err), now);
  }
}

async function failed(
  id: string,
  tries: number,
  code: number | null,
  error: string | null,
  now: Date,
): Promise<void> {
  await db
    .update(webhookDeliveries)
    .set({ tries, code, error, nextTryAt: tries >= MAX_TRIES ? null : nextTryAfter(tries, now) })
    .where(eq(webhookDeliveries.id, id));
}

/**
 * Why a try failed, in the words a person can act on.
 *
 * A socket error carries a code such as ECONNREFUSED, which tells the owner
 * the port is shut; its message often says less. An older `fetch` kept the
 * code in the cause, so both are read.
 */
function reasonOf(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === "TimeoutError") return `no answer in ${SEND_TIMEOUT_MS / 1000} s`;
    const code =
      (err as { code?: string }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code) return code;
    return err.message.slice(0, 200);
  }
  return String(err).slice(0, 200);
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

function stateOf(row: { deliveredAt: Date | null; nextTryAt: Date | null }): WebhookDeliveryState {
  if (row.deliveredAt) return "delivered";
  return row.nextTryAt ? "waiting" : "failed";
}

/** The webhooks of a project, each with the delivery the page shows. */
export async function loadWebhooks(projectId: string): Promise<WebhookDTO[]> {
  const rows = await db
    .select()
    .from(webhooks)
    .where(eq(webhooks.projectId, projectId))
    .orderBy(asc(webhooks.createdAt));

  if (rows.length === 0) return [];

  /* The newest delivery of each webhook, picked per webhook rather than off
     one ordered page: forty deliveries of one busy hook would otherwise take
     the whole answer and leave the quiet ones looking as if they never rang. */
  const latest = await db
    .selectDistinctOn([webhookDeliveries.webhookId])
    .from(webhookDeliveries)
    .where(
      inArray(
        webhookDeliveries.webhookId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(webhookDeliveries.webhookId, desc(webhookDeliveries.createdAt));

  const byHook = new Map(latest.map((d) => [d.webhookId, d]));

  return rows.map((row) => {
    const last = byHook.get(row.id);
    const lastDelivery: WebhookDeliveryDTO | null = last
      ? {
          id: last.id,
          state: stateOf(last),
          code: last.code,
          error: last.error,
          tries: last.tries,
          at: last.createdAt.toISOString(),
        }
      : null;
    return {
      id: row.id,
      url: row.url,
      prefix: row.prefix,
      kinds: readKinds(row.kinds) as WebhookKind[],
      active: row.active,
      createdAt: row.createdAt.toISOString(),
      lastDelivery,
    };
  });
}

/** The project a webhook belongs to, or null. The routes guard on it. */
export async function webhookProjectId(webhookId: string): Promise<string | null> {
  readId(webhookId, "webhook");
  const [row] = await db
    .select({ projectId: webhooks.projectId })
    .from(webhooks)
    .where(eq(webhooks.id, webhookId))
    .limit(1);
  return row?.projectId ?? null;
}

/** How many deliveries a webhook has, for the sentence the delete row asks. */
export async function countDeliveries(webhookId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.webhookId, webhookId));
  return row?.count ?? 0;
}

/**
 * A URL the sender can actually post to. Nothing else is a webhook.
 *
 * It sits here rather than in the route because both routes read one, and
 * because a route file may export nothing but its methods. What counts as an
 * address is `webhook-address.ts`, which the sender asks again before it
 * calls one.
 */
export function webhookUrl(raw: unknown): string {
  const text = str(raw, "The URL", { max: 500 });
  const refused = refuseAddress(text, privateAddressesAllowed());
  if (refused) throw new HttpError(400, refused);
  return new URL(text).toString();
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
