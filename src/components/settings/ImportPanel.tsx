"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CLIENT_ID } from "@/lib/client";
import { canManage } from "@/lib/roles";
import { inBrowser, onServer, tellNobody } from "@/lib/mounted";
import { useBoard } from "@/components/board/store";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Checkbox, Field, FileInput, Select } from "@/components/ui/Form";
import {
  Card,
  EmptyState,
  Foot,
  FormActions,
  Note,
  Row,
  Section,
  Spacer,
  Tag,
} from "@/components/ui/Layout";
import {
  isSelect,
  type ImportMadeDTO,
  type ImportPreviewDTO,
  type ImportRowDTO,
  type PropertyDTO,
} from "@/lib/types";
import { GH_COMMAND } from "@/lib/import/github";
import { GH_PROJECT_COMMAND, GH_PROJECT_QUERY } from "@/lib/import/github-project";
import { PageHead } from "./SettingsShell";
import styles from "./settings.module.css";

/**
 * Taking the project out as one file, and bringing a board in from Trello or
 * a GitHub project.
 *
 * The page is the flow, because the board has no dialogs: pick a file and the
 * page becomes the preview, press **Import** and it says what was made.
 * Nothing is kept on the server between the two — the browser holds the file
 * and posts it twice — so leaving the page is how you cancel.
 *
 * Every change to the mapping asks the server again rather than working the
 * answer out here. One thing decides what an import does, and it is the same
 * thing that will do it.
 */
