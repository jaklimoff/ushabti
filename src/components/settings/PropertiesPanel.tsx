"use client";

import {
  type ChangeEvent,
  type FocusEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useBoard } from "@/components/board/store";
import { formatDate, shippedOn } from "@/lib/board";
import { api } from "@/lib/client";
import { canManage } from "@/lib/roles";
import { editedText } from "@/lib/leave";
import { carriesDates, NOTE_MAX, optionEdit, splitShipped } from "@/lib/option-dates";
import { CADENCE_DEFAULT, cadenceEdit, LENGTH_MAX, readCadence, type Cadence } from "@/lib/cadence";
import { Button, IconButton, Pill } from "@/components/ui/Button";
import { Checkbox, Input, Label, NameInput, Select, TextArea } from "@/components/ui/Form";
import { isSteppingAway } from "@/components/ui/stepAway";
import { useSaveOnLeave } from "@/components/ui/useSaveOnLeave";
import { Card, Foot, Note, Tag } from "@/components/ui/Layout";
import { Chevron } from "@/components/ui/Marks";
import { ConfirmRow, useConfirm } from "@/components/ui/ConfirmRow";
import { useDismiss } from "@/components/ui/useDismiss";
import { optionLines, OPTIONS_MAX, tooManySaid } from "@/lib/option-name";
import { keyName } from "@/lib/filters";
import { whenSaid } from "@/lib/when";
import { offQuestion } from "@/lib/plan-switch";
import type { DoneWhen } from "@/lib/links";
import {
  type BoardRole,
  boardRoles,
  propertyAnchor,
  ROLE_NAME,
  rolesOf,
  type RoleTile,
} from "@/lib/board-roles";
import {
  type BoardData,
  CARD_BUILTIN_NAME,
  GROUPED_KINDS,
  hasOptions,
  isSelect,
  NO_VALUE_KEY,
  PROPERTY_TYPE_HINT,
  PROPERTY_TYPE_LABEL,
  PROPERTY_TYPES,
  type PropertyDTO,
  type PropertyType,
} from "@/lib/types";
import { isMovingBuiltin, rowOrder, type MovingBuiltin } from "@/lib/row-order";
import { PageHead } from "./SettingsShell";
import { useWhenWrite } from "./useWhenWrite";
import { RolePanel, RoleRow } from "./RolePanel";
import { TypesGrid } from "./TypesGrid";
import { FlagLook, OptionLook } from "./OptionLook";
import styles from "./settings.module.css";
import { errorText } from "@/lib/error-text";

/* Whether this browser sizes a box to its text in CSS. Asked each time
   rather than once at load, because the module also loads on the server. */
function fieldSizes(): boolean {
  return typeof window !== "undefined" && window.CSS?.supports("field-sizing", "content") === true;
}

/* The grip is the only thing that lifts a row or a chip, so the name boxes
   and the buttons beside them still take a caret and a click. Space lifts, the
   arrows move, Space puts it down: that is the route the up and down buttons
   gave. The same 4 px as the views rows, because it is one settings page. */
function useGripSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

export function PropertiesPanel() {
  const { data, addProperty, moveRow } = useBoard();
  const [name, setName] = useState("");
  const [type, setType] = useState<PropertyType>("select");
  const [options, setOptions] = useState("");
  const canEdit = canManage(data.project.role);
  const sensors = useGripSensors();
  const named = name.trim() !== "";
  const listed = hasOptions(type) ? optionLines(options) : [];
  const tooMany = listed.length > OPTIONS_MAX;
  const rows = useMemo(
    () => rowOrder(data.properties, data.rowRanks),
    [data.properties, data.rowRanks],
  );
  const byId = useMemo(() => new Map(data.properties.map((p) => [p.id, p])), [data.properties]);

  /* The drag names the row it landed on, never a rank. The store works the
     neighbour out, as it does for a view, and the rank is made on the server
     under the project lock. */
  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    void moveRow(String(active.id), String(over.id));
  }

  async function create() {
    const trimmed = name.trim();
    // A list too long is refused whole, and stays in the box to be cut down.
    if (!trimmed || tooMany) return;
    const list = hasOptions(type) ? listed : undefined;
    setName("");
    setOptions("");
    await addProperty(trimmed, type, list);
  }

  return (
    <>
      <PageHead
        title="Properties"
        note="Every field on a task is a property you made. Some of them also play a role for the whole board."
      />

      <RoleStrip />

      <Card className={styles.propCard}>
        {/* One column of rows, so dnd-kit's own answer is the right one.
            Nothing here is as tall as a board column. */}
        <DndContext
          id="ushabti-property-rows"
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
        >
          {/* The one order, the parts every task has among the properties: this
              is the drag that order is, so it shows all of it. */}
          <SortableContext items={rows} strategy={verticalListSortingStrategy}>
            {rows.map((id) => {
              const property = byId.get(id);
              if (property) {
                return <PropertyRow key={id} property={property} canEdit={canEdit} />;
              }
              return isMovingBuiltin(id) ? <BuiltinRow key={id} id={id} /> : null;
            })}
          </SortableContext>
        </DndContext>

        {/* One quiet line until somebody starts a name. A big empty box and a
            bright button with nothing to add outweighed every property above. */}
        <Foot className={styles.propFoot}>
          <Input
            width="medium"
            aria-label="New property name"
            value={name}
            placeholder="New property name"
            onChange={(e) => setName(e.target.value)}
          />
          <Select
            aria-label="Type of the new property"
            value={type}
            onChange={(picked) => setType(picked as PropertyType)}
            options={PROPERTY_TYPES.map((t) => ({ value: t, label: PROPERTY_TYPE_LABEL[t] }))}
          />
          <span className={styles.propFootHint}>
            <Note>{PROPERTY_TYPE_HINT[type]}</Note>
          </span>
          <Button
            variant={named ? "primary" : "ghost"}
            disabled={tooMany}
            onClick={() => void create()}
          >
            Add property
          </Button>
          {named && hasOptions(type) && (
            <TextArea
              className={styles.propFootOptions}
              aria-label="Options of the new property"
              aria-invalid={tooMany}
              rows={3}
              value={options}
              placeholder="Options, one per line"
              onChange={(e) => setOptions(e.target.value)}
            />
          )}
          {tooMany && (
            <span className={styles.keyWarn} role="alert" style={{ width: "100%" }}>
              {tooManySaid(listed.length)}
            </span>
          )}
        </Foot>
      </Card>
    </>
  );
}

