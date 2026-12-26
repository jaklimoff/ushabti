"use client";

import { isEnter } from "@/lib/enter";
import { memo, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { relativeTime } from "@/lib/board";
import { afterSent, commentDraftKey, draftOf } from "@/lib/draft";
import type { TaskDetailDTO } from "@/lib/types";
import { Avatar } from "@/components/ui/Avatar";
import { Button, IconButton } from "@/components/ui/Button";
import { PencilIcon } from "@/components/ui/Marks";
import { useDraft } from "@/components/ui/useDraft";
import { useModKey } from "@/components/ui/useModKey";
import { Markdown } from "../Markdown";
import type { TaskKeyLinks } from "../key-links";
import { MarkdownBox } from "../MarkdownBox";
import { withoutUploadLines, type FileFacts } from "@/lib/uploads";
import type { TextBox } from "../Mentions";
import { useCardLook } from "../store";
import styles from "../panel.module.css";
import { ConfirmRow } from "@/components/ui/ConfirmRow";
import { canManage } from "@/lib/roles";
import {
  type Counted,
  type PanelProject,
  ChangedWhileTyping,
  LinkIcon,
  usePreview,
} from "./shared";
import { errorText } from "@/lib/error-text";

export const Comments = memo(function Comments({
  taskId,
  detail,
  files,
  me,
  links,
  reload,
  counted,
  onError,
  focus,
  onFocused,
  marked,
  place = null,
  onCopyLink,
  project,
}: {
  taskId: string;
  detail: TaskDetailDTO;
  files: FileFacts[];
  me: { id: string; name: string; color: string; emoji: string | null };
  links: TaskKeyLinks;
  reload: () => Promise<void>;
  counted: Counted;
  onError: (message: string) => void;
  /** The panel was opened to answer an agent, and the box is owed the focus. */
  focus: boolean;
  onFocused: () => void;
  /** The comment a link opened the task at, and which reading asked. */
  marked: { id: string; n: number; still?: boolean } | null;
  /**
   * The panel goes to an agent's question: it and the box come into view.
   * A new number is a new act; no question leaves the box alone.
   */
  place?: { n: number; questionId: string | null } | null;
  onCopyLink: (commentId: string) => Promise<void>;
  project: PanelProject;
}) {
  const mod = useModKey();
  /* A note can be long, and a create is not a save, so the words wait in the
     browser until you send them rather than being sent when the tab goes. */
  const key = commentDraftKey(project.id, taskId);
  const [draft, setDraft] = useDraft(key);
  const [busy, setBusy] = useState(false);
  const box = useRef<TextBox>(null);
  const preview = usePreview(files, links);
  /* Files still on their way. The draft holds a line for each until it is
     ready, and a note sent with that line would point at nothing. */
  const [uploading, setUploading] = useState(0);
  /* A line nothing is uploading for any more — the tab went to Activity, or
     the panel closed, while a file was on its way — is not shown again. */
  const note = uploading > 0 ? draft : withoutUploadLines(draft);
  /* Unlike the title, this takes the focus on a phone too: somebody who
     picked a question asked to write the answer. */
  /* The editor is a lazy chunk, so the box may not be drawn yet. Then it
     takes the focus itself, as it is drawn. */
  const [focusOnDraw, setFocusOnDraw] = useState(false);
  useEffect(() => {
    if (!focus) return;
    const el = box.current;
    if (el) {
      el.focus();
      /* After the words already there, so an answer goes on from them. */
      el.setSelectionRange(el.value.length, el.value.length);
    } else setFocusOnDraw(true);
    onFocused();
  }, [focus, onFocused]);
  const composer = useRef<HTMLDivElement>(null);
  usePlaceAnswer(composer, place?.n ?? 0, place?.questionId ?? null);
  const agentAtWork = detail.run !== null;
  const waitingFor = detail.run?.status === "waiting" ? detail.run.agent.name : null;

  async function send() {
    const text = note.trim();
    if (!text || busy || uploading > 0) return;
    setBusy(true);
    const sent = draft;
    try {
      await counted(() => api.post(`/api/tasks/${taskId}/comments`, { body: text }));
      /* Only the words that went: what was typed while they were on their
         way stays in the box and in the stored draft. */
      setDraft(afterSent(draftOf(key), sent));
      await reload();
    } catch (err) {
      onError(errorText(err, "The comment did not save."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.feed}>
      {detail.comments.map((comment) => (
        <CommentItem
          key={comment.id}
          taskId={taskId}
          comment={comment}
          mine={comment.author?.id === me.id}
          links={links}
          files={files}
          reload={reload}
          counted={counted}
          onError={onError}
          marked={marked?.id === comment.id ? marked.n : 0}
          still={marked?.id === comment.id && !!marked.still}
          onCopyLink={onCopyLink}
          project={project}
        />
      ))}

      <div className={styles.composer} ref={composer} data-testid="comment-composer">
        <Avatar name={me.name} color={me.color} emoji={me.emoji} size={24} />
        <div className={styles.composerBox}>
          {/* A name picked from the list and an upload line are typing, so
              they go into the draft and survive a closed tab like the rest. */}
          <MarkdownBox
            boxRef={box}
            preview={preview}
            taskId={taskId}
            send={counted}
            onUploading={setUploading}
            onUploaded={() => void reload()}
            className={`${styles.descEditor} ${styles.composerInput}`}
            data-testid="comment-box"
            aria-label="Comment"
            autoFocus={focusOnDraw}
            value={note}
            placeholder={
              waitingFor
                ? `Answer ${waitingFor}…`
                : agentAtWork
                  ? "Leave a note for the agent…"
                  : "Leave a note…"
            }
            onChange={setDraft}
            onKeyDown={(e) => {
              /* The list has the keys while it is open, so Enter picks a
                 name. ⌘ or Ctrl + Enter still sends, which is how a note ends. */
              if (isEnter(e) && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className={styles.composerFoot}>
            <span className={styles.footHint}>
              Markdown
              {/* The server does not know the machine, so the key waits for
                  the browser rather than naming the wrong one. */}
              {mod && ` · ${mod} + Enter to send`}
            </span>
            <span className={styles.spacer} />
            {/* It says why it waits, rather than waiting in silence. */}
            <Button
              onClick={() => void send()}
              disabled={!note.trim() || busy || uploading > 0}
              title={uploading > 0 ? "A file is still uploading" : undefined}
            >
              {uploading > 0 ? "Uploading…" : "Comment"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
});

/** What the person does that ends the panel's own moving. */
const HANDS_ON = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** How long the panel may go on placing, at most, while things still draw. */
const PLACING_MS = 10_000;

/**
 * The question and the box, in the panel's scrolling part: the question at
 * its top, under the tab row, when the two fit; else the whole box. It is
 * done again each time something above draws and moves them — the editor,
 * the description, a file — until the person scrolls, types or presses.
 */
function usePlaceAnswer(
  composer: React.RefObject<HTMLDivElement | null>,
  n: number,
  questionId: string | null,
) {
  useEffect(() => {
    const box = composer.current;
    const scroller = box?.closest<HTMLElement>("[data-panel-scroll]");
    if (!n || !box || !scroller) return;
    const question = questionId
      ? scroller.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(questionId)}"]`)
      : null;
    const put = () => {
      const view = scroller.getBoundingClientRect();
      const tabs = scroller.querySelector<HTMLElement>('[role="tablist"]');
      const top = view.top + scroller.clientTop + (tabs?.offsetHeight ?? 0);
      const bottom = view.top + scroller.clientTop + scroller.clientHeight;
      const b = box.getBoundingClientRect();
      const q = question?.isConnected ? question.getBoundingClientRect() : null;
      let by = 0;
      if (q && b.bottom - q.top <= bottom - top) by = q.top - top;
      else if (b.height > bottom - top || b.top < top) by = b.top - top;
      else if (b.bottom > bottom) by = b.bottom - bottom;
      if (Math.abs(by) >= 1) scroller.scrollTop += by;
    };
    put();
    const seen = new ResizeObserver(put);
    seen.observe(scroller);
    for (const part of scroller.children) seen.observe(part);
    seen.observe(box);
    const stop = () => {
      seen.disconnect();
      clearTimeout(timer);
      for (const kind of HANDS_ON) window.removeEventListener(kind, stop, true);
    };
    const timer = setTimeout(stop, PLACING_MS);
    for (const kind of HANDS_ON)
      window.addEventListener(kind, stop, { capture: true, passive: true });
    return stop;
  }, [composer, n, questionId]);
}

/**
 * One comment. A comment is a comment: the description is edited in its own
 * box, so nothing here writes it.
 *
 * Its author can edit it in place. Update and Mod + Enter save, Cancel and
 * Escape put the old words back, and a blur saves nothing: a comment is a
 * sentence somebody signed, and a misclick must not rewrite it. Only the
 * author, because an admin may take a comment down but never put words in it.
 */
const CommentItem = memo(function CommentItem({
  taskId,
  comment,
  mine,
  links,
  files,
  reload,
  counted,
  onError,
  marked,
  still = false,
  onCopyLink,
  project,
}: {
  taskId: string;
  comment: TaskDetailDTO["comments"][number];
  mine: boolean;
  links: TaskKeyLinks;
  files: FileFacts[];
  reload: () => Promise<void>;
  counted: Counted;
  onError: (message: string) => void;
  /** Above zero while a link points here; a new number points again. */
  marked: number;
  /** The mark is the question the panel went to, which places it itself. */
  still?: boolean;
  onCopyLink: (commentId: string) => Promise<void>;
  project: PanelProject;
}) {
  /* A link brought somebody here: the comment comes into view and wears the
     accent for a moment, which the end of its fade takes off. */
  const self = useRef<HTMLDivElement>(null);
  const [faded, setFaded] = useState(0);
  const lit = marked !== 0 && faded !== marked;
  const stillRef = useRef(still);
  stillRef.current = still;
  useEffect(() => {
    if (marked !== 0 && !stillRef.current) self.current?.scrollIntoView({ block: "center" });
  }, [marked]);
  // A comment the project wrote names the project; a null author otherwise left.
  const author = comment.byProject ? project.name : (comment.author?.name ?? "Removed user");
  const mod = useModKey();
  const [editing, setEditing] = useState(false);
  const preview = usePreview(files, links, editing);
  const { people } = useCardLook();
  const [draft, setDraft] = useState(comment.body);
  /* The words the box opened with. The box holds its own words and does not
     follow a change that lands while it is open, as a checklist item does. */
  const base = useRef(comment.body);
  /* The words on their way, drawn until the answer lands. */
  const [sending, setSending] = useState<string | null>(null);
  /* Words the server refused because the comment changed under them. */
  const [refused, setRefused] = useState<string | null>(null);
  const shown = sending ?? comment.body;
  const edit = draft.trim();
  /* An empty comment is refused by the server; it is deleted instead. */
  const changed = edit !== "" && edit !== base.current && edit !== comment.body;
  /* Files still on their way: Update waits for them, as the composer does. */
  const [uploading, setUploading] = useState(0);
  /* An owner or an admin may take anybody's comment down, as the route says. */
  const admin = canManage(project.role);
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function remove() {
    // A second press while the first is out deletes nothing twice.
    if (deleting) return;
    setDeleting(true);
    try {
      await counted(() => api.del(`/api/comments/${comment.id}`));
      await reload();
    } catch (err) {
      onError(errorText(err, "Could not delete."));
      setAsking(false);
    } finally {
      setDeleting(false);
    }
  }

  function open() {
    base.current = comment.body;
    setDraft(comment.body);
    setRefused(null);
    setEditing(true);
  }

  function cancel() {
    setDraft(comment.body);
    setEditing(false);
  }

  /* Closing on the same words loses nothing; closing on an empty box would
     throw away what was typed, so the box stays open, as the composer does. */
  function update() {
    if (edit === "" || uploading > 0) return;
    setEditing(false);
    if (changed) void save(edit, base.current);
  }

  async function save(words: string, from: string) {
    setSending(words);
    try {
      await counted(() =>
        api.patch(`/api/comments/${comment.id}`, { body: words, baseBody: from }),
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setRefused(words);
      else {
        /* The box opens again on the words, from the base they were typed
           on, and only Update sends them. */
        base.current = from;
        setDraft(words);
        setEditing(true);
        onError(errorText(err, "The comment did not save."));
      }
    }
    await reload();
    setSending(null);
  }

  return (
    <div
      ref={self}
      className={`${styles.comment} ${lit ? styles.commentMarked : ""}`}
      data-testid="comment"
      data-comment-id={comment.id}
      data-marked={lit ? "" : undefined}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) setFaded(marked);
      }}
    >
      <Avatar
        name={comment.byProject ? author : (comment.author?.name ?? "?")}
        color={comment.author?.color ?? "#3f4650"}
        emoji={comment.author?.emoji}
        kind={comment.author?.kind}
        size={24}
      />
      <div className={styles.commentBody}>
        <div className={styles.commentHead}>
          <span className={styles.commentName}>{author}</span>
          {comment.via && <span className={styles.via}>via {comment.via}</span>}
          <span className={styles.commentTime}>{relativeTime(comment.createdAt)}</span>
          {comment.editedAt && (
            /* A mark that can be reached by the keyboard, so the time it
               hides shows on focus as well as under the pointer. */
            <span className={styles.commentEdited} tabIndex={0} data-testid="comment-edited">
              edited
              <time
                className={styles.commentEditedAt}
                dateTime={comment.editedAt}
                role="tooltip"
                suppressHydrationWarning
              >
                {new Date(comment.editedAt).toLocaleString()}
              </time>
            </span>
          )}
          <span className={styles.spacer} />
          {!asking && (
            <IconButton
              className={styles.commentUse}
              label="Copy link to this comment"
              onClick={() => void onCopyLink(comment.id)}
            >
              <LinkIcon bare />
            </IconButton>
          )}
          {mine && !editing && refused === null && !asking && (
            <IconButton
              className={styles.commentUse}
              label="Edit"
              title="Edit this comment"
              onClick={open}
            >
              <PencilIcon />
            </IconButton>
          )}
          {(mine || admin) && !asking && (
            <IconButton
              danger
              className={styles.commentDelete}
              label={mine ? "Delete comment" : `Delete ${author}'s comment`}
              title="Delete"
              onClick={() => setAsking(true)}
            >
              ✕
            </IconButton>
          )}
        </div>
        {asking ? (
          <ConfirmRow
            question={`Delete ${mine ? "this comment" : `${author}'s comment`}? Its words are gone for good.`}
            pending={deleting}
            onConfirm={() => void remove()}
            onCancel={() => setAsking(false)}
          />
        ) : refused !== null ? (
          <ChangedWhileTyping
            theirs={comment.body}
            mine={refused}
            by={null}
            onKeep={() => {
              setRefused(null);
              void save(refused, comment.body);
            }}
            onTake={() => setRefused(null)}
          />
        ) : editing ? (
          <>
            <MarkdownBox
              preview={preview}
              taskId={taskId}
              send={counted}
              onUploading={setUploading}
              onUploaded={() => void reload()}
              className={`${styles.descEditor} ${styles.commentEditor}`}
              data-testid="comment-editor"
              aria-label="Edit comment"
              autoFocus
              value={draft}
              onChange={setDraft}
              onKeyDown={(e) => {
                if (isEnter(e) && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  update();
                }
                if (e.key === "Escape") cancel();
              }}
            />
            <div className={styles.editFoot}>
              <span
                className={styles.footHint}
              >{`${mod ?? "Ctrl"} + Enter saves · Esc cancels`}</span>
              <span className={styles.spacer} />
              <Button variant="text" onClick={cancel}>
                Cancel
              </Button>
              <Button
                onClick={update}
                disabled={!changed || uploading > 0}
                title={uploading > 0 ? "A file is still uploading" : undefined}
              >
                {uploading > 0 ? "Uploading…" : "Update"}
              </Button>
            </div>
          </>
        ) : (
          <div className={styles.commentText}>
            <Markdown
              text={shown}
              testId="comment-markdown"
              links={links}
              files={files}
              people={people}
            />
          </div>
        )}
      </div>
    </div>
  );
});
