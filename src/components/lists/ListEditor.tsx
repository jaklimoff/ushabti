"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { api } from "@/lib/client";
import { editedText, type LeaveSend } from "@/lib/leave";
import { LAST_SOURCE, SOURCES_FULL, SOURCES_MAX } from "@/lib/lists";
import type { SourceShape } from "@/lib/lists-load";
import type { FilterRule } from "@/lib/types";
import { RuleChips } from "@/components/board/Filters";
import { Button, ButtonPageLink, IconButton } from "@/components/ui/Button";
import { ConfirmRow, useConfirm } from "@/components/ui/ConfirmRow";
import { Field, Input, Label } from "@/components/ui/Form";
import { useSaveOnLeave } from "@/components/ui/useSaveOnLeave";
import type { SessionUser } from "@/components/ui/UserMenu";
import { ListBar } from "./ListPage";
import { AppCrumb } from "@/components/ui/AppBar";
import { PageHead, PageShell } from "@/components/ui/Layout";
import { ProjectMark } from "@/components/ui/Marks";
import { ProjectTiles, type TileProject } from "./ProjectTiles";
import styles from "./lists.module.css";

type Project = TileProject;

/**
 * A saved list's name and its sources. The name saves on blur, as every
 * field does; each source is a project and the board's own filter chips.
 * Deleting the list asks in place, and takes no task with it. A new list is
 * made on its own page, `NewList`. `hidden` counts the sources of projects
 * the person left, which are not drawn but still keep the list from emptying.
 */
