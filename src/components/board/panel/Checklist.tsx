"use client";

import { isEnter } from "@/lib/enter";
import { Fragment, useCallback, useLayoutEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { editedText } from "@/lib/leave";
import { checklistField } from "@/lib/presence";
import type { ChecklistItemDTO } from "@/lib/types";
import { IconButton } from "@/components/ui/Button";
import { isSteppingAway } from "@/components/ui/stepAway";
import { useSaveOnLeave } from "@/components/ui/useSaveOnLeave";
import styles from "../panel.module.css";
import { Label } from "@/components/ui/Form";
import { Meter } from "@/components/ui/Layout";
import {
  type Counted,
  type Unsaved,
  againFrom,
  ChangedWhileTyping,
  useSayField,
  EditingSign,
  Tick,
} from "./shared";
import { errorText } from "@/lib/error-text";

export function Checklist({
  taskId,
  items,
  loading,
  reload,
  counted,
  onError,
  signOf,
  inField,
}: {
  taskId: string;
  items: ChecklistItemDTO[];
  loading: boolean;
  reload: () => Promise<void>;
  counted: Counted;
  onError: (message: string) => void;
  signOf: (itemId: string) => string | null;
  inField: (field: string | null) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  useSayField(editingId ? checklistField(editingId) : null, inField);
  const editBox = useRef<HTMLInputElement>(null);
  /* The panel draws a new list when another task opens. A browser can blur
     the box as it is taken away, and a draft posted then would land on a
     task nobody is looking at. The cleanup runs before the box goes. */
  const gone = useRef(false);
  useLayoutEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  /* Only what this tab typed may be written back, as everywhere else. */
  const [typed, setTyped] = useState(false);
  /* The words the open box started from. The box holds its own words and
     does not follow a change that lands while it is open, so the base is what
     it opened with rather than what the item says when the typing starts. */
  const base = useRef("");
  /* Words a save did not write: refused because the item changed under them,
     or failed on the way. There is no feed line for an item's words, so the
     question names nobody. */
  const [changed, setChanged] = useState<(Unsaved & { id: string }) | null>(null);

  /* One item is edited at a time, so opening or closing a box starts the
     question again. */
  function editItem(item: ChecklistItemDTO | null) {
    setEditingId(item?.id ?? null);
    setTyped(false);
    if (item) {
      base.current = item.text;
      setChanged(null);
    }
  }
  /* A box ticks before the server answers. The change is kept beside the list
     it was made on, so the next read of the task replaces both at once: a list
     that came back is never drawn under a tick it already carries. */
  const [edited, setEdited] = useState<{
    of: ChecklistItemDTO[];
    list: ChecklistItemDTO[];
  } | null>(null);
  const local = edited?.of === items ? edited.list : items;

  const change = useCallback(
    (next: (list: ChecklistItemDTO[]) => ChecklistItemDTO[]) => {
      setEdited((current) => ({
        of: items,
        list: next(current?.of === items ? current.list : items),
      }));
    },
    [items],
  );

  const done = local.filter((i) => i.done).length;

  /* One item is edited at a time, and its box holds its own words, so the
     leave reads that box. An emptied box deletes the item on blur; leaving
     the page must not, because a delete is not a save. */
  useSaveOnLeave(() => {
    // Words that failed to save are still owed, on their own base.
    const owed = changed?.failed ? local.find((i) => i.id === changed.id) : undefined;
    if (changed && owed && owed.text !== changed.words && editingId !== owed.id)
      return {
        method: "PATCH",
        url: `/api/checklist/${owed.id}`,
        body: { text: changed.words, baseText: changed.from },
      };
    const item = local.find((i) => i.id === editingId);
    if (!item || !typed) return null;
    const edit = editedText(editBox.current?.value ?? "", item.text);
    /* The base goes too. A refusal here cannot be shown, because the tab is
       gone, and that is accepted: whoever saved first keeps their words. */
    return edit && edit !== base.current
      ? {
          method: "PATCH",
          url: `/api/checklist/${item.id}`,
          body: { text: edit, baseText: base.current },
        }
      : null;
  });

  async function saveText(id: string, text: string, from: string) {
    try {
      await counted(() => api.patch(`/api/checklist/${id}`, { text, baseText: from }));
    } catch (err) {
      const failed = !(err instanceof ApiError && err.status === 409);
      setChanged({ id, words: text, from, failed });
      if (failed) onError(errorText(err, "The checklist did not save."));
    }
    await reload();
  }

  async function run(work: () => Promise<unknown>) {
    try {
      await counted(work);
      await reload();
    } catch (err) {
      onError(errorText(err, "The checklist did not save."));
      await reload();
    }
  }

  return (
    <div className={`${styles.block} ${styles.checklist}`}>
      <div className={styles.blockHead}>
        <Label>Checklist</Label>
        <span className={styles.spacer} />
        {local.length > 0 && (
          <span
            className={`${styles.count} ${
              done === local.length ? styles.countAll : done > 0 ? styles.countSome : ""
            }`}
          >
            {done} / {local.length}
          </span>
        )}
      </div>

      {local.length > 0 && (
        <Meter
          className={styles.progress}
          done={done}
          total={local.length}
          color={done === local.length ? "var(--shipped)" : undefined}
        />
      )}

      {loading && local.length === 0 && <span className={styles.quiet}>Loading…</span>}

      {local.map((item) => (
        <Fragment key={item.id}>
          <div className={styles.check}>
            <button
              className={`${styles.box} ${item.done ? styles.boxOn : ""}`}
              aria-label={item.done ? "Mark as open" : "Mark as done"}
              onClick={() => {
                change((list) => list.map((i) => (i.id === item.id ? { ...i, done: !i.done } : i)));
                void run(() => api.patch(`/api/checklist/${item.id}`, { done: !item.done }));
              }}
            >
              {item.done && <Tick />}
            </button>
            {changed?.id === item.id ? (
              <ChangedWhileTyping
                theirs={item.text}
                mine={changed.words}
                by={null}
                failed={changed.failed}
                onKeep={() => {
                  setChanged(null);
                  void saveText(item.id, changed.words, againFrom(changed, item.text));
                }}
                onTake={() => setChanged(null)}
              />
            ) : editingId === item.id ? (
              <input
                ref={editBox}
                className={styles.checkInput}
                aria-label="Checklist item"
                autoFocus
                defaultValue={item.text}
                onChange={() => setTyped(true)}
                onBlur={(e) => {
                  const text = e.target.value.trim();
                  const from = base.current;
                  editItem(null);
                  /* A step away is not a delete, as a closed tab is not. */
                  if (!text) {
                    if (!isSteppingAway()) void run(() => api.del(`/api/checklist/${item.id}`));
                  } else if (text !== item.text && text !== from)
                    void saveText(item.id, text, from);
                }}
                onKeyDown={(e) => {
                  if (isEnter(e)) (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") editItem(null);
                }}
              />
            ) : (
              <span
                className={`${styles.checkText} ${item.done ? styles.checkDone : ""}`}
                onClick={() => editItem(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  // Space would scroll the panel as well as open the box.
                  e.preventDefault();
                  editItem(item);
                }}
              >
                {item.text}
              </span>
            )}
            <IconButton
              danger
              className={styles.checkRemove}
              label={`Remove ${item.text}`}
              title="Remove"
              onClick={() => {
                change((list) => list.filter((i) => i.id !== item.id));
                void run(() => api.del(`/api/checklist/${item.id}`));
              }}
            >
              ✕
            </IconButton>
          </div>
          <EditingSign said={signOf(item.id)} item />
        </Fragment>
      ))}

      {adding ? (
        <div className={styles.check}>
          <span className={styles.boxDash} />
          <input
            className={styles.checkInput}
            aria-label="New checklist item"
            autoFocus
            value={draft}
            placeholder="What has to be true?"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (gone.current) return;
              const text = draft.trim();
              setDraft("");
              setAdding(false);
              /* An item that was never added is not an edit, so a step away
                 throws it away rather than add it. */
              if (text && !isSteppingAway())
                void run(() => api.post(`/api/tasks/${taskId}/checklist`, { text }));
            }}
            onKeyDown={(e) => {
              if (isEnter(e)) {
                const text = draft.trim();
                if (text) {
                  setDraft("");
                  void run(() => api.post(`/api/tasks/${taskId}/checklist`, { text }));
                }
                e.preventDefault();
              }
              if (e.key === "Escape") {
                setDraft("");
                setAdding(false);
              }
            }}
          />
        </div>
      ) : (
        <button className={styles.addItem} onClick={() => setAdding(true)}>
          <span className={styles.boxDash} />
          Add item
        </button>
      )}
    </div>
  );
}
