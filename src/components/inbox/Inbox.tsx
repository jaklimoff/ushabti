"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { askLink } from "@/lib/ask-mail";
import { fullTime, longAgo } from "@/lib/board";
import { api } from "@/lib/client";
import {
  cursorAfter,
  isNew,
  joinRows,
  newCount,
  shortAgo,
  waitedFor,
  type InboxPage,
  type InboxRow,
} from "@/lib/inbox";
import { AppBar, AppCrumb } from "@/components/ui/AppBar";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState, PageHead, PageShell } from "@/components/ui/Layout";
import { useSidebar, useTabRings } from "@/components/ui/SidebarProvider";
import type { SessionUser } from "@/components/ui/UserMenu";
import styles from "./inbox.module.css";

/**
 * The Inbox: what concerns the person in every project, newest first, with
 * one line where new ends.
 *
 * The line is the cursor as the page found it, and it stays there while the
 * page is open: rows that arrive meanwhile land above it. The cursor itself
 * moves to the newest line drawn, and only while the tab is visible, so a
 * line that arrives between the read and the write stays new.
 */
export function Inbox({ user, first }: { user: SessionUser; first: InboxPage }) {
  const sidebar = useSidebar();
  const inboxSeen = sidebar?.inboxSeen;
  const [rows, setRows] = useState(first.rows);
  const [earlier, setEarlier] = useState(first.earlier);
  const [loading, setLoading] = useState(false);
  /* One clock for the words, read again with every read. A list is no place
     for a ticker. */
  const [now, setNow] = useState(() => Date.now());
  /* The line, fixed for as long as the page is open. */
  const line = first.seenAt;
  /* The cursor as this page last wrote it. */
  const cursor = useRef(first.seenAt);
  const asked = useRef(0);
  const held = useRef(rows);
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
    const to = cursorAfter(held.current, was);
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
    held.current = rows;
    look();
  }, [rows, look]);

  useEffect(() => {
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [look]);

  /* A ring is a doorbell: read the first page again, and keep the earlier
     rows this page brought below it. Of two reads only the newer lands. */
  useTabRings(
    useCallback(() => {
      const ask = ++asked.current;
      void api
        .get<InboxPage>("/api/inbox")
        .then((page) => {
          if (ask !== asked.current || !Array.isArray(page.rows)) return;
          setNow(Date.now());
          setRows((was) => joinRows(page.rows, was));
        })
        .catch(() => {});
    }, []),
  );

  async function showEarlier() {
    const last = rows[rows.length - 1];
    if (!last || loading) return;
    setLoading(true);
    try {
      const page = await api.get<InboxPage>(
        `/api/inbox?before=${encodeURIComponent(last.at)}&beforeTask=${encodeURIComponent(last.taskId)}`,
      );
      setRows((was) => joinRows(was, page.rows));
      setEarlier(page.earlier);
    } catch {
      /* The button stays, and a second press asks again. */
    } finally {
      setLoading(false);
    }
  }

  const fresh = useMemo(() => newCount(rows, line), [rows, line]);
  /* The line goes under the last new row. With nothing new it leads. */
  const lineAt = line === null ? -1 : rows.findIndex((r) => !isNew(r, line));

  return (
    <div className={styles.page}>
      <AppBar user={user} trail={[<AppCrumb key="here">Inbox</AppCrumb>]} />
      <PageShell>
        <PageHead
          title="Inbox"
          count={
            fresh > 0 ? (
              <span className={styles.newCount} data-testid="inbox-new">
                {fresh} new
              </span>
            ) : null
          }
          lead="What concerns you in every project you are in. Opening this page moves the line between new and earlier."
        />

        {rows.length === 0 ? (
          <Card>
            <EmptyState title="Nothing here yet">
              When somebody mentions you, sets you on a task, comments on a task you follow, or an
              agent asks you something, it shows here.
            </EmptyState>
          </Card>
        ) : (
          <Card className={styles.list}>
            <ol className={styles.rows} data-testid="inbox-rows">
              {rows.map((row, i) => (
                <InboxItem
                  key={row.taskId}
                  row={row}
                  now={now}
                  fresh={isNew(row, line)}
                  lineBefore={i === lineAt && line !== null}
                  lineSaid={line}
                  first={i === 0}
                  followed={followed.get(row.taskId)}
                  busy={following.has(row.taskId)}
                  onFollow={follow}
                />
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

function InboxItem({
  row,
  now,
  fresh,
  lineBefore,
  lineSaid,
  first,
  followed,
  busy,
  onFollow,
}: {
  row: InboxRow;
  now: number;
  fresh: boolean;
  lineBefore: boolean;
  lineSaid: string | null;
  first: boolean;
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
    <>
      {lineBefore && lineSaid && <TheLine seenAt={lineSaid} now={now} nothingNew={first} />}
      <li className={styles.item} data-unfollowed={unfollowed || undefined}>
        <Link
          href={askLink("", row.projectId, row.key)}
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
            </span>
            <span className={styles.bottom}>
              <span className={styles.key}>{row.key}</span>
              <span className={styles.title}>{row.title}</span>
              <span
                className={styles.project}
                style={{ "--project": row.projectColor } as React.CSSProperties}
              >
                {row.projectName}
              </span>
              {row.archived && <span className={styles.archived}>Archived</span>}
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
    </>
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
