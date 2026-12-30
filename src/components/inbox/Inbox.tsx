"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { taskLink } from "@/lib/question";
import { fullTime, longAgo } from "@/lib/board";
import { api } from "@/lib/client";
import {
  belowGroup,
  cursorAfter,
  isNew,
  joinRows,
  newCount,
  shortAgo,
  waitedFor,
  type InboxPage,
  type InboxRow,
} from "@/lib/inbox";
import {
  EVERYTHING,
  INBOX_KIND_WORDS,
  INBOX_KINDS,
  INBOX_WHO,
  choiceSaid,
  narrows,
  sameChoice,
  toggleKind,
  type InboxChoice,
} from "@/lib/inbox-choice";
import { AppBar, AppCrumb } from "@/components/ui/AppBar";
import { Avatar } from "@/components/ui/Avatar";
import { Button, Pill } from "@/components/ui/Button";
import { Select } from "@/components/ui/Form";
import { Segmented } from "@/components/ui/Segmented";
import { Card, EmptyState, PageHead, PageShell, Section } from "@/components/ui/Layout";
import { useRingReader, useSidebar } from "@/components/ui/SidebarProvider";
import type { SessionUser } from "@/components/ui/UserMenu";
import styles from "./inbox.module.css";

/** Where the cursor moves from when nothing was drawn and nothing was seen. */
const DAWN = "1970-01-01T00:00:00.000Z";

/**
 * The Inbox: what concerns the person in every project, newest first, with
 * one line where new ends. A question that still waits on the person stands
 * in a group above it, the longest wait first, whatever the choice hides.
 *
 * The line is the cursor as the page found it, and it stays there while the
 * page is open: rows that arrive meanwhile land above it. The cursor itself
 * moves to the newest line drawn, and only while the tab is visible, so a
 * line that arrives between the read and the write stays new.
 *
 * The choice narrows what shows, and it is the person's: a press writes it
 * and the answer is the first page under it. The line then stands where the
 * cursor does, because the cursor already passed what the old choice hid.
 */