/**
 * A part every task has of its own, in the order among the properties. It can
 * only move: its name and what it draws are fixed, and it cannot go.
 */
function BuiltinRow({ id }: { id: MovingBuiltin }) {
  const name = CARD_BUILTIN_NAME[id];
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, transition: { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" } });
  return (
    <div
      ref={setNodeRef}
      className={`${styles.propBox} ${isDragging ? styles.rowLifted : ""}`}
      data-testid="builtin-row"
      style={{ transform: CSS.Translate.toString(transform), transition: transition ?? undefined }}
    >
      <div className={`${styles.propHead} ${styles.builtinHead}`}>
        <button
          type="button"
          ref={setActivatorNodeRef}
          className={styles.grip}
          aria-label={`Move ${name}`}
          title="Drag to change where it sits on a card and in a list"
          {...attributes}
          {...listeners}
        >
          <span />
          <span />
          <span />
          <span />
          <span />
          <span />
        </button>
        <span className={styles.builtinName}>{name}</span>
        <div className={styles.propTags}>
          <Tag title="Every task has it. It moves, and nothing else about it changes here.">
            Built in
          </Tag>
        </div>
      </div>
    </div>
  );
}

function PropertyRow({ property, canEdit }: { property: PropertyDTO; canEdit: boolean }) {
  const { data, patchProperty, deleteProperty, addOption, deleteOption, moveOption, notify } =
    useBoard();
  const dated = carriesDates(property);
  /* The rule's row opens on a press, and stays while a rule is set. */
  const [whenOpen, setWhenOpen] = useState(false);
  /* Fifty old sprints or twenty old releases must not stand before the ones
     still to come, so the shipped ones wait behind one row. */
  const { open: openOptions, shipped } = splitShipped(property);
  const [unfolded, setUnfolded] = useState(false);
  const optionSensors = useGripSensors();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: property.id,
    transition: { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" },
  });
  const [name, setName] = useState(property.name);
  /* The box mirrors what is saved, and the mirror goes stale when somebody
     else changes it. Only what this tab typed may be written back. */
  const [typed, setTyped] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const confirm = useConfirm();
  /* How many values the delete takes. Null while the server is counting. */
  const [values, setValues] = useState<number | null>(null);
  /* The option whose ✕ was pressed, and how many tasks hold it. The row of
     options becomes the question, because a chip is too small to hold one. */
  const dropConfirm = useConfirm();
  const [dropping, setDropping] = useState<PropertyDTO["options"][number] | null>(null);
  const [holders, setHolders] = useState<number | null>(null);
  /* Which question an answer belongs to. A count that lands after Cancel, or
     after the ✕ of another option, would name the wrong number, so it is
     dropped. */
  const asked = useRef(0);

  /* The name saves on blur, and a closed tab sends no blur. */
  const nameEdit = typed ? editedText(name, property.name) : null;
  useSaveOnLeave(() =>
    nameEdit
      ? { method: "PATCH", url: `/api/properties/${property.id}`, body: { name: nameEdit } }
      : null,
  );

  /* How much a delete costs, in the numbers the person can check. The count
     comes from the server because the cascade does not care whether a task is
     on a board: the values of an archived task go the same way. It is asked
     here, when the row is pressed, so no board read pays for it. */
  async function ask() {
    setValues(null);
    confirm.ask();
    try {
      const answer = await api.get<{ values: number }>(`/api/properties/${property.id}/count`);
      setValues(answer.values);
    } catch {
      /* The question cannot name what it costs, so it is not asked. The row
         comes back, and it says why rather than closing for no reason. */
      confirm.cancel();
      notify("Could not count what goes with it.");
    }
  }

  /* Counted the same way as the property, and for the same reason: an option
     leaves archived tasks too, and on a board grouped by this property its
     column goes with it. */
  async function askOption(option: PropertyDTO["options"][number]) {
    const mine = ++asked.current;
    setDropping(option);
    setHolders(null);
    dropConfirm.ask();
    try {
      const answer = await api.get<{ tasks: number }>(`/api/options/${option.id}/count`);
      if (asked.current === mine) setHolders(answer.tasks);
    } catch {
      if (asked.current !== mine) return;
      dropConfirm.cancel();
      notify("Could not count the tasks that hold it.");
    }
  }

  function dropAnswered() {
    asked.current++;
  }

  const cost = [
    property.options.length
      ? `${property.options.length} ${property.options.length === 1 ? "option" : "options"}`
      : null,
    values === null ? null : `${values} ${values === 1 ? "value" : "values"}`,
  ]
    .filter(Boolean)
    .join(" and ");

  if (confirm.asking) {
    return (
      <div id={propertyAnchor(property.id)} className={styles.propBox} data-testid="property-box">
        <ConfirmRow
          question={
            values === null
              ? `Delete ${property.name}? Counting what goes with it…`
              : `Delete ${property.name}? ${cost} go with it.`
          }
          /* Until the count lands the question does not name its cost, and a
             question that names no cost must not be answerable. */
          pending={values === null}
          onConfirm={() => confirm.confirm(() => void deleteProperty(property.id))}
          onCancel={confirm.cancel}
        />
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      id={propertyAnchor(property.id)}
      className={`${styles.propBox} ${isDragging ? styles.rowLifted : ""}`}
      data-testid="property-box"
      style={{
        transform: CSS.Translate.toString(transform),
        transition: transition ?? undefined,
      }}
    >
      <div className={styles.propHead}>
        <button
          type="button"
          ref={setActivatorNodeRef}
          className={styles.grip}
          aria-label={`Move ${property.name}`}
          title="Drag to change the order of the fields in the task panel"
          {...attributes}
          {...listeners}
        >
          <span />
          <span />
          <span />
          <span />
          <span />
          <span />
        </button>
        <div
          className={`${styles.propName} ${property.type === "checkbox" ? styles.propNameLook : ""}`}
        >
          {property.type === "checkbox" && (
            <FlagLook property={property} mayEdit={data.project.mayStructure} />
          )}
          <NameInput
            aria-label={`Name of the ${property.name} property`}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setTyped(true);
            }}
            onBlur={() => {
              setTyped(false);
              if (nameEdit) void patchProperty(property.id, { name: nameEdit });
              else setName(property.name);
            }}
          />
        </div>
        {/* What it is, then the role it plays. A dated select is still a
            select, so "dated" is a fact about it and reads as its type does;
            only a role takes the accent and its dot. */}
        <div className={styles.propTags}>
          <Tag title={PROPERTY_TYPE_HINT[property.type]}>{PROPERTY_TYPE_LABEL[property.type]}</Tag>
          {dated && property.type !== "iteration" && (
            <Tag title="Each option has a start and a target date">Dated</Tag>
          )}
          {rolesOf(property, data).map((role) => (
            <Tag
              key={role}
              accent
              dot="var(--accent)"
              title="The role this property plays for the whole board"
            >
              {ROLE_NAME[role]}
            </Tag>
          ))}
        </div>
        <UsedFor property={property} data={data} />
        {/* Said at rest, because it is how a newcomer learns that a property
            can be conditional. It sits with the words, away from the ✕ that
            deletes the property. */}
        {!property.config.when &&
          !whenOpen &&
          canEdit &&
          whenCandidates(property, data.properties).length > 0 && (
            <Button
              variant="text"
              className={styles.propWhen}
              title="Show this property only on some types or values"
              onClick={() => setWhenOpen(true)}
            >
              Show only when…
            </Button>
          )}
        <div className={styles.propTools} data-testid="property-tools">
          {canEdit && (
            <IconButton
              danger
              label={`Delete the property ${property.name}`}
              title="Delete this property and every value in it"
              onClick={() => void ask()}
            >
              ✕
            </IconButton>
          )}
        </div>
      </div>

      {property.type === "iteration" && data.project.sprintBy !== property.id && (
        <CadenceRow property={property} canEdit={canEdit} />
      )}
      {property.type === "relation" && (
        <ReverseNameRow property={property} mayEdit={data.project.mayStructure} />
      )}
      {(property.config.when || whenOpen) && (
        <WhenRow property={property} canEdit={canEdit} open={whenOpen} onOpen={setWhenOpen} />
      )}
      {hasOptions(property.type) && dropConfirm.asking && dropping && (
        <ConfirmRow
          question={
            holders === null
              ? `Delete ${dropping.name}? Counting the tasks that hold it…`
              : holders === 0
                ? `Delete ${dropping.name}? No task holds it.`
                : `Delete ${dropping.name}? ${holders} ${holders === 1 ? "task loses" : "tasks lose"} it.`
          }
          pending={holders === null}
          onConfirm={() => {
            dropAnswered();
            dropConfirm.confirm(() => void deleteOption(dropping.id));
          }}
          onCancel={() => {
            dropAnswered();
            dropConfirm.cancel();
          }}
        />
      )}
      {hasOptions(property.type) && !dropConfirm.asking && (
        <div className={`${styles.options} ${dated ? styles.optionsRows : ""}`}>
          {dated && openOptions.length > 0 && (
            <div className={styles.planHead} aria-hidden>
              <span className={styles.planHeadStart}>Start</span>
              <span className={styles.planHeadTarget}>Target</span>
              <span className={styles.planHeadNote}>Note</span>
            </div>
          )}
          {/* Labels wrap, so their strategy is a grid's; a select's options
              take a line each while they carry dates, so theirs is a list's. The
              drag names the chip it landed on, and the store makes the same
              move a column drag makes: no rank leaves this page. */}
          <DndContext
            id={`ushabti-options-${property.id}`}
            sensors={optionSensors}
            collisionDetection={closestCenter}
            onDragEnd={({ active, over }) => {
              if (over && active.id !== over.id)
                void moveOption(String(active.id), String(over.id));
            }}
          >
            <SortableContext
              items={openOptions.map((o) => o.id)}
              strategy={dated ? verticalListSortingStrategy : rectSortingStrategy}
            >
              {openOptions.map((option) => (
                <OptionChip
                  key={option.id}
                  option={option}
                  dated={dated}
                  canEdit={canEdit}
                  onDelete={() => void askOption(option)}
                />
              ))}
            </SortableContext>
            {shipped.length > 0 && (
              <button
                type="button"
                className={styles.optionFold}
                aria-expanded={unfolded}
                onClick={() => setUnfolded((u) => !u)}
              >
                <span aria-hidden>{unfolded ? "▾" : "▸"}</span>
                {shipped.length} shipped
              </button>
            )}
            {unfolded && (
              <SortableContext
                items={shipped.map((o) => o.id)}
                strategy={verticalListSortingStrategy}
              >
                {shipped.map((option) => (
                  <OptionChip
                    key={option.id}
                    option={option}
                    dated={dated}
                    canEdit={canEdit}
                    onDelete={() => void askOption(option)}
                  />
                ))}
              </SortableContext>
            )}
          </DndContext>
          {adding ? (
            <Input
              size="sm"
              width="short"
              autoFocus
              value={draft}
              placeholder="Option name"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                const value = draft.trim();
                setDraft("");
                setAdding(false);
                // A step away is no press of Enter: an option nobody added is not made.
                if (value && !isSteppingAway()) void addOption(property.id, value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                if (e.key === "Escape") {
                  setDraft("");
                  setAdding(false);
                }
              }}
            />
          ) : (
            <button type="button" className={styles.optionAdd} onClick={() => setAdding(true)}>
              + option
            </button>
          )}
        </div>
      )}
      {data.project.doneWhen?.propertyId === property.id && (
        <DonePanel property={property} canEdit={canEdit} />
      )}
      {data.project.releaseBy === property.id && (
        <ReleasesPanel property={property} canEdit={canEdit} />
      )}
      {property.type === "iteration" && data.project.sprintBy === property.id && (
        <SprintsPanel property={property} canEdit={canEdit} />
      )}
      {data.project.typeBy === property.id && <TypesGrid type={property} canEdit={canEdit} />}
    </div>
  );
}

