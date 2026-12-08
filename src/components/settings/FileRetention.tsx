"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useBoard } from "@/components/board/store";
import { Field, Input, Select } from "@/components/ui/Form";
import { Row } from "@/components/ui/Layout";
import { useSaveOnLeave } from "@/components/ui/useSaveOnLeave";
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

/**
 * How long an archived task keeps each kind of file: one row a kind. Nothing
 * removes a file yet; this stores the rule the sweep will read.
 */
export function FileRetentionRows({ canEdit }: { canEdit: boolean }) {
  const { data, notify, refresh, send } = useBoard();
  const router = useRouter();
  /* Read again here, as the server reads it: a board that carries an older
     or partial answer still draws every kind. */
  const saved = readFileRetention(data.project.fileRetention);
  const url = `/api/projects/${data.project.id}`;

  async function save(kind: FileKind, rule: Retention) {
    try {
      await send.patch(url, { fileRetention: { [kind]: rule } });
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
          save={(rule) => save(kind, rule)}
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
  save: (rule: Retention) => Promise<void>;
}) {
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
  useSaveOnLeave(() =>
    owed !== null ? { method: "PATCH", url, body: { fileRetention: { [kind]: owed } } } : null,
  );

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
      await save(rule);
      setTyped(false);
      if (typeof rule === "number") setDays(String(rule));
    } finally {
      setPicking(false);
    }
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
                  if (owed !== null) void save(owed);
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
