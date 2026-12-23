"use client";

import { isEnter } from "@/lib/enter";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button, IconButton } from "@/components/ui/Button";
import { LockIcon, PencilIcon } from "@/components/ui/Marks";
import { onReadMode, readModeOn, readModeOnServer, setReadMode } from "@/lib/read-mode";
import { useSaveOnLeave } from "@/components/ui/useSaveOnLeave";
import { useModKey } from "@/components/ui/useModKey";
import { Markdown } from "../Markdown";
import type { TaskKeyLinks } from "../key-links";
import { loadLiveEditor, MarkdownBox } from "../MarkdownBox";
import { withoutUploadLines, type FileFacts } from "@/lib/uploads";
import type { TextBox } from "../Mentions";
import { useCardLook } from "../store";
import styles from "../panel.module.css";
import { Label } from "@/components/ui/Form";
import {
  type Counted,
  type Saved,
  type Unsaved,
  againFrom,
  unsavedOf,
  ChangedWhileTyping,
  useSayField,
  EditingSign,
  usePreview,
} from "./shared";

export const Description = memo(function Description({
  taskId,
  value,
  changedBy,
  sign,
  inField,
  links,
  counted,
  files,
  reload,
  onCommit,
}: {
  taskId: string;
  value: string;
  changedBy: string | null;
  sign: string | null;
  inField: (field: string | null) => void;
  links: TaskKeyLinks;
  counted: Counted;
  files: FileFacts[];
  reload: () => Promise<void>;
  onCommit: (text: string, base: string) => Promise<Saved>;
}) {
  const mod = useModKey();
  /* The box is always on screen, so it is the focus that says somebody is
     in it, whether or not a key was pressed: the sign is there so that two
     people do not start at once. */
  const [focused, setFocused] = useState(false);
  useSayField(focused ? "description" : null, inField);
  const [draft, setDraft] = useState(value);
  /* Whether this tab typed since the box last saved. Going into it is not an
     edit, and the draft it leaves behind goes stale the moment somebody else
     writes the description. */
  const [typed, setTyped] = useState(false);
  /* The description the typing started from, as in the title. */
  const base = useRef(value);
  /* The words on their way, drawn until the answer lands. */
  const [sending, setSending] = useState<string | null>(null);
  /* Words a save did not write: refused because the description changed
     under them, or failed on the way. */
  const [mine, setMine] = useState<Unsaved | null>(null);
  const ref = useRef<TextBox>(null);
  /* Read mode is the person's, for every task, until the tab closes. */
  const locked = useSyncExternalStore(onReadMode, readModeOn, readModeOnServer);
  /* A press on the locked words says why nothing types. */
  const [asked, setAsked] = useState(false);
  /* Edit puts the caret in the box the editor draws next. */
  const wake = useRef(false);
  /* Another task in the panel starts the box over: a key clicked in the
     words opens it here, and nothing typed for this task may follow. */
  const [of, setOf] = useState(taskId);
  const task = useRef(taskId);
  task.current = taskId;
  if (of !== taskId) {
    setOf(taskId);
    setFocused(false);
    setTyped(false);
    setDraft(value);
    setSending(null);
    setMine(null);
    setAsked(false);
    base.current = value;
  }
  const shown = sending ?? value;

  /* The editor is a chunk of its own. Asking for it as the panel opens means
     the rendered words stand in for it for as short a time as can be. */
  useEffect(() => {
    void loadLiveEditor();
  }, []);

  const filesAndKeys = usePreview(files, links);
  /* Only the description sizes an image: a comment keeps its images as they came. */
  const preview = useMemo(() => ({ ...filesAndKeys, sizes: true }), [filesAndKeys]);
  const { people } = useCardLook();

  function startTyping() {
    if (!typed) base.current = shown;
    setTyped(true);
  }

  /* A name picked from the list is typing, as it is in the title, and so is
     the line an upload writes. */
  function typing(text: string) {
    setDraft(text);
    startTyping();
  }

  /* Files still on their way, and a blur that came while they were. The
     words hold an upload line until the file is ready, so the save waits for
     it rather than writing the line into the description. */
  const [uploading, setUploading] = useState(0);
  const held = useRef(false);

  /* The editor shows what the task says until somebody types, so a
     description another person wrote is on screen at once. */
  const text = typed ? draft : shown;

  /* An empty description is an answer here, so this asks whether the words
     changed rather than whether there are any. */
  const owes = typed && draft !== value && draft !== base.current;

  async function save(words: string, from: string) {
    const asked = taskId;
    setSending(words);
    const answer = await onCommit(words, from);
    // An answer about the task before this one has nothing to draw here.
    if (task.current !== asked) return;
    setSending(null);
    setMine(unsavedOf(answer, words, from));
  }

  /* The same missing blur as the title, with the same base, and the same
     refusal nobody is left to see. An upload dies with the tab, so its line
     is not part of what is saved. */
  const leaving = withoutUploadLines(draft);
  useSaveOnLeave(() =>
    typed && leaving !== value && leaving !== base.current
      ? {
          method: "PATCH",
          url: `/api/tasks/${taskId}`,
          body: { description: leaving, baseDescription: base.current },
        }
      : /* Words that failed to save are still owed, on their own base. */
        mine?.failed && mine.words !== value
        ? {
            method: "PATCH",
            url: `/api/tasks/${taskId}`,
            body: { description: mine.words, baseDescription: mine.from },
          }
        : null,
  );

  /* Escape throws the draft away, and the blur it ends with saves nothing. */
  const thrown = useRef(false);

  function close(words = draft) {
    setTyped(false);
    if (words !== value && words !== base.current) void save(words, base.current);
  }

  /* The last file is in. The box hands over its words as they are now,
     because this render's draft still holds the upload line. */
  function uploaded(count: number, words?: string) {
    setUploading(count);
    if (count > 0 || !held.current) return;
    held.current = false;
    // Somebody who came back into the box is still writing.
    if (words !== undefined && !ref.current?.owns?.(document.activeElement)) close(words);
  }

  /* A file on its way lives in the editor, so the box stays open for it. */
  const reading = locked && uploading === 0;

  function lock() {
    // The words typed are saved first, as a blur saves them.
    if (owes) close();
    setAsked(false);
    setReadMode(true);
  }
  function unlock() {
    setAsked(false);
    wake.current = true;
    setReadMode(false);
  }

  return (
    <div className={`${styles.block} ${styles.descBlock}`}>
      <div className={styles.blockHead}>
        <Label>Description</Label>
        {/* By the word it locks, so it reads as part of the heading. */}
        <IconButton
          label="Read mode"
          title={locked ? "Edit description" : "Read mode"}
          aria-pressed={locked}
          disabled={uploading > 0}
          className={`${styles.readLock} ${locked ? styles.iconButtonOn : ""}`}
          data-testid="read-mode"
          onClick={() => (locked ? unlock() : lock())}
        >
          <LockIcon shut={locked} />
        </IconButton>
        {reading && (
          <span className={styles.readWord} data-testid="read-mode-word">
            Read mode
          </span>
        )}
        <span className={styles.spacer} />
        {/* Locked, there is nothing to save and nothing written in Markdown. */}
        {!reading && (
          <span className={styles.hint}>
            {/* Shown with the focus, so the browser has the word by then.
                The words come first, so the MD that stays holds the edge. */}
            <span className={styles.hintWords}>{`${mod ?? "Ctrl"} + Enter saves`}</span>
            <span className={styles.kbd} title="Written in Markdown">
              MD
            </span>
          </span>
        )}
      </div>
      {mine !== null ? (
        <ChangedWhileTyping
          theirs={value}
          mine={mine.words}
          by={changedBy}
          failed={mine.failed}
          onKeep={() => {
            setMine(null);
            void save(mine.words, againFrom(mine, value));
          }}
          onTake={() => setMine(null)}
        />
      ) : reading ? (
        <>
          {asked && (
            <div
              className={styles.readStrip}
              role="status"
              data-testid="read-mode-said"
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                // The strip is answered: the panel stays open.
                e.preventDefault();
                e.stopPropagation();
                setAsked(false);
              }}
            >
              <span className={styles.readStripWords}>
                Read mode is on, so this can&apos;t be edited.
              </span>
              <Button variant="ghost" className={styles.readEdit} onClick={unlock}>
                <PencilIcon />
                Edit
              </Button>
            </div>
          )}
          <div
            className={`${styles.descEditor} ${styles.descLive} ${styles.descRead}`}
            data-testid="description-read"
            onClick={(e) => {
              // A link, a file or a picture answers the press itself.
              if ((e.target as Element).closest?.("a, img, video, button, summary, input")) return;
              // Somebody selecting words to copy is reading.
              if (window.getSelection()?.toString()) return;
              setAsked(true);
            }}
          >
            {shown.trim() && <Markdown text={shown} links={links} files={files} people={people} />}
          </div>
        </>
      ) : (
        <MarkdownBox
          key={taskId}
          autoFocus={() => wake.current}
          boxRef={ref}
          live
          preview={preview}
          taskId={taskId}
          send={counted}
          className={`${styles.descEditor} ${styles.descLive}`}
          value={text}
          placeholder="Add a description…"
          waiting={
            text.trim() ? (
              <Markdown text={text} links={links} files={files} people={people} />
            ) : (
              <span className={styles.descEmpty}>Add a description…</span>
            )
          }
          onChange={typing}
          onUploading={uploaded}
          onUploaded={() => void reload()}
          onFocus={() => {
            held.current = false;
            wake.current = false;
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
            if (thrown.current) {
              thrown.current = false;
              return;
            }
            if (uploading > 0) {
              /* The box keeps the line, but what was typed is saved now: a
                 panel closed before the file lands raises no second blur.
                 The file's line follows when it is ready. */
              held.current = true;
              if (typed && leaving !== value && leaving !== base.current) {
                const from = base.current;
                base.current = leaving;
                void save(leaving, from);
              }
            } else if (owes) close();
            else close(value);
          }}
          onKeyDown={(e) => {
            if (isEnter(e) && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              (e.target as HTMLElement).blur();
            }
            if (e.key === "Escape") {
              /* The saved words go back in, and the blur that leaves the box
                 is told to save nothing: a blur that saved would be the
                 title's bug. */
              e.preventDefault();
              thrown.current = true;
              setDraft(value);
              setTyped(false);
              (e.target as HTMLElement).blur();
            }
          }}
        />
      )}
      <EditingSign said={sign} />
    </div>
  );
});