/*
 * Done when, set on the property that says it. Each press writes the whole
 * list, worked out from the saved one, so a second press waits for the first
 * answer rather than writing over it. The list on its way out is what the
 * pills show until the answer lands. The bar a dated column draws counts done
 * through the same answer, so what it sums sits here too.
 */
function DonePanel({ property, canEdit }: { property: PropertyDTO; canEdit: boolean }) {
  const { data, send, refresh, notify } = useBoard();
  const router = useRouter();
  const saved = data.project.doneWhen?.optionIds ?? [];
  const [sending, setSending] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const ticks = sending ?? saved;
  /* The board cannot know what a point is, so the owner names a number
     property, and none means each task counts one. */
  const numbers = data.properties.filter((p) => p.type === "number");

  async function save(patch: { doneWhen?: DoneWhen | null; progressBy?: string | null }) {
    try {
      await send.patch(`/api/projects/${data.project.id}`, patch);
      await refresh();
      router.refresh();
    } catch (err) {
      notify(errorText(err, "Could not save."));
    }
  }

  async function press(optionId: string) {
    if (sending || saving) return;
    const next = property.options
      .map((o) => o.id)
      .filter((id) => (id === optionId ? !saved.includes(id) : saved.includes(id)));
    setSending(next);
    try {
      /* No option left is no answer, so the last one off turns Done when off. */
      await save({ doneWhen: next.length ? { propertyId: property.id, optionIds: next } : null });
    } finally {
      setSending(null);
    }
  }

  async function turnOff() {
    if (sending || saving) return;
    setSaving(true);
    try {
      await save({ doneWhen: null });
    } finally {
      setSaving(false);
    }
  }

  return (
    <RolePanel
      label="Done when"
      head={`${property.name} says when a task is done.`}
      onOff={canEdit ? () => void turnOff() : undefined}
      offBusy={saving || sending !== null}
      said="A done task frees what it blocks, fills progress and ships."
    >
      <RoleRow label="Counts as done">
        <div
          role="group"
          aria-label="The options that say a task is done"
          className={styles.rolePanelControl}
        >
          {property.options.map((o) => (
            <Pill
              key={o.id}
              on={ticks.includes(o.id)}
              color={o.color}
              disabled={!canEdit || sending !== null || saving}
              onClick={() => void press(o.id)}
            >
              {o.name}
            </Pill>
          ))}
        </div>
      </RoleRow>
      <RoleRow
        label="Progress by"
        note={
          <>
            What a dated column counts as done.
            {numbers.length === 0 && " Add a number property to count by it."}
          </>
        }
      >
        <Select
          aria-label="Progress by"
          className={styles.fieldSelect}
          value={data.project.progressBy ?? ""}
          disabled={!canEdit || numbers.length === 0}
          onChange={(picked) => void save({ progressBy: picked || null })}
          options={[
            { value: "", label: "Tasks" },
            ...numbers.map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
      </RoleRow>
    </RolePanel>
  );
}

/*
 * The off question of the releases or the sprints, with how many tasks keep
 * a value, counted by the server over the whole project: Settings reads only
 * a preview of the tasks, so a count of those names a wrong number. It is
 * asked when the switch is pressed, as the delete row's count is. Until it
 * arrives, or if it fails, the question names no task number. An answer that
 * lands after Cancel, or after a second press, is dropped.
 */
function useOffQuestion(property: PropertyDTO) {
  const off = useConfirm();
  const [holders, setHolders] = useState<number | null>(null);
  const asked = useRef(0);

  async function ask() {
    const mine = ++asked.current;
    setHolders(null);
    off.ask();
    try {
      const answer = await api.get<{ values: number }>(`/api/properties/${property.id}/count`);
      if (asked.current === mine && typeof answer.values === "number") setHolders(answer.values);
    } catch {
      /* The question stays, with no number: off deletes nothing, so it can
         be answered without one. */
    }
  }

  function answered() {
    asked.current++;
    setHolders(null);
  }

  return {
    asking: off.asking,
    holders,
    ask: () => void ask(),
    confirm: (then: () => void) => {
      answered();
      off.confirm(then);
    },
    cancel: () => {
      answered();
      off.cancel();
    },
  };
}

/*
 * The releases, said on the property that is them. Off asks first in real
 * numbers, because a person who reads only "turn off?" fears for the data,
 * and then clears the pointer and nothing else.
 */
function ReleasesPanel({ property, canEdit }: { property: PropertyDTO; canEdit: boolean }) {
  const { data, send, refresh, notify } = useBoard();
  const off = useOffQuestion(property);
  const [sending, setSending] = useState(false);

  async function turnOff() {
    if (sending) return;
    setSending(true);
    try {
      await send.del(`/api/projects/${data.project.id}/releases`);
      await refresh();
    } catch (err) {
      notify(errorText(err, "Could not turn releases off."));
    } finally {
      setSending(false);
    }
  }

  if (canEdit && off.asking)
    return (
      <ConfirmRow
        question={offQuestion("release", property, off.holders, data.views)}
        confirmLabel="Yes, turn off"
        onConfirm={() => off.confirm(() => void turnOff())}
        onCancel={off.cancel}
      />
    );

  return (
    <RolePanel
      label="The releases"
      head={`${property.name} is the releases.`}
      onOff={canEdit ? off.ask : undefined}
      offBusy={sending}
      said="Ship and the changelog read it."
    />
  );
}

/*
 * The sprints, said on the iteration that is them, beside how long one is.
 * Off asks first, as the releases do, and clears the pointer and nothing else.
 */
function SprintsPanel({ property, canEdit }: { property: PropertyDTO; canEdit: boolean }) {
  const { data, send, refresh, notify } = useBoard();
  const off = useOffQuestion(property);
  const [sending, setSending] = useState(false);

  async function turnOff() {
    if (sending) return;
    setSending(true);
    try {
      await send.del(`/api/projects/${data.project.id}/sprints`);
      await refresh();
    } catch (err) {
      notify(errorText(err, "Could not turn sprints off."));
    } finally {
      setSending(false);
    }
  }

  if (canEdit && off.asking)
    return (
      <ConfirmRow
        question={offQuestion("sprint", property, off.holders, data.views)}
        confirmLabel="Yes, turn off"
        onConfirm={() => off.confirm(() => void turnOff())}
        onCancel={off.cancel}
      />
    );

  return (
    <RolePanel
      label="The sprints"
      head={`${property.name} is the sprints.`}
      onOff={canEdit ? off.ask : undefined}
      offBusy={sending}
      said="Close makes the next one."
    >
      <RoleRow label="Cadence">
        <CadenceBox
          property={property}
          field="length"
          saved={readCadence(property.config).length}
          max={LENGTH_MAX}
          label="Sprint length in days"
          unit="days a sprint"
          canEdit={canEdit}
        />
      </RoleRow>
    </RolePanel>
  );
}

function OptionChip({
  option,
  dated,
  canEdit,
  onDelete,
}: {
  option: PropertyDTO["options"][number];
  /** A Version or a Sprint has dates; a label and a Status do not. */
  dated: boolean;
  canEdit: boolean;
  /** Asks first. The row above owns the question. */
  onDelete: () => void;
}) {
  const { data } = useBoard();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: option.id,
    transition: { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" },
  });

  return (
    <span
      className={[
        styles.option,
        dated ? "" : styles.optionTight,
        isDragging ? styles.rowLifted : "",
      ]
        .filter(Boolean)
        .join(" ")}
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition: transition ?? undefined,
      }}
    >
      {/* Six dots, as on the property row: one grip reads as one gesture. */}
      <button
        type="button"
        ref={setActivatorNodeRef}
        className={`${styles.grip} ${styles.optionGrip}`}
        aria-label={`Move the option ${option.name}`}
        title="Drag to change the order of its columns and its sort"
        {...attributes}
        {...listeners}
      >
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </button>
      <OptionLook option={option} mayEdit={data.project.mayStructure} />
      <OptionName option={option} />
      {dated && <OptionPlan option={option} canEdit={canEdit} />}
      {canEdit && (
        <IconButton
          className={styles.optionRemove}
          label={`Delete the option ${option.name}`}
          title="Delete option"
          onClick={onDelete}
        >
          ✕
        </IconButton>
      )}
    </span>
  );
}