export function ImportPanel() {
  const { data, refresh, wrote } = useBoard();
  const router = useRouter();
  const projectId = data.project.id;
  const canEdit = canManage(data.project.role);

  /* The file itself, which never leaves the browser between the two posts. */
  const file = useRef<File | null>(null);
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<ImportPreviewDTO | null>(null);
  const [ask, setAsk] = useState<Ask>({ lists: {}, labels: {}, selects: {}, archived: false });
  const [made, setMade] = useState<ImportMadeDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* Whether this page can act on a file yet. The server draws the box too,
     and until React is holding it a file picked goes nowhere. */
  const ready = useSyncExternalStore(tellNobody, inBrowser, onServer);

  async function look(next: Ask) {
    const picked = file.current;
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      const res = await post<{ preview: ImportPreviewDTO }>(
        `/api/projects/${projectId}/import/preview`,
        picked,
        next,
      );
      setAsk(next);
      setPreview(res.preview);
    } catch (err) {
      setPreview(null);
      setError(said(err, "Could not read that file."));
    } finally {
      setBusy(false);
    }
  }

  async function bringItIn() {
    const picked = file.current;
    if (!picked || busy) return;
    setBusy(true);
    setError(null);
    /* The import writes the board past the store, so the store counts it as
       out until it is answered: a read that crossed it is dropped. */
    const answered = wrote();
    try {
      const res = await post<{ made: ImportMadeDTO }>(
        `/api/projects/${projectId}/import`,
        picked,
        ask,
      ).finally(answered);
      setMade(res.made);
      setPreview(null);
      await refresh();
      router.refresh();
    } catch (err) {
      setError(said(err, "Could not bring that board in."));
    } finally {
      setBusy(false);
    }
  }

  function startAgain() {
    file.current = null;
    setName("");
    setPreview(null);
    setMade(null);
    setError(null);
    setAsk({ lists: {}, labels: {}, selects: {}, archived: false });
  }

  return (
    <>
      <PageHead
        title="Import and export"
        note="Take the project out as one file, or bring a board in from Trello or GitHub."
      />

      {/*
       * The file holds every member's email, so it is an admin's, as the
       * route says. The server answers with an attachment, so following it
       * saves the file and leaves this page where it is.
       */}
      {canEdit && (
        <Section title="Export">
          <Card>
            {/* One act, so it reads as the danger zone's rows do: what it
                is on the left, the button on the right. The heading already
                says Export, so the row does not say it again. */}
            <Row className={styles.actionRow}>
              <div className={styles.actionSay}>
                <span className={styles.actionTitle}>The whole project as one JSON file</span>
                <Note>
                  The properties, views and members, and every live and archived task with its
                  values, checklist and comments.
                </Note>
              </div>
              <ButtonLink variant="ghost" href={`/api/projects/${projectId}/export`} download>
                Download
              </ButtonLink>
            </Row>
          </Card>
        </Section>
      )}

      {!canEdit ? (
        <Section title="Import and export">
          <Card>
            <Row>
              <Note>Only the owner or an admin can take a project out or bring a board in.</Note>
            </Row>
          </Card>
        </Section>
      ) : (
        <>
          {/* One box for every kind of file: the file says what it is, so
              the note says how to get each one. */}
          <Section title="Import a board">
            <Card>
              <Row>
                <Field
                  label="Export file"
                  inline
                  error={error}
                  note={
                    ready ? (
                      <>
                        From Trello: <b>Board menu → More → Print and export → Export as JSON</b>.
                        From a GitHub project: run <code>gh auth refresh -s read:project</code>{" "}
                        once, save <a href={GH_PROJECT_QUERY}>the export query</a>, then{" "}
                        <code>{GH_PROJECT_COMMAND} &gt; project.json</code>. It brings sub-issues
                        under their parents, every Status option and every single select. For a
                        project of a user, put <code>user</code> in place of{" "}
                        <code>organization</code> in the query. A project with no sub-issues can use{" "}
                        <code>{GH_COMMAND} &gt; project.json</code> instead, with{" "}
                        <code>--query &quot;is:issue&quot;</code> to leave pull requests out. Its
                        lists or its Status become columns and its cards or items tasks, and nothing
                        is made twice. Up to 5 MB and 2000 cards at a time.
                      </>
                    ) : (
                      "One moment — the page is still loading."
                    )
                  }
                >
                  <FileInput
                    fileName={name}
                    accept="application/json,.json"
                    aria-label="The export to bring in"
                    /* A file picked before React has taken the page over goes
                       nowhere: the box is drawn on the server, and its change
                       has nobody listening. So it is shut until then, and says
                       why, rather than swallowing the first file somebody
                       picks. */
                    disabled={busy || !ready}
                    onChange={(e) => {
                      const picked = e.target.files?.[0] ?? null;
                      file.current = picked;
                      setName(picked?.name ?? "");
                      setMade(null);
                      const fresh: Ask = { lists: {}, labels: {}, selects: {}, archived: false };
                      setAsk(fresh);
                      if (picked) void look(fresh);
                      else setPreview(null);
                    }}
                  />
                </Field>
              </Row>
              {busy && !preview && (
                <Row>
                  <Note>Reading {name}…</Note>
                </Row>
              )}
            </Card>
          </Section>

          {made && <Made made={made} projectId={projectId} onAgain={startAgain} />}

          {preview && (
            <Preview
              preview={preview}
              properties={data.properties}
              ask={ask}
              busy={busy}
              onAsk={(next) => void look(next)}
              onImport={() => void bringItIn()}
              onAgain={startAgain}
            />
          )}
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */

/** The answer the owner gives the preview, as both routes read it. */
type Ask = {
  groupPropertyId?: string | null;
  lists: Record<string, string | null>;
  labels: Record<string, string | null>;
  /** Source select id → source option id → an option, or null for a new one. */
  selects: Record<string, Record<string, string | null>>;
  archived: boolean;
};

/** The file and the answer, posted together. A file is not JSON on the wire. */
async function post<T>(url: string, file: File, ask: Ask): Promise<T> {
  const form = new FormData();
  form.set("file", file);
  form.set("mapping", JSON.stringify(ask));
  const res = await fetch(url, {
    method: "POST",
    headers: { "x-ushabti-client": CLIENT_ID },
    body: form,
    cache: "no-store",
  });
  if (!res.ok) {
    let message = `Request failed (${res.status}).`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      /* keep the default message */
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

function said(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/* ------------------------------------------------------------------ */

function Preview({
  preview,
  properties,
  ask,
  busy,
  onAsk,
  onImport,
  onAgain,
}: {
  preview: ImportPreviewDTO;
  properties: PropertyDTO[];
  ask: Ask;
  busy: boolean;
  onAsk: (next: Ask) => void;
  onImport: () => void;
  onAgain: () => void;
}) {
  const selects = properties.filter((p) => isSelect(p.type));
  const group = properties.find((p) => p.id === preview.group.propertyId) ?? null;
  const labels = properties.find(
    (p) => p.type === "multi_select" && p.name.toLowerCase() === "labels",
  );
  const nothing = preview.tasks.coming === 0;

  return (
    <>
      <Section title={preview.board} note="What this import will do.">
        <Card>
          {/* A file cut short is said before the counts, because every count
              under it is a count of the part that came. */}
          {preview.warning && (
            <Row>
              <span className={styles.importWarn} role="status">
                {preview.warning}
              </span>
            </Row>
          )}
          <Row>
            <Field label="Tasks" inline>
              <Tag accent>{preview.tasks.coming} coming</Tag>
              {preview.tasks.already > 0 && <Tag>{preview.tasks.already} already here</Tag>}
              {/* A card with no column still comes; its column is left empty,
                  and the count says so before anybody looks for it. */}
              {preview.parents.parts > 0 && (
                <Tag>
                  {preview.parents.parts} {preview.parents.parts === 1 ? "part" : "parts"} under{" "}
                  {preview.parents.parents} {preview.parents.parents === 1 ? "parent" : "parents"}
                </Tag>
              )}
              {preview.columnless > 0 && (
                <Tag>
                  {preview.columnless} with no {preview.group.name}
                </Tag>
              )}
            </Field>
          </Row>
          <Row>
            <Field label="Columns" inline note="Each list becomes an option of this property.">
              <Select
                aria-label="The property the lists become options of"
                value={preview.group.propertyId ?? ""}
                disabled={busy || selects.length === 0}
                onChange={(picked) =>
                  /* Another property is another set of options, so the picks
                     made against the old one go with it. */
                  onAsk({ ...ask, groupPropertyId: picked || null, lists: {} })
                }
                options={[
                  ...(preview.group.making
                    ? [{ value: "", label: `A new ${preview.group.name}` }]
                    : []),
                  ...selects.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            </Field>
          </Row>
          {/* The box names the choice, so its words hold still when it is
              ticked. A file with no archived cards has nothing to choose. */}
          {preview.archived.inFile > 0 && (
            <Row>
              <Field label="Archived cards" inline>
                <Checkbox
                  label={`Bring the ${preview.archived.inFile} archived ${
                    preview.archived.inFile === 1 ? "card" : "cards"
                  } in, archived`}
                  checked={preview.archived.coming}
                  disabled={busy}
                  onChange={() => onAsk({ ...ask, archived: !ask.archived })}
                />
              </Field>
            </Row>
          )}
          {preview.properties.some((p) => p.making) && (
            <Row>
              <Note>
                This import adds{" "}
                {preview.properties
                  .filter((p) => p.making)
                  .map((p) => p.name)
                  .join(", ")}{" "}
                to the project, as ordinary properties you can rename or delete.
              </Note>
            </Row>
          )}
        </Card>
      </Section>

      <Rows
        title="Lists"
        note="A name that matches an option is proposed. Point it somewhere else if you would rather."
        rows={preview.lists}
        options={group?.options ?? []}
        busy={busy}
        onPick={(sourceId, optionId) =>
          onAsk({ ...ask, lists: { ...ask.lists, [sourceId]: optionId } })
        }
      />

      {preview.labels.length > 0 && (
        <Rows
          title="Labels"
          note="Each label becomes an option of Labels."
          rows={preview.labels}
          options={labels?.options ?? []}
          busy={busy}
          onPick={(sourceId, optionId) =>
            onAsk({ ...ask, labels: { ...ask.labels, [sourceId]: optionId } })
          }
        />
      )}

      {/* A select of the source lands on a select of this name, found or
          made, and each of its options is pointed as a list is. */}
      {preview.selects.map((select) => (
        <Rows
          key={select.sourceId}
          title={select.name}
          note={
            select.making
              ? `${select.name} is made with these options.`
              : `Each option becomes an option of ${select.name}.`
          }
          rows={select.options}
          options={properties.find((p) => p.id === select.propertyId)?.options ?? []}
          busy={busy}
          onPick={(sourceId, optionId) =>
            onAsk({
              ...ask,
              selects: {
                ...ask.selects,
                [select.sourceId]: { ...ask.selects[select.sourceId], [sourceId]: optionId },
              },
            })
          }
        />
      ))}

      <Section title="What does not come">
        <Card>
          {preview.dropped.map((line) => (
            <Row key={line}>
              <Note>{line}</Note>
            </Row>
          ))}
          {preview.people.named.length > 0 && (
            <Row>
              <Note>
                Nobody here is called {preview.people.named.join(", ")}. No account is made: the
                name goes on the last line of the task instead.
              </Note>
            </Row>
          )}
        </Card>
      </Section>

      {/* The end of the flow, after every choice it confirms: the way out,
          then the act, at the right, as every form that makes things ends. */}
      <FormActions>
        {nothing && <Note>Every card of this file is already on the board.</Note>}
        <Button variant="ghost" onClick={onAgain} disabled={busy}>
          Choose another file
        </Button>
        <Button onClick={onImport} disabled={nothing} busy={busy}>
          {nothing ? "Nothing new to bring in" : `Import ${preview.tasks.coming} tasks`}
        </Button>
      </FormActions>
    </>
  );
}

/** One block of lists, labels or a select's options, each with the option it lands on. */
function Rows({
  title,
  note,
  rows,
  options,
  busy,
  onPick,
}: {
  title: string;
  note: string;
  rows: ImportRowDTO[];
  options: { id: string; name: string }[];
  busy: boolean;
  onPick: (sourceId: string, optionId: string | null) => void;
}) {
  return (
    <Section title={title} note={note}>
      <Card>
        {rows.length === 0 && <EmptyState title={`No ${title.toLowerCase()} in this file.`} />}
        {rows.map((row) => (
          <Row key={row.sourceId} data-testid="import-row">
            <span>{row.name}</span>
            <Tag>{row.cards}</Tag>
            <Spacer />
            <Select
              aria-label={`Where ${row.name} goes`}
              value={row.optionId ?? ""}
              disabled={busy}
              onChange={(picked) => onPick(row.sourceId, picked || null)}
              options={[
                { value: "", label: `Add “${row.name}”` },
                ...options.map((option) => ({ value: option.id, label: option.name })),
              ]}
            />
          </Row>
        ))}
      </Card>
    </Section>
  );
}

/** What one import made, and the way back to the board. */
function Made({
  made,
  projectId,
  onAgain,
}: {
  made: ImportMadeDTO;
  projectId: string;
  onAgain: () => void;
}) {
  return (
    <Section title="Done">
      <Card>
        <Row>
          <span>
            {made.tasks} {made.tasks === 1 ? "task" : "tasks"} and {made.options}{" "}
            {made.options === 1 ? "option" : "options"} are on the board.
          </span>
          <Spacer />
          <Link href={`/p/${projectId}`} className={styles.railLink}>
            Open the board
          </Link>
        </Row>
        {made.already > 0 && (
          <Row>
            <Note>
              {made.already} {made.already === 1 ? "card was" : "cards were"} already here and{" "}
              {made.already === 1 ? "was" : "were"} left alone.
            </Note>
          </Row>
        )}
        <Foot>
          <Button variant="ghost" onClick={onAgain}>
            Bring another board in
          </Button>
        </Foot>
      </Card>
    </Section>
  );
}
