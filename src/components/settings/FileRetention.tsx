"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useBoard } from "@/components/board/store";
import { ConfirmRow } from "@/components/ui/ConfirmRow";
import { Field, Input, Select } from "@/components/ui/Form";
import { Row } from "@/components/ui/Layout";
import { useSaveOnLeave } from "@/components/ui/useSaveOnLeave";
import { formatBytes } from "@/lib/attachments";
import { api } from "@/lib/client";
import {
  DEFAULT_FILE_RETENTION,
  FILE_KIND_WORDS,
  FILE_KINDS,
  readFileRetention,
  readRetention,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
  type FileKind,
  type Retention,
} from "@/lib/file-retention";
import styles from "./settings.module.css";

const CHOICES = [
  { value: "keep", label: "Keep" },
  { value: "delete", label: "Delete after" },
];

/* The days a box holds, as a rule, or null when they are not one. */
function daysOf(text: string): number | null {
  const n = /^\s*\d+\s*$/.test(text) ? Number(text) : NaN;
  const rule = readRetention(n);
  return typeof rule === "number" ? rule : null;
}

type Due = { files: number; bytes: number; tasks: number };

/** "This removes 14 files (820.0 MiB) from 6 archived tasks now." */
export function dueQuestion(due: Due): string {
  const files = `${due.files} ${due.files === 1 ? "file" : "files"}`;
  const tasks = `${due.tasks} archived ${due.tasks === 1 ? "task" : "tasks"}`;
  return `This removes ${files} (${formatBytes(due.bytes)}) from ${tasks} now.`;
}

/**
 * How long an archived task keeps each kind of file: one row a kind. The
 * hourly sweep reads these rules. A change that would remove files now asks
 * first, in the row, with the numbers the server counts by the sweep's own
 * rule; one that removes nothing saves as any field does.
 */
export function FileRetentionRows({ canEdit }: { canEdit: boolean }) {
  const { data, notify, refresh, send } = useBoard();
  const router = useRouter();
  /* Read again here, as the server reads it: a board that carries an older
     or partial answer still draws every kind. */
  const saved = readFileRetention(data.project.fileRetention);
  const url = `/api/projects/${data.project.id}`;

  async function save(kind: FileKind, rule: Retention, apply = false) {
    try {
      /* `apply` is the yes to the question: the server sweeps this project
         before it answers, so the files go now and not within the hour. */
      await send.patch(url, { fileRetention: { [kind]: rule }, ...(apply ? { apply } : {}) });
      await refresh();
      router.refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not save.");
    }
  }

  return (
    <>
      {FILE_KINDS.map((kind) => (
        <RetentionRow
          key={kind}
          kind={kind}
          saved={saved[kind]}
          url={url}
          canEdit={canEdit}
          save={(rule, apply) => save(kind, rule, apply)}
        />
      ))}
    </>
  );
}

function RetentionRow({
  kind,
  saved,
  url,
  canEdit,
  save,
}: {
  kind: FileKind;
  saved: Retention;
  url: string;
  canEdit: boolean;
  save: (rule: Retention, apply?: boolean) => Promise<void>;
}) {
  const { notify } = useBoard();
  const words = FILE_KIND_WORDS[kind];
  const [days, setDays] = useState(typeof saved === "number" ? String(saved) : "");
  /* Whether this tab typed in the box since its last save: a box that only
     mirrors the saved days must never write them back. */
  const [typed, setTyped] = useState(false);
  /* A pick waits for its answer, so a second pick cannot flip it back. */
  const [picking, setPicking] = useState(false);
  const shown = typed ? days : typeof saved === "number" ? String(saved) : days;
  const edit = typed ? daysOf(days) : null;
  const owed = edit !== null && edit !== saved ? edit : null;
  /* The rule a blur or a pick would save, while the row asks about it. */
  const [asking, setAsking] = useState<{ rule: number; due: Due } | null>(null);
  /* Only the newest count may raise the question: one that comes back after
     the box changed again was about other days. */
  const asked = useRef(0);
  /*
   * A closed tab cannot ask, so it sends only days longer than the saved
   * ones. A longer rule removes nothing the saved one would not remove
   * within the hour; a shorter one may, and nobody said yes to that.
   */
  useSaveOnLeave(() =>
    owed !== null && typeof saved === "number" && owed > saved
      ? { method: "PATCH", url, body: { fileRetention: { [kind]: owed } } }
      : null,
  );

  /* A rule that keeps saves at once. One that deletes asks the server what
     it would remove now: nothing saves it, anything raises the question. */
  async function propose(rule: Retention) {
    if (rule === "keep") return save(rule);
    const ask = ++asked.current;
    let due: Due;
    try {
      due = await api.get<Due>(`${url}/files/due?${kind}=${rule}`);
    } catch (err) {
      if (ask !== asked.current) return;
      setDays(typeof saved === "number" ? String(saved) : "");
      throw err;
    }
    if (ask !== asked.current) return;
    if (due.files === 0) return save(rule);
    setAsking({ rule, due });
  }

  async function pick(value: string) {
    if (picking) return;
    /* Delete starts at the days in the box, or the kind's own default, or a
       month for a kind whose default is to keep. */
    const fallback = DEFAULT_FILE_RETENTION[kind];
    const rule: Retention =
      value === "keep" ? "keep" : (daysOf(shown) ?? (typeof fallback === "number" ? fallback : 30));
    if (rule === saved) return;
    setPicking(true);
    try {
      await propose(rule);
      setTyped(false);
      if (typeof rule === "number") setDays(String(rule));
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not count the files.");
    } finally {
      setPicking(false);
    }
  }

  if (asking) {
    return (
      <ConfirmRow
        question={dueQuestion(asking.due)}
        confirmLabel="Yes, apply"
        cancelLabel="Put it back"
        unasked
        pending={picking}
        onConfirm={() => {
          if (picking) return;
          setPicking(true);
          void save(asking.rule, true).finally(() => {
            setPicking(false);
            setAsking(null);
            setDays(String(asking.rule));
          });
        }}
        onCancel={() => {
          setAsking(null);
          setDays(typeof saved === "number" ? String(saved) : "");
        }}
      />
    );
  }

  return (
    <Row>
      <Field label={words} inline>
        <span className={styles.cadenceBox}>
          <Select
            aria-label={`${words}: keep or delete`}
            value={saved === "keep" ? "keep" : "delete"}
            options={CHOICES}
            disabled={!canEdit || picking}
            onChange={(value) => void pick(value)}
          />
          {saved !== "keep" && (
            <>
              <Input
                aria-label={`Days ${words.toLowerCase()} are kept after the task is archived`}
                inputMode="numeric"
                className={styles.cadenceInput}
                value={shown}
                disabled={!canEdit}
                onChange={(e) => {
                  setDays(e.target.value);
                  setTyped(true);
                }}
                onBlur={() => {
                  setTyped(false);
                  /* Days that are no rule go back to the saved ones. */
                  setDays(String(owed ?? saved));
                  if (owed !== null) {
                    void propose(owed).catch((err: unknown) =>
                      notify(err instanceof Error ? err.message : "Could not count the files."),
                    );
                  }
                }}
              />
              days after the task is archived
            </>
          )}
        </span>
      </Field>
      {typed && daysOf(days) === null && days.trim() !== "" && (
        <span className={styles.keyWarn} role="alert">
          A number of days from {RETENTION_MIN_DAYS} to {RETENTION_MAX_DAYS}.
        </span>
      )}
    </Row>
  );
}