/** Keyed on the option, so a rename from somebody else does not fight the box. */
function OptionName({ option }: { option: PropertyDTO["options"][number] }) {
  const { patchOption } = useBoard();
  const box = useRef<HTMLInputElement>(null);
  /* Only what this tab typed may be written back. The box below is put right
     from the saved name while nobody is in it, but a box somebody is sitting
     in keeps whatever it held, and that is the stale one. */
  const [typed, setTyped] = useState(false);

  /* The box holds its words itself, so the leave asks the box rather than a
     render that may be one keystroke old. */
  useSaveOnLeave(() => {
    const edit = typed ? editedText(box.current?.value ?? "", option.name) : null;
    return edit
      ? { method: "PATCH", url: `/api/options/${option.id}`, body: { name: edit } }
      : null;
  });

  useEffect(() => {
    if (box.current && document.activeElement !== box.current) box.current.value = option.name;
  }, [option.name]);

  return (
    <input
      ref={box}
      className={styles.optionInput}
      aria-label={`Name of the option ${option.name}`}
      defaultValue={option.name}
      onChange={() => setTyped(true)}
      onBlur={(e) => {
        setTyped(false);
        const edit = editedText(e.target.value, option.name);
        if (edit) void patchOption(option.id, { name: edit });
        else e.target.value = option.name;
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

/**
 * The start, the target and the note of a select's option. The shipped date
 * is written by shipping, so here it is only read, with the one way back.
 */
function OptionPlan({
  option,
  canEdit,
}: {
  option: PropertyDTO["options"][number];
  canEdit: boolean;
}) {
  const { patchOption } = useBoard();
  /* The day it shipped cannot be typed back, so Unship asks first. */
  const unship = useConfirm();
  if (unship.asking) {
    return (
      <span className={`${styles.optionPlan} ${styles.optionPlanAsk}`}>
        <ConfirmRow
          question={`Unship ${option.name}? The day it shipped, ${formatDate(option.shippedAt ?? "")}, is lost.`}
          confirmLabel="Yes, unship"
          onConfirm={() => unship.confirm(() => void patchOption(option.id, { shippedAt: null }))}
          onCancel={unship.cancel}
        />
      </span>
    );
  }
  return (
    <span className={styles.optionPlan}>
      <OptionField option={option} field="startAt" label="Start" type="date" />
      <span className={styles.optionArrow} aria-hidden>
        →
      </span>
      <OptionField option={option} field="targetAt" label="Target" type="date" />
      <OptionField option={option} field="note" label="Note" type="text" />
      {option.shippedAt && (
        <span className={styles.optionShipped}>
          <span
            className={styles.optionShippedOn}
            title={`Shipped ${formatDate(option.shippedAt)}`}
          >
            {shippedOn(option.shippedAt)}
          </span>
          {/* Unship is an admin's, so a member reads the date and nothing more. */}
          {canEdit && (
            <button
              type="button"
              className={styles.optionUnship}
              aria-label={`Unship ${option.name}`}
              onClick={unship.ask}
            >
              Unship
            </button>
          )}
        </span>
      )}
    </span>
  );
}

/**
 * One box of the plan. It saves on blur and owes its edit to a closed tab, as
 * every box of words does. The note is markdown, so it is a box that keeps
 * its lines: an input would strip them.
 */
function OptionField({
  option,
  field,
  label,
  type,
}: {
  option: PropertyDTO["options"][number];
  field: "startAt" | "targetAt" | "note";
  label: string;
  type: "date" | "text";
}) {
  const { patchOption } = useBoard();
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const saved = option[field];
  /* Only what this tab typed may be written back, as with the name. A ref
     and not state: a tab closed straight after a keystroke goes before the
     render that state would wait for. */
  const typed = useRef(false);
  /* A date box with one part cleared answers "" as an empty one does. Only
     badInput tells them apart, and a half date is not a date taken away. */
  const halfDate = () => type === "date" && box.current?.validity.badInput === true;
  /* Whether the box draws its placeholder. The box is not controlled, so
     this follows what it holds rather than what is saved. */
  const [empty, setEmpty] = useState(!saved);

  useSaveOnLeave(() => {
    if (!typed.current || halfDate()) return null;
    const edit = optionEdit(box.current?.value ?? "", saved);
    return edit === undefined
      ? null
      : { method: "PATCH", url: `/api/options/${option.id}`, body: { [field]: edit } };
  });

  /* The note grows with its lines. `field-sizing: content` does it in CSS,
     but not in every browser, so the rest measure it, as the column's
     composer does. Before paint, so no frame shows a scrollbar. */
  const grow = useCallback(() => {
    const el = box.current;
    if (type !== "text" || !el || fieldSizes()) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [type]);

  useLayoutEffect(() => {
    if (box.current && document.activeElement !== box.current) {
      box.current.value = saved ?? "";
      setEmpty(!saved);
    }
    grow();
  }, [saved, grow]);

  const shared = {
    ref: box,
    "aria-label": `${label} of ${option.name}`,
    title: label,
    defaultValue: saved ?? "",
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      typed.current = true;
      setEmpty(e.target.value === "");
      grow();
    },
    onBlur: (e: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      /* A box nobody typed in writes nothing, so what it shows can never
         replace what is saved. */
      if (!typed.current) return;
      typed.current = false;
      if (halfDate()) {
        e.target.value = saved ?? "";
        setEmpty(!saved);
        return;
      }
      const edit = optionEdit(e.target.value, saved);
      if (edit !== undefined) void patchOption(option.id, { [field]: edit });
    },
  };

  if (type === "text") {
    return (
      <textarea
        {...shared}
        className={styles.optionNote}
        rows={1}
        placeholder="Note"
        maxLength={NOTE_MAX}
        /* Enter ends the edit, as in every other box; Shift+Enter makes a line. */
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
    );
  }
  return (
    <input
      {...shared}
      type="date"
      className={`${styles.optionDate} ${empty ? styles.optionDateEmpty : ""}`}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

/**
 * Which views draw a property as their columns or rows. A property nothing
 * groups says nothing. The roles it plays are its tags, so they are not said
 * twice here. Read from pointers the board already sends, so it decides
 * nothing.
 */
function UsedFor({ property, data }: { property: PropertyDTO; data: BoardData }) {
  const grouped = data.views.filter(
    (v) => GROUPED_KINDS.includes(v.kind) && v.groupById === property.id,
  );
  const boards = grouped.filter((v) => v.kind === "board").map((v) => v.name);
  const roadmaps = grouped.filter((v) => v.kind === "roadmap").map((v) => v.name);
  const parts: string[] = [];
  if (boards.length) parts.push(`Columns of ${boards.join(", ")}`);
  if (roadmaps.length) parts.push(`Rows of ${roadmaps.join(", ")}`);
  if (!parts.length) return null;
  /* One line, cut at the end, so a long list of views never makes the head
     two lines tall. The whole of it is in the title. */
  return (
    <span className={styles.propUse} data-testid="property-use" title={parts.join(" · ")}>
      {parts.map((part, i) => (
        <span key={i}>
          {i > 0 && <span className={styles.propUseDot}> · </span>}
          {part}
        </span>
      ))}
    </span>
  );
}

/**
 * Who plays each board role, above the list. A role that is set links to its
 * property; one that is off says what the board does without it, and offers
 * an owner or an admin the way to turn it on. A member reads the same strip
 * with no control on it.
 */
function RoleStrip() {
  const { data } = useBoard();
  const canEdit = canManage(data.project.role);
  return (
    <div className={styles.roleStrip} data-testid="role-strip">
      {boardRoles(data).map((tile) => (
        <RoleTileView key={tile.role} tile={tile} canEdit={canEdit} />
      ))}
    </div>
  );
}

/* Takes the page to a property's row and puts the caret in its name. */
function goToProperty(propertyId: string) {
  const row = document.getElementById(propertyAnchor(propertyId));
  if (!row) return;
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  row.querySelector<HTMLInputElement>(`.${styles.propName} input`)?.focus({ preventScroll: true });
}

function RoleTileView({ tile, canEdit }: { tile: RoleTile; canEdit: boolean }) {
  const { property } = tile;
  const label = <span className={styles.roleName}>{tile.name}</span>;
  if (!property) {
    return (
      <div className={`${styles.roleTile} ${styles.roleOffTile}`} data-testid="role-tile">
        {label}
        <span className={styles.roleOff}>Not set</span>
        <span className={styles.roleLine}>{tile.off}</span>
        {canEdit && <RoleOn role={tile.role} />}
      </div>
    );
  }
  const anchor = propertyAnchor(property.id);
  return (
    <a
      href={`#${anchor}`}
      className={`${styles.roleTile} ${styles.roleSet}`}
      data-testid="role-tile"
      onClick={(e) => {
        e.preventDefault();
        goToProperty(property.id);
      }}
    >
      {label}
      <span className={styles.roleAnswer}>
        <strong>{property.name}</strong>
        {tile.detail && <span className={styles.roleDetail}> · {tile.detail}</span>}
        {tile.done.length > 0 && (
          <span className={styles.roleDetail}>
            {" is "}
            {tile.done.map((o, i) => (
              <span key={o.id}>
                {i > 0 && ", "}
                <span className={styles.roleDot} style={{ background: o.color }} aria-hidden />
                {o.name}
              </span>
            ))}
            {tile.more > 0 && ` +${tile.more}`}
          </span>
        )}
      </span>
    </a>
  );
}

/** The way an off role is turned on, from its tile. Only an owner or an admin sees it. */
function RoleOn({ role }: { role: BoardRole }) {
  if (role === "types" || role === "done") return <RolePick role={role} />;
  if (role === "releases") return <UseReleases />;
  return <UseSprints />;
}

const PICK_QUESTION: Record<"types" | "done", string> = {
  types: "Which property holds the types?",
  done: "Which property says a task is done?",
};

/*
 * Pick a select for Done when or the types. Done when needs an option to be
 * an answer, so a pick names the last one, which is where a select that runs
 * from start to finish keeps its end. The ticks are then the property's to
 * change, which is where the page goes.
 */
function RolePick({ role }: { role: "types" | "done" }) {
  const { data, send, refresh, notify } = useBoard();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  /* A pick waits for its answer, so a second one cannot land on top of it. */
  const [sending, setSending] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss<HTMLDivElement>(close, open);
  const menu = useRef<HTMLDivElement>(null);
  /* What the route accepts: any select or sprint property, and for Done when
     one with an option to name. */
  const choices = data.properties.filter(
    (p) => isSelect(p.type) && (role === "types" || p.options.length > 0),
  );

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [open]);

  function walk(event: React.KeyboardEvent<HTMLDivElement>) {
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const key = event.key;
    let next: number | null = null;
    if (key === "ArrowDown") next = (at + 1) % items.length;
    else if (key === "ArrowUp") next = (at - 1 + items.length) % items.length;
    else if (key === "Home") next = 0;
    else if (key === "End") next = items.length - 1;
    else if (key === "Tab") setOpen(false);
    if (next === null) return;
    event.preventDefault();
    items[next].focus();
  }

  async function pick(property: PropertyDTO) {
    if (sending) return;
    setSending(true);
    setOpen(false);
    const last = property.options[property.options.length - 1];
    try {
      await send.patch(
        `/api/projects/${data.project.id}`,
        role === "types"
          ? { typeBy: property.id }
          : { doneWhen: { propertyId: property.id, optionIds: [last.id] } },
      );
      await refresh();
      router.refresh();
      goToProperty(property.id);
    } catch (err) {
      notify(errorText(err, "Could not save."));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={styles.roleAct} ref={ref}>
      <Button
        variant="ghost"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={sending}
        onClick={() => setOpen((v) => !v)}
      >
        Pick ▾
      </Button>
      {open && (
        <div
          ref={menu}
          className={styles.rolePop}
          role="menu"
          aria-label={PICK_QUESTION[role]}
          onKeyDown={(e) => {
            /* The press that opened it takes the focus back. */
            if (e.key === "Escape") ref.current?.querySelector("button")?.focus();
            walk(e);
          }}
        >
          <Label className={styles.rolePopHead}>{PICK_QUESTION[role]}</Label>
          {choices.length === 0 && (
            <span className={styles.rolePopNote}>This board has no select property yet.</span>
          )}
          {choices.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitem"
              className={styles.rolePopItem}
              onClick={() => void pick(p)}
            >
              <span className={styles.rolePopName}>{p.name}</span>
              <span className={styles.rolePopNote}>
                {PROPERTY_TYPE_LABEL[p.type]} · {p.options.length}{" "}
                {p.options.length === 1 ? "option" : "options"}
              </span>
            </button>
          ))}
          {role === "done" && (
            <span className={`${styles.rolePopNote} ${styles.rolePopFoot}`}>
              You tick its done options on the property.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/* Turns releases on through the route Project uses: it takes the first dated
   select there is, or makes one and its roadmap. */
function UseReleases() {
  const { data, send, refresh, notify } = useBoard();
  const [sending, setSending] = useState(false);

  async function use() {
    if (sending) return;
    setSending(true);
    try {
      await send.post(`/api/projects/${data.project.id}/releases`, {});
      await refresh();
    } catch (err) {
      notify(errorText(err, "Could not turn releases on."));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={styles.roleAct}>
      <Button variant="ghost" disabled={sending} onClick={() => void use()}>
        Use releases
      </Button>
    </div>
  );
}

/*
 * Sprints make a property and its views from a length and a first day, so the
 * press asks for both first. It is a form that makes a thing: nothing is sent
 * until its own button.
 */
function UseSprints() {
  const { data, send, refresh, notify } = useBoard();
  const [open, setOpen] = useState(false);
  const [length, setLength] = useState(String(CADENCE_DEFAULT.length));
  const [startAt, setStartAt] = useState(data.today);
  const [sending, setSending] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss<HTMLDivElement>(close, open);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);

  async function use() {
    if (sending) return;
    setSending(true);
    try {
      await send.post(`/api/projects/${data.project.id}/sprints`, {
        length: Number(length.trim()),
        startAt,
      });
      setOpen(false);
      await refresh();
    } catch (err) {
      notify(errorText(err, "Could not turn sprints on."));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={styles.roleAct} ref={ref}>
      <Button
        variant="ghost"
        aria-expanded={open}
        disabled={sending}
        onClick={() => setOpen((v) => !v)}
      >
        Use sprints
      </Button>
      {open && (
        <form
          className={styles.rolePop}
          aria-label="Use sprints"
          onSubmit={(e) => {
            e.preventDefault();
            void use();
          }}
        >
          <label className={styles.cadenceBox}>
            <Input
              ref={first}
              aria-label="Sprint length in days"
              inputMode="numeric"
              className={styles.cadenceInput}
              value={length}
              onChange={(e) => setLength(e.target.value)}
            />
            days, from
          </label>
          <Input
            aria-label="First day of the first sprint"
            type="date"
            value={startAt}
            onChange={(e) => setStartAt(e.target.value)}
          />
          <Button type="submit" disabled={sending}>
            Use sprints
          </Button>
        </form>
      )}
    </div>
  );
}

/** The selects a property may be shown by: any single select but itself. */
function whenCandidates(property: PropertyDTO, all: PropertyDTO[]): PropertyDTO[] {
  return all.filter((p) => p.id !== property.id && isSelect(p.type));
}

/**
 * "Shown when Type is Bug or Story": a select, then its options. Each tick
 * saves at once, as the dated switch does. Untick the last one and the rule
 * goes, because an empty set would read as always shown anyway.
 *
 * A rule at rest is one chip that says it in words; a press opens it, and
 * the open row reads as the same sentence with boxes in it, so the words are
 * not said twice. The way out is a word, never a ✕ beside the ✕ that
 * deletes the property.
 */
function WhenRow({
  property,
  canEdit,
  open,
  onOpen,
}: {
  property: PropertyDTO;
  canEdit: boolean;
  /** Whether the boxes are out. A new rule starts open. */
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const { data } = useBoard();
  const { rule, asking, toggle, write, confirm, cancel } = useWhenWrite(property);
  const candidates = whenCandidates(property, data.properties);
  /* A select picked and not yet answered writes nothing, as a new filter rule
     does: the rule is the select and at least one option. */
  const [picked, setPicked] = useState<string | null>(null);
  const shownBy = candidates.find((p) => p.id === (picked ?? rule?.propertyId)) ?? null;
  const ticked = rule && shownBy && rule.propertyId === shownBy.id ? rule.optionIds : [];
  const editing = canEdit && (open || !rule);

  function clear() {
    setPicked(null);
    onOpen(false);
    if (rule) void write(null);
  }

  return (
    <div
      className={styles.when}
      onKeyDown={(e) => {
        /* Escape folds a rule back into its chip; a new one has nothing to
           fold into, so it goes. */
        if (e.key !== "Escape" || !editing || asking) return;
        if (rule) onOpen(false);
        else clear();
      }}
    >
      {rule && canEdit ? (
        <button
          type="button"
          className={`${styles.whenChip} ${open ? styles.whenChipOpen : ""}`}
          aria-expanded={open}
          title={open ? "Fold the rule" : "Change the rule"}
          onClick={() => onOpen(!open)}
        >
          <span data-testid="when-said">
            {open ? "Shown when" : whenSaid(rule, data.properties)}
          </span>
          <Chevron size={10} className={styles.whenChipCaret} />
        </button>
      ) : (
        <span className={styles.whenSaid} data-testid="when-said">
          {rule ? whenSaid(rule, data.properties) : "Shown when"}
        </span>
      )}
      {/* The grid on the types property reads every such rule at once. */}
      {rule && !editing && rule.propertyId === data.project.typeBy && (
        <a
          className={styles.whenLink}
          href={`#${propertyAnchor(rule.propertyId)}`}
          onClick={(e) => {
            e.preventDefault();
            goToProperty(rule.propertyId);
          }}
        >
          See the types
        </a>
      )}
      {editing && (
        <>
          <Select
            aria-label={`Shown when of ${property.name}`}
            className={styles.whenPick}
            value={shownBy?.id ?? ""}
            onChange={(picked) => setPicked(picked || null)}
            options={[
              { value: "", label: "Pick a select" },
              ...candidates.map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
          {shownBy && <span className={styles.whenIs}>is</span>}
          {shownBy &&
            [...shownBy.options.map((o) => o.id), NO_VALUE_KEY].map((id) => (
              <Checkbox
                key={id}
                label={keyName(id, shownBy, [])}
                checked={ticked.includes(id)}
                onChange={(e) => void toggle(shownBy, id, e.target.checked)}
              />
            ))}
          <Button
            variant="text"
            className={styles.whenOut}
            aria-label={rule ? `Always show ${property.name}` : "Cancel"}
            title={rule ? "Clear the rule: always show this property" : undefined}
            onClick={clear}
          >
            {rule ? "Always show" : "Cancel"}
          </Button>
        </>
      )}
      {asking && (
        <div className={styles.whenAsk} data-testid="when-confirm">
          <ConfirmRow
            question={asking.question}
            confirmLabel="Yes, hide"
            onConfirm={confirm}
            onCancel={cancel}
          />
        </div>
      )}
    </div>
  );
}

/**
 * What the other task calls a Tasks property: "Duplicated by" for "Duplicate
 * of". Empty reads under the property's own name, which the box shows greyed,
 * so "Relates to" needs nothing typed. It saves on blur, as the name does,
 * and on leave; emptying it takes it off.
 */
function ReverseNameRow({ property, mayEdit }: { property: PropertyDTO; mayEdit: boolean }) {
  const { patchProperty } = useBoard();
  const saved = property.config.reverseName ?? "";
  const [draft, setDraft] = useState(saved);
  /* Only what this tab typed may be written back, as for the name. */
  const [typed, setTyped] = useState(false);
  const trimmed = draft.trim();
  const edit = typed && trimmed !== saved ? trimmed : null;
  useSaveOnLeave(() =>
    edit === null
      ? null
      : {
          method: "PATCH",
          url: `/api/properties/${property.id}`,
          body: { reverseName: edit || null },
        },
  );
  return (
    <div className={styles.cadence}>
      <label className={styles.cadenceBox}>
        On the task it points at, it reads as
        <Input
          aria-label={`Reverse name of ${property.name}`}
          className={styles.reverseInput}
          maxLength={40}
          placeholder={property.name}
          value={typed ? draft : saved}
          disabled={!mayEdit}
          onChange={(e) => {
            setDraft(e.target.value);
            setTyped(true);
          }}
          onBlur={() => {
            setTyped(false);
            if (edit !== null) void patchProperty(property.id, { reverseName: edit || null });
            setDraft(edit ?? saved);
          }}
        />
      </label>
    </div>
  );
}

/**
 * The cadence of an iteration that is not the sprints. The sprints carry
 * theirs in their role panel. The box saves on blur, and on leave for a tab
 * closed while it still has the focus.
 */
function CadenceRow({ property, canEdit }: { property: PropertyDTO; canEdit: boolean }) {
  const cadence = readCadence(property.config);
  return (
    <div className={styles.cadence}>
      <CadenceBox
        property={property}
        field="length"
        saved={cadence.length}
        max={LENGTH_MAX}
        label="Sprint length in days"
        unit="days a sprint"
        canEdit={canEdit}
      />
    </div>
  );
}

function CadenceBox({
  property,
  field,
  saved,
  max,
  label,
  unit,
  canEdit,
}: {
  property: PropertyDTO;
  field: keyof Cadence;
  saved: number;
  max: number;
  label: string;
  unit: string;
  canEdit: boolean;
}) {
  const { patchProperty } = useBoard();
  const [draft, setDraft] = useState(String(saved));
  /* Only what this tab typed may be written back, as for the name. */
  const [typed, setTyped] = useState(false);
  const edit = typed ? cadenceEdit(draft, saved, max) : null;
  useSaveOnLeave(() =>
    edit === null
      ? null
      : {
          method: "PATCH",
          url: `/api/properties/${property.id}`,
          body: { cadence: { [field]: edit } },
        },
  );
  return (
    <label className={styles.cadenceBox}>
      <Input
        aria-label={`${label} of ${property.name}`}
        inputMode="numeric"
        className={styles.cadenceInput}
        value={typed ? draft : String(saved)}
        disabled={!canEdit}
        onChange={(e) => {
          setDraft(e.target.value);
          setTyped(true);
        }}
        onBlur={() => {
          setTyped(false);
          if (edit !== null) void patchProperty(property.id, { cadence: { [field]: edit } });
          setDraft(String(edit ?? saved));
        }}
      />
      {unit}
    </label>
  );
}
