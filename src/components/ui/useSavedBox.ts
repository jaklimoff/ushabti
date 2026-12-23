"use client";

import { useRef, useState } from "react";
import { editedText, type LeaveSend } from "@/lib/leave";
import { useSaveOnLeave } from "./useSaveOnLeave";

/**
 * A box that saves on blur and shows what is saved until somebody types.
 *
 * A box that copied the saved value once, as it mounted, held the old words
 * after another tab changed them, and its next blur or a closed tab put them
 * back. So the draft exists only while this tab types: the box draws
 * `saved` otherwise, and `edit` is null until a key was pressed.
 *
 * `edit` is what the blur and the leave both owe, so they cannot disagree.
 * `base` is the saved text the typing started from, for a write that the
 * server refuses when the text moved under it.
 *
 * Words on their way are drawn until their answer lands, so the box does
 * not flick back to the old value while the save is out. When the save is
 * refused the box draws the saved value again: a refused value must not sit
 * there as if it were saved.
 */
export function useSavedBox({
  saved,
  save,
  editOf = editedText,
  leave,
}: {
  saved: string;
  /** Writes an edit. It answers for its own failure; the box only waits. */
  save: (edit: string, base: string) => Promise<unknown>;
  /** The edit the draft makes of the saved text, or null for none. */
  editOf?: (draft: string, saved: string) => string | null;
  /** What a closed tab sends for an edit. Without it a closed tab sends nothing. */
  leave?: (edit: string, base: string) => LeaveSend;
}) {
  const [draft, setDraft] = useState(saved);
  const [typed, setTyped] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const base = useRef(saved);
  /* Which save an answer belongs to: an older one must not end a newer wait. */
  const asked = useRef(0);

  const edit = typed ? editOf(draft, saved) : null;
  useSaveOnLeave(() => (edit !== null && leave ? leave(edit, base.current) : null));

  /** Stops the typing, and answers what it owed. The box shows what is saved again. */
  function drop(): string | null {
    setTyped(false);
    return edit;
  }

  async function send(text: string, from = base.current) {
    const mine = ++asked.current;
    setTyped(false);
    setSending(text);
    try {
      await save(text, from);
    } finally {
      if (asked.current === mine) setSending(null);
    }
  }

  return {
    value: typed ? draft : (sending ?? saved),
    edit,
    typed,
    change(text: string) {
      if (!typed) base.current = sending ?? saved;
      setDraft(text);
      setTyped(true);
    },
    /** The blur: sends what this tab typed, and nothing when it typed nothing. */
    blur() {
      const owed = drop();
      if (owed !== null) void send(owed);
    },
    drop,
    send,
  };
}