export function Inbox({ user, first }: { user: SessionUser; first: InboxPage }) {
  const sidebar = useSidebar();
  const inboxSeen = sidebar?.inboxSeen;
  const [rows, setRows] = useState(first.rows);
  const [waiting, setWaiting] = useState(first.waiting);
  const [earlier, setEarlier] = useState(first.earlier);
  const [loading, setLoading] = useState(false);
  /* One clock for the words, read again with every read. A list is no place
     for a ticker. */
  const [now, setNow] = useState(() => Date.now());
  /* The line, fixed while the page is open, until the choice changes. */
  const [line, setLine] = useState(first.seenAt);
  const [choice, setChoice] = useState(first.choice);
  const [projects, setProjects] = useState(first.projects);
  /* The choice as the server last wrote it, what the person pressed last,
     and whether a write is out: a press while one is out waits for it. */
  const saved = useRef(first.choice);
  const wanted = useRef(first.choice);
  const writing = useRef(false);
  const narrowed = narrows(choice);
  const narrowedRef = useRef(narrowed);
  narrowedRef.current = narrowed;
  /* The cursor as this page last wrote it. */
  const cursor = useRef(first.seenAt);
  const asked = useRef(0);
  const held = useRef({ rows, waiting });
  /* What this page followed or unfollowed, by task. It holds until the page
     is left, so a row unfollowed here keeps saying so through every read. */
  const [followed, setFollowed] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [following, setFollowing] = useState<ReadonlySet<string>>(() => new Set());

  /* A follow moves only this screen: no toast, and the row is the answer. */
  const follow = useCallback(async (taskId: string, on: boolean) => {
    setFollowing((was) => new Set(was).add(taskId));
    try {
      const path = `/api/tasks/${taskId}/follow`;
      await (on ? api.post(path, {}) : api.del(path));
      setFollowed((was) => new Map(was).set(taskId, on));
    } catch {
      /* The button stays as it was, and a second press asks again. */
    } finally {
      setFollowing((was) => {
        const next = new Set(was);
        next.delete(taskId);
        return next;
      });
    }
  }, []);

  /* Moves the cursor to the newest line drawn, while somebody can see it. */
  const look = useCallback(() => {
    if (document.visibilityState !== "visible") return;
    const was = cursor.current;
    /* Under a narrowed choice the cursor also passes the lines it hides, so
       the server is asked even when nothing newer was drawn. */
    const drawn = [...held.current.waiting, ...held.current.rows];
    const to = cursorAfter(drawn, was) ?? (narrowedRef.current ? (was ?? DAWN) : null);
    if (!to) return;
    cursor.current = to;
    void api
      .post<{ seenAt: string | null }>("/api/inbox/seen", { at: to })
      .then(({ seenAt }) => {
        /* The server holds the cursor at the newest line it has; trust its answer. */
        if (cursor.current === to && seenAt) cursor.current = seenAt;
        inboxSeen?.();
      })
      .catch(() => {
        /* The next look writes it again. */
        if (cursor.current === to) cursor.current = was;
      });
  }, [inboxSeen]);

  useEffect(() => {
    held.current = { rows, waiting };
    look();
  }, [rows, waiting, look]);

  useEffect(() => {
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [look]);

  /* A ring is a doorbell: read the first page again, and keep the earlier
     rows this page brought below it. Of two reads only the newer lands. A
     burst is one read, and a hidden tab reads once it is shown. */
  useRingReader(
    useCallback(() => {
      const ask = ++asked.current;
      void api
        .get<InboxPage>("/api/inbox")
        .then(async (top) => {
          if (ask !== asked.current || !Array.isArray(top.rows)) return;
          /* A task that left the group goes to its own place in the list,
             which may be under the first page and above the last row held. */
          const { rows: had, waiting: above } = held.current;
          const left = belowGroup(above, top.waiting).length > 0;
          const page = left ? await downTo(top, had[had.length - 1]) : top;
          if (ask !== asked.current) return;
          setNow(Date.now());
          /* Another browser may have changed the choice; its rows then
             replace these rather than join them. */
          if (page.choice && !writing.current && !sameChoice(page.choice, saved.current)) {
            saved.current = wanted.current = page.choice;
            setChoice(page.choice);
            setProjects(page.projects);
            setRows(page.rows);
            setWaiting(page.waiting);
            setEarlier(page.earlier);
            return;
          }
          setWaiting(page.waiting);
          setRows((was) => belowGroup(joinRows(page.rows, was), page.waiting));
          if (left) setEarlier(page.earlier);
        })
        .catch(() => {});
    }, []),
  );

  /* A press shows itself at once; the write follows, one at a time, and
     only the answer to the last press lands. */
  async function write() {
    if (writing.current) return;
    writing.current = true;
    try {
      for (;;) {
        const sent = wanted.current;
        const page = await api.put<InboxPage>("/api/inbox/choice", sent);
        if (!sameChoice(sent, wanted.current)) continue;
        /* A ring's read that crossed this write read the old choice. */
        asked.current++;
        saved.current = wanted.current = page.choice;
        setChoice(page.choice);
        setProjects(page.projects);
        setRows(page.rows);
        setWaiting(page.waiting);
        setEarlier(page.earlier);
        setLine(page.seenAt);
        if (page.seenAt && (!cursor.current || page.seenAt > cursor.current)) {
          cursor.current = page.seenAt;
        }
        setNow(Date.now());
        inboxSeen?.();
        return;
      }
    } catch {
      /* The controls go back to what is saved, and a second press asks again. */
      wanted.current = saved.current;
      setChoice(saved.current);
    } finally {
      writing.current = false;
    }
  }

  function choose(next: InboxChoice) {
    wanted.current = next;
    setChoice(next);
    void write();
  }

  async function showEarlier() {
    const last = rows[rows.length - 1];
    if (!last || loading) return;
    setLoading(true);
    try {
      const page = await pageAfter(last);
      /* The group moves on a ring only, so a row it holds stays out of the list. */
      setRows((was) => belowGroup(joinRows(was, page.rows), held.current.waiting));
      setEarlier(page.earlier);
    } catch {
      /* The button stays, and a second press asks again. */
    } finally {
      setLoading(false);
    }
  }

  const fresh = useMemo(() => newCount([...waiting, ...rows], line), [waiting, rows, line]);
  /* The line goes under the last new row. With nothing new it leads. */
  const lineAt = line === null ? -1 : rows.findIndex((r) => !isNew(r, line));
  const said = choiceSaid(choice, projects.find((p) => p.id === choice.project)?.name ?? null);
  const showEverything = (testId: string) => (
    <Button variant="text" onClick={() => choose(EVERYTHING)} data-testid={testId}>
      Show everything
    </Button>
  );

  return (
    <div className={styles.page}>
      <AppBar user={user} trail={[<AppCrumb key="here">Inbox</AppCrumb>]} />
      <PageShell>
        <PageHead
          title="Inbox"
          count={
            fresh > 0 || said ? (
              <span className={styles.count}>
                {fresh > 0 && (
                  <span className={styles.newCount} data-testid="inbox-new">
                    {fresh} new
                  </span>
                )}
                {said && (
                  <span className={styles.narrowed}>
                    <span data-testid="inbox-narrowed">{said}</span>
                    {showEverything("inbox-show-everything")}
                  </span>
                )}
              </span>
            ) : null
          }
          lead="What concerns you, in every project you are in."
        />

        {/* Above the choice, because the choice does not narrow it. */}
        {waiting.length > 0 && (
          <Section title="Waiting for you">
            <Card className={styles.list}>
              <ol className={styles.rows} data-testid="inbox-waiting">
                {waiting.map((row) => (
                  <InboxItem
                    key={row.taskId}
                    row={row}
                    now={now}
                    fresh={isNew(row, line)}
                    followed={followed.get(row.taskId)}
                    busy={following.has(row.taskId)}
                    onFollow={follow}
                  />
                ))}
              </ol>
            </Card>
          </Section>
        )}

        <div className={styles.choice} data-testid="inbox-choice">
          <div className={styles.kinds} role="group" aria-label="Kinds">
            {INBOX_KINDS.map((kind) => (
              <Pill
                key={kind}
                on={choice.kinds.includes(kind)}
                onClick={() => choose(toggleKind(choice, kind))}
                data-testid={`inbox-kind-${kind}`}
              >
                {INBOX_KIND_WORDS[kind]}
              </Pill>
            ))}
          </div>
          <Select
            className={styles.projectPick}
            aria-label="Project"
            value={choice.project ?? ""}
            onChange={(id) => choose({ ...choice, project: id || null })}
            options={[
              { value: "", label: "All projects" },
              ...projects.map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
          <Segmented
            aria-label="Who acted"
            data-testid="inbox-who"
            options={INBOX_WHO}
            value={choice.who}
            onChange={(who) => choose({ ...choice, who })}
          />
        </div>

        {rows.length === 0 && narrowed ? (
          <Card>
            <EmptyState
              title="Nothing here under this choice."
              action={showEverything("inbox-empty-everything")}
            />
          </Card>
        ) : rows.length === 0 ? (
          waiting.length === 0 && (
            <Card>
              <EmptyState title="Nothing here yet">
                When somebody mentions you, sets you on a task, comments on a task you follow, or an
                agent asks you something, it shows here.
              </EmptyState>
            </Card>
          )
        ) : (
          <Card className={styles.list}>
            <ol className={styles.rows} data-testid="inbox-rows">
              {rows.map((row, i) => (
                <Fragment key={row.taskId}>
                  {i === lineAt && line !== null && (
                    <TheLine seenAt={line} now={now} nothingNew={fresh === 0} />
                  )}
                  <InboxItem
                    row={row}
                    now={now}
                    fresh={isNew(row, line)}
                    followed={followed.get(row.taskId)}
                    busy={following.has(row.taskId)}
                    onFollow={follow}
                  />
                </Fragment>
              ))}
              {lineAt === -1 && line !== null && (
                <TheLine seenAt={line} now={now} nothingNew={false} />
              )}
            </ol>
          </Card>
        )}

        {earlier && (
          <div className={styles.earlier}>
            <Button
              variant="ghost"
              busy={loading}
              onClick={showEarlier}
              data-testid="inbox-earlier"
            >
              Show earlier
            </Button>
          </div>
        )}
      </PageShell>
    </div>
  );
}

/** The page after a row of the list. */
const pageAfter = (last: InboxRow) =>
  api.get<InboxPage>(
    `/api/inbox?before=${encodeURIComponent(last.at)}&beforeTask=${encodeURIComponent(last.taskId)}`,
  );

/** A first page read on until it reaches as far down as `tail`, so no row between is missed. */
async function downTo(page: InboxPage, tail: InboxRow | undefined): Promise<InboxPage> {
  let { rows, earlier } = page;
  while (tail && earlier && rows.length > 0 && rows[rows.length - 1].at >= tail.at) {
    if (rows[rows.length - 1].taskId === tail.taskId) break;
    const next = await pageAfter(rows[rows.length - 1]);
    rows = joinRows(rows, next.rows);
    earlier = next.earlier;
  }
  return { ...page, rows, earlier };
}

function InboxItem({
  row,
  now,
  fresh,
  followed,
  busy,
  onFollow,
}: {
  row: InboxRow;
  now: number;
  fresh: boolean;
  /** What this page last made of the follow, if it pressed anything. */
  followed: boolean | undefined;
  busy: boolean;
  onFollow: (taskId: string, on: boolean) => void;
}) {
  /* Only a comment reaches somebody for following. A mention, a value and an
     ask reach them anyway, so those rows offer nothing. */
  const unfollowed = followed === false;
  const offer = row.comment && (row.following || followed !== undefined);
  /* A read after the press may land before or after it; the press wins. */
  const why = unfollowed ? "Unfollowed" : (row.why ?? (followed ? "You follow this" : null));
  return (
    <li className={styles.item} data-unfollowed={unfollowed || undefined}>
      <Link
        /* A question that still waits opens to its answer box. */
        href={taskLink(row.projectId, row.key, { answer: row.waitingSince !== null })}
        className={styles.row}
        data-testid="inbox-row"
        data-new={fresh || undefined}
        data-waiting={row.waitingSince ? true : undefined}
        data-follow={offer || undefined}
      >
        <span className={styles.face}>
          {row.actor ? (
            <Avatar
              name={row.actor.name}
              color={row.actor.color}
              emoji={row.actor.emoji}
              kind={row.actor.kind}
              gone={row.actor.gone}
              size={22}
              title={row.actor.gone ? `${row.actor.name} (left)` : row.actor.name}
            />
          ) : null}
        </span>
        <span className={styles.body}>
          <span className={styles.top}>
            <span className={styles.who}>
              {row.actor ? (row.actor.gone ? `${row.actor.name} (left)` : row.actor.name) : ""}
            </span>
            <span className={styles.said} data-testid="inbox-said">
              {row.said}
            </span>
            {row.excerpt && (
              <span className={styles.excerpt} data-testid="inbox-excerpt">
                “{row.excerpt}”
              </span>
            )}
            {row.more > 0 && (
              <span className={styles.more} data-testid="inbox-more">
                +{row.more} more
              </span>
            )}
            {/* On a phone the title has the second line to itself. */}
            {row.archived && (
              <span className={`${styles.archived} ${styles.onPhone}`}>Archived</span>
            )}
          </span>
          <span className={styles.bottom}>
            <span className={styles.key}>{row.key}</span>
            <span className={styles.title}>{row.title}</span>
            <span
              className={styles.project}
              style={{ "--project": row.projectColor } as React.CSSProperties}
            >
              <span className={styles.projectName}>{row.projectName}</span>
            </span>
            {row.archived && (
              <span className={`${styles.archived} ${styles.offPhone}`}>Archived</span>
            )}
            {why && (
              <span className={styles.why} data-testid="inbox-why">
                {why}
              </span>
            )}
          </span>
        </span>
        <span
          className={styles.when}
          title={fullTime(row.lineAt, row.timeZone)}
          data-testid="inbox-when"
          suppressHydrationWarning
        >
          {row.waitingSince
            ? `waiting ${waitedFor(row.waitingSince, now)}`
            : shortAgo(row.lineAt, now, row.timeZone)}
        </span>
      </Link>
      {/* Beside the link and not in it: a button inside a link is two
            presses in one place. Its room is kept on the row, so showing it
            on a hover moves nothing. */}
      {offer && (
        <Button
          variant="text"
          className={styles.follow}
          busy={busy}
          data-testid="inbox-follow"
          aria-label={`${unfollowed ? "Follow" : "Unfollow"} ${row.key}`}
          onClick={() => onFollow(row.taskId, unfollowed)}
        >
          {unfollowed ? "Follow" : "Unfollow"}
        </Button>
      )}
    </li>
  );
}

function TheLine({
  seenAt,
  now,
  nothingNew,
}: {
  seenAt: string;
  now: number;
  nothingNew: boolean;
}) {
  const ago = longAgo(seenAt, now);
  return (
    <li className={styles.line} data-testid="inbox-line" aria-label="Where new ends">
      <span className={styles.lineWords} suppressHydrationWarning>
        {nothingNew ? `Nothing new since you last looked, ${ago}.` : `You last looked ${ago}`}
      </span>
      <span className={styles.lineRule} aria-hidden />
    </li>
  );
}