export function ListEditor({
  user,
  list,
  sources: initial,
  hidden = 0,
  projects,
}: {
  user: SessionUser;
  list: { id: string; name: string };
  sources: SourceShape[];
  hidden?: number;
  projects: Project[];
}) {
  const router = useRouter();
  const [name, setName] = useState(list.name);
  const [saved, setSaved] = useState(list.name);
  /* Only what somebody typed here is owed on a closed tab. */
  const [typed, setTyped] = useState(false);
  const [sources, setSources] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const asking = useConfirm();
  /* Each source's writes are numbered, so an error from an older write does
     not speak over a newer one. */
  const writes = useRef(new Map<string, number>());

  const nameSend = (): LeaveSend | null => {
    const text = editedText(name, saved);
    return text ? { method: "PATCH", url: `/api/lists/${list.id}`, body: { name: text } } : null;
  };

  useSaveOnLeave(() => (typed ? nameSend() : null));

  /* Each rename is numbered, so only the newest answer moves the name. The
     name shown in the crumb stays what the server holds until it answers. */
  const renames = useRef(0);

  async function saveName() {
    const send = nameSend();
    setTyped(false);
    if (!send) {
      if (!name.trim()) setName(saved);
      return;
    }
    const text = (send.body as { name: string }).name;
    const before = saved;
    const n = ++renames.current;
    setName(text);
    setError(null);
    try {
      await api.patch(send.url, send.body);
      if (renames.current === n) setSaved(text);
    } catch (err) {
      if (renames.current !== n) return;
      setName(before);
      setError(err instanceof Error ? err.message : "Could not save the name.");
    }
  }

  function rulesSend(sourceId: string, rules: FilterRule[]): LeaveSend {
    return {
      method: "PATCH",
      url: `/api/lists/${list.id}/sources/${sourceId}`,
      body: { filters: { rules } },
    };
  }

  /* What the server holds for each source's rules, so a failed write puts
     back the saved rules and not a guess. */
  const savedRules = useRef(new Map<string, FilterRule[]>(initial.map((s) => [s.id, s.rules])));

  async function setRules(sourceId: string, rules: FilterRule[]) {
    setSources((all) => all.map((s) => (s.id === sourceId ? { ...s, rules } : s)));
    const n = (writes.current.get(sourceId) ?? 0) + 1;
    writes.current.set(sourceId, n);
    const send = rulesSend(sourceId, rules);
    try {
      await api.patch(send.url, send.body);
      savedRules.current.set(sourceId, rules);
    } catch (err) {
      if (writes.current.get(sourceId) === n) {
        const back = savedRules.current.get(sourceId) ?? [];
        setSources((all) => all.map((s) => (s.id === sourceId ? { ...s, rules: back } : s)));
        setError(err instanceof Error ? err.message : "Could not save the rules.");
      }
    }
  }

  async function removeSource(sourceId: string) {
    const index = sources.findIndex((s) => s.id === sourceId);
    const gone = sources[index];
    if (!gone) return;
    setSources((all) => all.filter((s) => s.id !== sourceId));
    try {
      await api.del(`/api/lists/${list.id}/sources/${sourceId}`);
    } catch (err) {
      /* The server keeps the source; put it back where it stood, with the
         rules it holds, into whatever the list is now. */
      const back = { ...gone, rules: savedRules.current.get(sourceId) ?? gone.rules };
      setSources((all) =>
        all.some((s) => s.id === sourceId)
          ? all
          : [...all.slice(0, index), back, ...all.slice(index)],
      );
      setError(err instanceof Error ? err.message : "Could not remove the project.");
    }
  }

  async function addSource(projectId: string) {
    if (adding) return;
    setAdding(true);
    setError(null);
    try {
      const { source } = await api.post<{ source: SourceShape }>(`/api/lists/${list.id}/sources`, {
        projectId,
      });
      savedRules.current.set(source.id, source.rules);
      setSources((all) => [...all, source]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the project.");
    } finally {
      setAdding(false);
    }
  }

  async function deleteList() {
    if (deleting) return;
    setDeleting(true);
    try {
      await api.del(`/api/lists/${list.id}`);
      router.push("/projects");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the list.");
      setDeleting(false);
    }
  }

  const offered = projects.filter((p) => !sources.some((s) => s.projectId === p.id));
  const last = sources.length + hidden <= 1;
  /* A source of a project the person left still counts on the server. */
  const full = sources.length + hidden >= SOURCES_MAX;
  /* A project the person left has no colour to read; it is not drawn anyway. */
  const colorOf = (id: string) => projects.find((p) => p.id === id)?.color ?? "var(--accent)";

  return (
    <div className={styles.page}>
      <ListBar
        user={user}
        trail={[
          <AppCrumb key="list" href={`/lists/${list.id}`}>
            {saved}
          </AppCrumb>,
          <AppCrumb key="here">Edit</AppCrumb>,
        ]}
      />
      <PageShell>
        <PageHead
          title="Edit list"
          actions={
            <ButtonPageLink variant="ghost" href={`/lists/${list.id}`} data-testid="list-open">
              Open list
            </ButtonPageLink>
          }
        />

        <Field label="Name">
          <Input
            block
            className={styles.nameBox}
            value={name}
            maxLength={80}
            aria-label="List name"
            data-testid="list-name"
            onChange={(e) => {
              setName(e.target.value);
              setTyped(true);
            }}
            onBlur={() => void saveName()}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </Field>

        {error && (
          <div className={styles.error} role="alert">
            {error}
          </div>
        )}

        <section className={styles.add} aria-labelledby="list-gathers">
          <Label id="list-gathers">What it gathers</Label>
          {sources.length + hidden === 0 && (
            <span className={styles.none} data-testid="list-needs-project">
              This list reads no project. Add one below.
            </span>
          )}
          <div className={styles.sources}>
            {sources.map((source) => (
              <section key={source.id} className={styles.source} data-testid="list-source-edit">
                <div className={styles.groupHead}>
                  <ProjectMark projectKey={source.key} color={colorOf(source.projectId)} />
                  <span className={styles.groupName}>{source.name}</span>
                  <span className={styles.spacer} />
                  <IconButton
                    label={`Remove ${source.name} from the list`}
                    title={last ? LAST_SOURCE : undefined}
                    disabled={last}
                    data-testid="list-source-remove"
                    onClick={() => void removeSource(source.id)}
                  >
                    ✕
                  </IconButton>
                </div>
                {source.rules.length === 0 && (
                  <span className={styles.none}>Every task of {source.key}.</span>
                )}
                <RuleChips
                  bare
                  properties={source.properties}
                  members={source.members}
                  former={source.former}
                  rules={source.rules}
                  onRules={(rules) => void setRules(source.id, rules)}
                  owed={(rules) => rulesSend(source.id, rules)}
                />
              </section>
            ))}
          </div>
        </section>

        <section className={styles.add} aria-labelledby="list-projects">
          <Label id="list-projects">Add a project</Label>
          {full ? (
            <span className={styles.none} data-testid="list-full">
              {SOURCES_FULL}
            </span>
          ) : offered.length === 0 ? (
            <span className={styles.none}>
              {projects.length === 0
                ? "You are on no project yet."
                : "Every project of yours is on this list."}
            </span>
          ) : (
            <ProjectTiles
              projects={offered}
              onPick={(id) => void addSource(id)}
              adds
              disabled={adding}
              testId="list-add-project"
            />
          )}
        </section>

        <div className={styles.danger}>
          {asking.asking ? (
            <ConfirmRow
              question={`Delete ${saved}? The tasks stay; only the list goes.`}
              confirmLabel="Delete list"
              onConfirm={() => asking.confirm(() => void deleteList())}
              onCancel={asking.cancel}
            />
          ) : (
            <Button variant="danger" disabled={deleting} onClick={asking.ask}>
              Delete list
            </Button>
          )}
        </div>
      </PageShell>
    </div>
  );
}
