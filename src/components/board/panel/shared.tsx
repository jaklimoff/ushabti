"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Button";
import type { TaskKeyLinks } from "../key-links";
import { readKeyFacts } from "@/lib/key-chips";
import { type FileFacts } from "@/lib/uploads";
import { previewContextFor } from "@/lib/live-context";
import { useCardLook } from "../store";
import styles from "../panel.module.css";

/* Sends one write of the panel's, watched until it is answered. */
export type Counted = <T>(write: () => Promise<T>) => Promise<T>;

/** What a comment reads of its project, held still while those words do. */
export type PanelProject = { id: string; name: string; role: string };

/**
 * What a text save comes back with. `changed` means somebody else wrote the
 * field after this tab started typing, so nothing was written.
 */
export type Saved = "saved" | "changed" | "failed";

/**
 * Words a save did not write, held where the box was. They keep the base they
 * were typed from: a try again after a failure sends that base, so a change
 * somebody made meanwhile is still met as a refusal.
 */
export type Unsaved = { words: string; from: string; failed: boolean };

/** What a save that did not write leaves on screen, or nothing. */
export function unsavedOf(answer: Saved, words: string, from: string): Unsaved | null {
  return answer === "saved" ? null : { words, from, failed: answer === "failed" };
}

/** The base a second try sends: its own after a failure, the saved text after a refusal. */
export function againFrom(unsaved: Unsaved, saved: string): string {
  return unsaved.failed ? unsaved.from : saved;
}

/**
 * A text save that was refused, asked in place. The field turns into the
 * question the way a row does in `ConfirmRow`: the board has no dialogs, and
 * the answer belongs where the words are. It shows the saved text above the
 * words that were not saved, so the choice is made with both in view.
 *
 * The saved text is read live. If a third change lands while this is open,
 * the text above moves with it, and **Keep mine** sends against that one.
 *
 * A save that failed, as during a deploy, asks in the same block: the words
 * stay, and **Try again** sends them as they were typed.
 */
export function ChangedWhileTyping({
  theirs,
  mine,
  by,
  failed = false,
  onKeep,
  onTake,
}: {
  theirs: string;
  mine: string;
  by: string | null;
  failed?: boolean;
  onKeep: () => void;
  onTake: () => void;
}) {
  /* Escape answers nothing here: either answer throws somebody's words away,
     and the panel would close on the key and take the unsaved words with it.
     So the key stops at the question, as it does in a `ConfirmRow`. */
  function holdEscape(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div
      className={styles.changed}
      role="group"
      aria-label={failed ? "This did not save" : "This changed while you typed"}
      data-testid={failed ? "save-failed" : "changed-while-typing"}
      onKeyDown={holdEscape}
    >
      <span className={styles.changedSay}>
        {failed
          ? "This did not save. Your words are here."
          : `This changed while you typed${by ? `. ${by} saved it first` : ""}.`}
      </span>
      {!failed && (
        <>
          <span className={styles.changedLabel}>Saved</span>
          <div className={styles.changedText} data-testid="changed-theirs">
            {theirs || "Nothing"}
          </div>
        </>
      )}
      <span className={styles.changedLabel}>Yours</span>
      <div className={styles.changedText} data-testid="changed-mine">
        {mine || "Nothing"}
      </div>
      <div className={styles.changedActions}>
        <Button autoFocus onClick={onKeep}>
          {failed ? "Try again" : "Keep mine"}
        </Button>
        <Button variant="ghost" onClick={onTake}>
          {failed ? "Throw away" : "Take theirs"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Says which field this tab is typing in while `field` is set, and that it
 * left when it is not. The cleanup is what covers a box that closes without a
 * blur, as the description does on Escape.
 */
export function useSayField(field: string | null, inField: (field: string | null) => void) {
  useEffect(() => {
    if (!field) return;
    inField(field);
    return () => inField(null);
  }, [field, inField]);
}

/**
 * Who else is typing in this field. Words only, in the same place under every
 * kind of field, and nothing is disabled: the save guard answers the rare
 * case where both save.
 */
export function EditingSign({ said, item = false }: { said: string | null; item?: boolean }) {
  if (!said) return null;
  return (
    <div
      className={`${styles.editing} ${item ? styles.editingItem : ""}`}
      data-testid="editing-sign"
      role="status"
    >
      {said}
    </div>
  );
}

/** Two links of a chain: the offer is a link, not one more checklist box. */
export function LinkIcon({ bare = false }: { bare?: boolean }) {
  return (
    <svg
      aria-hidden
      className={bare ? undefined : styles.linkIcon}
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
    >
      <path
        d="M6 8a2.5 2.5 0 003.5 0l2-2A2.5 2.5 0 008 2.5l-.8.8M8 6a2.5 2.5 0 00-3.5 0l-2 2A2.5 2.5 0 006 11.5l.8-.8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The tick in a done box. Drawn, because a glyph sits off centre at 14px. */
export function Tick({ size = 10 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 10 10" fill="none">
      <path
        d="M2 5.2l2 2L8 3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/* The page draws files and keys from these, so a live box does too. Both
   lists change with a board read, not with a key pressed in the box. */
export function usePreview(files: FileFacts[], links: TaskKeyLinks, drawn = true) {
  const { projectId, projectKey, keys, facts, open } = links;
  const { people } = useCardLook();
  /* The box draws every key of the text as it is typed, so it reads them
     all. A comment's box is drawn only while it is edited, and until then a
     rename must not draw every comment again. */
  const written = useSyncExternalStore(
    drawn ? facts.subscribe : noFacts,
    drawn ? facts.written : noWords,
    drawn ? facts.written : noWords,
  );
  return useMemo(
    () =>
      previewContextFor(
        files,
        { projectId, projectKey, keys: keys ? keys.split(" ") : [], facts: readKeyFacts(written) },
        (key) => {
          open(key);
        },
        people,
      ),
    [files, projectId, projectKey, keys, written, open, people],
  );
}

const noFacts = () => () => {};
const noWords = () => "";

/* A state word reads in a sentence elsewhere; standing alone as a label it
   opens with a capital. */
export function firstUp(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}
