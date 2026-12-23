"use client";

import { isEnter } from "@/lib/enter";
import { useMemo, useRef, useState } from "react";
import { editedText } from "@/lib/leave";
import { useSaveOnLeave } from "@/components/ui/useSaveOnLeave";
import { MarkdownBox } from "../MarkdownBox";
import { previewContextFor } from "@/lib/live-context";
import type { TextBox } from "../Mentions";
import { MentionText } from "../MentionText";
import { useCardLook } from "../store";
import styles from "../panel.module.css";
import {
  type Saved,
  type Unsaved,
  againFrom,
  unsavedOf,
  ChangedWhileTyping,
  useSayField,
  EditingSign,
} from "./shared";

export function TitleField({
  taskId,
  value,
  changedBy,
  sign,
  inField,
  onCommit,
  onLeave,
  focusOnOpen,
}: {
  taskId: string;
  value: string;
  changedBy: string | null;
  sign: string | null;
  inField: (field: string | null) => void;
  onCommit: (text: string, base: string) => Promise<Saved>;
  onLeave: () => void;
  /** False when the panel was opened to answer, and the comment box takes it. */
  focusOnOpen: boolean;
}) {
  const [focused, setFocused] = useState(false);
  /* The focus the opening put here, before anybody touched the box. Opening a
     task is reading it, so it tells nobody "is editing the title", and one
     Escape still closes the panel as it did before the title took the focus. */
  const [arrived, setArrived] = useState(false);
  /* A task that opens puts the focus on its title, so a keyboard lands on the
     task it asked for and a screen reader reads its name. A phone is left
     alone: there the focus would push a keyboard up over the panel. The box
     is a lazy editor, so it takes the focus as it mounts. */
  const [autoFocus] = useState(
    () =>
      focusOnOpen &&
      typeof window !== "undefined" &&
      !window.matchMedia?.("(pointer: coarse)").matches,
  );
  const opening = useRef(autoFocus);
  /* The editor lands a moment after the panel opens. If the focus moved on
     in that moment, to a box somebody pressed, the title leaves it there. */
  const [focusBefore] = useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );
  const takeFocus = () => {
    const now = document.activeElement;
    const kept = autoFocus && (now === focusBefore || now === document.body || now === null);
    opening.current = kept;
    return kept;
  };
  useSayField(focused && !arrived ? "title" : null, inField);
  const [draft, setDraft] = useState(value);
  /* Whether this tab typed in the box since its last save. A click is not an
     edit: the draft it leaves behind goes stale the moment an agent or
     another person renames the task, and writing it back would undo them. */
  const [typed, setTyped] = useState(false);
  /* The title the typing started from. The save sends it, and the server
     writes only if the title still says it. */
  const base = useRef(value);
  /* The words on their way, shown until the answer lands, so the old title
     does not come back for the length of one round trip. */
  const [sending, setSending] = useState<string | null>(null);
  /* Words a save did not write: refused because the title changed under
     them, or failed on the way. */
  const [mine, setMine] = useState<Unsaved | null>(null);
  const ref = useRef<TextBox>(null);
  /* The title draws its chips as the page does, from the same people. */
  const { people } = useCardLook();
  const preview = useMemo(() => previewContextFor([], null, () => {}, people), [people]);

  function startTyping() {
    if (!typed) base.current = sending ?? value;
    setTyped(true);
    setArrived(false);
  }

  /* Escape blurs the field, and the blur is what saves. The draft is state, so
     it still holds the thrown-away words while that blur runs; a ref changes
     at once, so the blur reads this instead. Focusing the field again clears
     it. */
  const thrown = useRef(false);

  /* The field shows what the task says, and the draft only while somebody is
     writing in it. A title another person changed is therefore on screen at
     once, even under a cursor that typed nothing, and never has to be copied
     into the draft afterwards. */
  const text = typed ? draft : (sending ?? value);

  /* The words that still need a save: trimmed, and different both from what
     the typing started from and from what the title says now. */
  function unsaved() {
    const edit = editedText(draft, value);
    return edit && edit !== base.current ? edit : null;
  }

  async function save(edit: string, from: string) {
    setSending(edit);
    const answer = await onCommit(edit, from);
    setSending(null);
    setMine(unsavedOf(answer, edit, from));
  }

  /* The blur that saves this field never comes when the tab is closed on it,
     so the same words go out on the way off the page. Escape throws them
     away, and a box nobody typed in has nothing to send. It carries the base
     too. A refusal then cannot be shown, because the tab is gone, and that is
     accepted: whoever saved first keeps their words. */
  useSaveOnLeave(() => {
    // Words that failed to save are still owed, on their own base.
    if (mine?.failed && mine.words !== value)
      return {
        method: "PATCH",
        url: `/api/tasks/${taskId}`,
        body: { title: mine.words, baseTitle: mine.from },
      };
    if (!typed || thrown.current) return null;
    const edit = unsaved();
    return edit
      ? {
          method: "PATCH",
          url: `/api/tasks/${taskId}`,
          body: { title: edit, baseTitle: base.current },
        }
      : null;
  });

  if (mine !== null)
    return (
      <>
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
        <EditingSign said={sign} />
      </>
    );

  return (
    <>
      {/* One line of plain words in storage, drawn as a live line, so a
          name reads as a chip while somebody writes too. A name picked from
          the list is typing, so the blur, or the closed tab, saves it. */}
      <div onPointerDown={() => setArrived(false)}>
        <MarkdownBox
          taskId={taskId}
          value={text}
          send={(write) => write()}
          live
          line
          preview={preview}
          boxRef={ref}
          className={styles.title}
          data-testid="task-title"
          aria-label="Title"
          autoFocus={takeFocus}
          waiting={<MentionText text={text} people={people} />}
          onChange={(next) => {
            setDraft(next);
            startTyping();
          }}
          onFocus={() => {
            setArrived(opening.current);
            opening.current = false;
            thrown.current = false;
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
            setArrived(false);
            setTyped(false);
            if (!typed || thrown.current) return;
            const edit = unsaved();
            if (edit) void save(edit, base.current);
          }}
          onKeyDown={(e) => {
            const box = e.target as HTMLElement;
            if (isEnter(e)) {
              e.preventDefault();
              box.blur();
            }
            if (e.key === "Escape" && arrived && !typed) {
              e.preventDefault();
              onLeave();
              return;
            }
            if (e.key === "Escape") {
              thrown.current = true;
              box.blur();
            }
          }}
        />
      </div>
      <EditingSign said={sign} />
    </>
  );
}
