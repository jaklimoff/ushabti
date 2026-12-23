"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useBoard } from "@/components/board/store";
import { TaskCard } from "@/components/board/TaskCard";
import { Button, IconButton, Pill } from "@/components/ui/Button";
import { Card, Foot, Note, Tag } from "@/components/ui/Layout";
import { ConfirmRow, useConfirm } from "@/components/ui/ConfirmRow";
import { Segmented } from "@/components/ui/Segmented";
import { Chevron, ViewKindMark } from "@/components/ui/Marks";
import {
  canEdge,
  cardItems as itemsOf,
  defaultCardView,
  mainBoardGroupById,
  MODES_FOR_KIND,
  previewTasks,
  sampleParent,
  sampleTask,
  setCardMode,
  setCardPlace,
  viewOf,
  type CardItem,
} from "@/lib/card-view";
import {
  CARD_PLACE_LABEL,
  drawsCards,
  PROPERTY_TYPE_LABEL,
  type CardMode,
  type CardPlace,
  type CardView,
  type ViewDTO,
} from "@/lib/types";
import { canManage } from "@/lib/roles";
import { CardDrawing } from "./CardDrawing";
import { OtherProjects } from "./OtherProjects";
import { PageHead } from "./SettingsShell";
import styles from "./settings.module.css";

/**
 * The Card page: the default card, or one view's. A row on Views used to
 * carry each view's editor, and the default sat above them, so the page held
 * up to seven editors and the one that mattered most was a click away. Here
 * the picker says whose card it is and whether it follows the default.
 */
export function CardPanel() {
  const { data } = useBoard();
  const params = useSearchParams();
  const base = `/p/${data.project.id}/settings/card`;
  /* A roadmap draws bars, so it has no card to pick. */
  const drawing = data.views.filter((v) => drawsCards(v.kind));
  const picked = drawing.find((v) => v.id === params.get("of")) ?? null;
  const from = params.get("from");
  const hrefOf = (view: ViewDTO | null) => {
    const query = new URLSearchParams();
    if (view) query.set("of", view.id);
    if (from) query.set("from", from);
    const said = query.toString();
    return said ? `${base}?${said}` : base;
  };

  return (
    <>
      <PageHead
        title="Card"
        note="What a task carries on a board, and in a row of a list. Every view draws the default card until it gets one of its own."
      />
      <section className={styles.cardPage}>
        <nav className={styles.whose} aria-label="Whose card">
          <WhoseLink href={hrefOf(null)} on={!picked}>
            <span className={styles.whoseName}>Default</span>
          </WhoseLink>
          <span className={styles.whoseSep} aria-hidden />
          {drawing.map((view) => (
            <WhoseLink key={view.id} href={hrefOf(view)} on={picked?.id === view.id}>
              <span className={styles.viewGlyph} aria-hidden>
                <ViewKindMark kind={view.kind} />
              </span>
              <span className={styles.whoseName}>{view.name}</span>
              {view.cardView != null ? (
                <Tag accent>Own</Tag>
              ) : (
                <span className={styles.whoseFollows}>default</span>
              )}
            </WhoseLink>
          ))}
        </nav>
        <div className={styles.defaultCard} data-testid="default-card">
          {picked == null ? (
            <DefaultCard />
          ) : picked.cardView != null ? (
            <OwnCard view={picked} />
          ) : (
            <FollowingCard view={picked} defaultHref={hrefOf(null)} />
          )}
        </div>
      </section>
      {/* It writes the project's default card, so a view's card has no such row. */}
      {picked == null && <OtherProjects />}
    </>
  );
}

function WhoseLink({
  href,
  on,
  children,
}: {
  href: string;
  on: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={on ? "page" : undefined}
      className={`${styles.whoseLink} ${on ? styles.whoseOn : ""}`}
    >
      {children}
    </Link>
  );
}

function DefaultCard() {
  const { data } = useBoard();
  const drawing = data.views.filter((v) => drawsCards(v.kind));
  const follow = drawing.filter((v) => v.cardView == null).map((v) => v.name);
  const own = drawing.filter((v) => v.cardView != null).map((v) => v.name);
  /* Only the kinds this project has are named. */
  const bars = (["roadmap", "timeline"] as const).filter((k) =>
    data.views.some((v) => v.kind === k),
  );
  return (
    <>
      <p className={styles.defaultCardSaid} data-testid="default-card-followers">
        <Note>
          {followersSaid(follow, own)}
          {bars.length > 0 && ` A ${bars.join(" or a ")} draws no card.`}
        </Note>
      </p>
      <CardEditor />
    </>
  );
}

/* Throwing a copy away loses what somebody arranged, so it asks in place. */
function OwnCard({ view }: { view: ViewDTO }) {
  const { data, resetCardView } = useBoard();
  const confirm = useConfirm();
  return (
    <>
      {confirm.asking ? (
        <ConfirmRow
          question={`Use the default card for ${view.name}? Its own card goes, and it draws the default again.`}
          confirmLabel="Yes, use the default"
          onConfirm={() => confirm.confirm(() => void resetCardView(view.id))}
          onCancel={confirm.cancel}
        />
      ) : (
        <div className={styles.viewFork} data-testid="view-fork">
          <Note>{view.name} has a card of its own. A change to the default does not reach it.</Note>
          {canManage(data.project.role) && (
            <Button
              variant="ghost"
              aria-label={`Use the default card for ${view.name}`}
              onClick={confirm.ask}
            >
              Use the default
            </Button>
          )}
        </div>
      )}
      <CardEditor key={view.id} viewId={view.id} startOn={view.kind === "list" ? "list" : "card"} />
    </>
  );
}

/**
 * A view that follows the default shows what it draws and no editor: a change
 * here would have been a change to a copy nobody asked for. Making the copy
 * is its own press, and it copies what the view draws now, so nothing moves.
 */
function FollowingCard({ view, defaultHref }: { view: ViewDTO; defaultHref: string }) {
  const { cardItemsOf, setCardView } = useBoard();
  const items = useMemo(() => cardItemsOf(view.id), [cardItemsOf, view.id]);
  return (
    <>
      <div className={styles.viewFork} data-testid="view-fork">
        <Note>
          {view.name} follows the default card. Change the default, and {view.name} changes with it.
        </Note>
        <Button variant="ghost" onClick={() => void setCardView(viewOf(items), view.id)}>
          Give {view.name} its own card
        </Button>
      </div>
      <div className={`${styles.cardLayout} ${styles.followsLayout}`}>
        <Preview items={items} lit={null} />
      </div>
      <Link className={styles.viewBoardLink} href={defaultHref} scroll={false}>
        Change the default card
      </Link>
    </>
  );
}

function namesSaid(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export function followersSaid(follow: string[], own: string[]): string {
  const follows = follow.length
    ? `${namesSaid(follow)} ${follow.length === 1 ? "follows" : "follow"} it.`
    : "No view follows it.";
  if (!own.length) return follows;
  return `${follows} ${namesSaid(own)} ${own.length === 1 ? "has a card" : "have cards"} of ${own.length === 1 ? "its" : "their"} own.`;
}

/**
 * The card editor, for the project's card or for one view's own copy. It is
 * the same editor either way, so a view's card cannot be arranged in a way
 * the project's cannot; the first change to a view with no copy writes one.
 * The Card page draws it beside a preview; the board's Card panel draws it
 * bare, and says above it what a view's own card means.
 * The panel also draws one board card above it, because the drawing alone
 * reads as a card twice the size of the ones behind it.
 */
export function CardEditor({
  viewId = null,
  bare = false,
  sample = false,
  startOn = "card",
  drawer = null,
}: {
  viewId?: string | null;
  /** No preview beside it: the board panel draws its own card above. */
  bare?: boolean;
  /** One board card on the stand-in task above the editor. */
  sample?: boolean;
  /**
   * The shape the editor opens on. A list draws columns and never a card, so
   * a list view's editor starts on the rows. Only where it starts: the card
   * view is one object, and the other shape is one press away.
   */
  startOn?: "card" | "list";
  /**
   * The board's Layout drawer: a section headed Card, with the switch in its
   * heading and this note under it, and the sample held in view while the
   * drawing scrolls under it.
   */
  drawer?: { note: React.ReactNode } | null;
}) {
  const { data, cardItemsOf, setCardView, resetCardView } = useBoard();
  /* The drawing is the way a pointer arranges the card; the list is the same
     editor as rows, and stays whole for the keyboard and a screen reader. */
  const [shape, setShape] = useState<"card" | "list">(startOn);
  const [open, setOpen] = useState<string | null>(null);
  /* The row under the pointer or the keys. It and the open row point at
     their chip on the preview, so the list and the card read as one. */
  const [near, setNear] = useState<string | null>(null);
  const confirm = useConfirm();
  /* The stuck sample is no place a chip lands: the zones scrolled under it
     cannot be seen, so a drop there puts the chip back. */
  const shield = useRef<HTMLDivElement>(null);
  const target = viewId ? (data.views.find((v) => v.id === viewId) ?? null) : null;
  const cardItems = useMemo(() => cardItemsOf(viewId), [cardItemsOf, viewId]);

  /* The card view is everybody's, so a reset names what it moves: the rows
     whose place or reading differ from the default. The default is the one the
     store puts back, worked out the same way. There is no order to count: it
     is the order of the properties, and a reset leaves that alone. */
  const changed = useMemo(() => {
    const fresh = itemsOf(
      defaultCardView(data.properties, mainBoardGroupById(data.views)),
      data.properties,
    );
    return cardItems.filter((item) => {
      const other = fresh.find((f) => f.id === item.id);
      return !other || other.place !== item.place || other.mode !== item.mode;
    }).length;
  }, [cardItems, data.properties, data.views]);

  /* A click says what the whole card view becomes, not what one row does. */
  const view: CardView = useMemo(() => viewOf(cardItems), [cardItems]);

  const shown = cardItems.filter((i) => i.place !== "off").length;
  const edge = cardItems.find((i) => i.place === "edge") ?? null;

  if (viewId && !target) return null;

  const pickShape = (next: "card" | "list") => {
    setOpen(null);
    setNear(null);
    setShape(next);
  };

  return (
    <>
      {drawer ? (
        <>
          <div className={styles.layoutHead}>
            <h3 className={styles.layoutHeadName}>Card</h3>
            <Segmented
              aria-label="Arrange the card as"
              options={[
                { id: "card", label: "Drawing" },
                { id: "list", label: "Rows" },
              ]}
              value={shape}
              onChange={pickShape}
            />
          </div>
          {drawer.note}
          {sample && <SampleCard items={cardItems} lit={near ?? open} held={shield} />}
          {shape === "card" && (
            <Note>Drag a chip to move it. Click one to change how it reads.</Note>
          )}
        </>
      ) : (
        <>
          {sample && <SampleCard items={cardItems} lit={near ?? open} />}

          <div className={styles.shapeToggle} role="group" aria-label="Arrange the card as">
            {(["card", "list"] as const).map((s) => (
              <Pill key={s} on={shape === s} onClick={() => pickShape(s)}>
                {s === "card" ? "Card" : "List"}
              </Pill>
            ))}
          </div>
        </>
      )}

      <div className={bare ? undefined : styles.cardLayout}>
        <Card
          className={
            shape === "card"
              ? `${styles.drawingCard} ${drawer ? styles.drawingCardHeld : ""}`
              : undefined
          }
        >
          {shape === "card" ? (
            <CardDrawing
              shield={drawer ? shield : undefined}
              items={cardItems}
              open={open}
              onOpen={setOpen}
              onNear={setNear}
              onPlace={(id, place) => void setCardView(setCardPlace(view, id, place), viewId)}
              onMode={(id, mode) => void setCardView(setCardMode(view, id, mode), viewId)}
            />
          ) : (
            <>
              <div className={styles.cardHead}>
                <span className={styles.cardHeadName}>On the card</span>
                <span className={styles.cardHeadType}>Type</span>
                <span className={styles.cardHeadPlace}>Place</span>
              </div>

              {cardItems.map((item) => (
                <CardRowBox
                  key={item.id}
                  item={item}
                  edgeHolder={edge}
                  open={open === item.id}
                  onNear={(on) =>
                    setNear((current) => (on ? item.id : current === item.id ? null : current))
                  }
                  onToggle={() => setOpen((current) => (current === item.id ? null : item.id))}
                  onClose={() => setOpen(null)}
                  onPlace={(place) => void setCardView(setCardPlace(view, item.id, place), viewId)}
                  onMode={(mode) => void setCardView(setCardMode(view, item.id, mode), viewId)}
                />
              ))}
            </>
          )}

          {confirm.asking ? (
            <ConfirmRow
              question={`Reset the card view for everyone? ${changed} ${changed === 1 ? "row goes" : "rows go"} back to the default.`}
              confirmLabel="Yes, reset"
              onConfirm={() => confirm.confirm(() => void resetCardView(viewId))}
              onCancel={confirm.cancel}
            />
          ) : (
            <Foot>
              {/* A view's way back to the default is said above its editor. */}
              {!target && (
                <Button
                  variant="ghost"
                  disabled={changed === 0}
                  title={changed === 0 ? "The card view is already the default" : undefined}
                  onClick={() => {
                    setOpen(null);
                    confirm.ask();
                  }}
                >
                  Reset to default
                </Button>
              )}
              <span style={{ flex: 1 }} />
              <Note>
                {shown} of {cardItems.length} on the card
              </Note>
            </Foot>
          )}
        </Card>

        {!bare && <Preview items={cardItems} lit={near ?? open} />}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* One row                                                             */
/* ------------------------------------------------------------------ */

function CardRowBox({
  item,
  edgeHolder,
  open,
  onNear,
  onToggle,
  onClose,
  onPlace,
  onMode,
}: {
  item: CardItem;
  edgeHolder: CardItem | null;
  open: boolean;
  /** The pointer or the focus came onto the row, or left it. */
  onNear: (on: boolean) => void;
  onToggle: () => void;
  onClose: () => void;
  onPlace: (place: CardPlace) => void;
  onMode: (mode: CardMode) => void;
}) {
  const off = item.place === "off";
  const modes = MODES_FOR_KIND[item.kind];

  let hint: string;
  if (item.fixed) hint = "The title always sits under the header. It cannot move or come off.";
  else if (item.place === "edge")
    hint = "A stripe down the left. Colour only, one property at a time.";
  else if (!canEdge(item.kind)) hint = "No colours of its own, so the edge stripe is out.";
  else if (edgeHolder && edgeHolder.id !== item.id)
    hint = `Taking the edge takes ${edgeHolder.name} off the card.`;
  else hint = "Choose a box. Left and right are the two ends of the same row.";

  return (
    <div
      className={styles.cardRowBox}
      data-testid="card-row"
      data-place={item.place}
      onMouseEnter={() => onNear(true)}
      onMouseLeave={() => onNear(false)}
      onFocus={() => onNear(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onNear(false);
      }}
    >
      <div className={styles.cardRow}>
        <span className={styles.cardRowName}>
          <span className={off ? styles.cardRowOff : undefined}>{item.name}</span>
        </span>

        <span className={styles.cardRowType}>
          <Tag>{item.property ? PROPERTY_TYPE_LABEL[item.property.type] : "Task"}</Tag>
        </span>

        <button
          type="button"
          className={`${styles.placeCell} ${open ? styles.placeCellOpen : ""}`}
          aria-expanded={open}
          aria-label={`${item.name} on the card: ${CARD_PLACE_LABEL[item.place]}`}
          title={item.fixed ? "The title cannot move" : "Choose how it reads and where it sits"}
          disabled={item.fixed}
          onClick={onToggle}
        >
          {/* The dot says it is on the card, and nothing about which colour:
              the first option's colour read as a status. The edge is colour
              itself, so its bar keeps it. */}
          {!off && !item.fixed && (
            <span
              className={item.place === "edge" ? styles.placeCellBar : styles.placeCellDot}
              style={item.place === "edge" ? { background: item.color } : undefined}
            />
          )}
          <span className={off ? styles.cardRowOff : undefined}>
            {CARD_PLACE_LABEL[item.place]}
          </span>
          {!item.fixed && <Chevron size={10} className={styles.placeCellCaret} />}
        </button>
      </div>

      {open && (
        <div className={styles.cardEditor} data-testid="card-editor">
          <div className={styles.cardEditorHead}>
            <span className={styles.cardEditorTitle}>{item.name} on the card</span>
            <span style={{ flex: 1 }} />
            <IconButton label={`Close ${item.name}`} title="Close" onClick={onClose}>
              ✕
            </IconButton>
          </div>

          <div className={styles.cardField}>
            <span className={styles.cardFieldLabel}>Reads as</span>
            <span className={styles.cardFieldBody}>
              <span className={styles.modes} role="group" aria-label={`How ${item.name} reads`}>
                {modes.map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    className={`${styles.mode} ${item.mode === mode.id ? styles.modeOn : ""}`}
                    aria-pressed={item.mode === mode.id}
                    onClick={() => onMode(mode.id)}
                  >
                    {mode.label}
                  </button>
                ))}
              </span>
              <Note>{modeSaid(item)}</Note>
            </span>
          </div>

          <div className={styles.cardField}>
            <span className={styles.cardFieldLabel}>Place</span>
            <PlaceGrid item={item} edgeHolder={edgeHolder} onPlace={onPlace} />
          </div>

          <Note>{hint}</Note>

          <div className={styles.cardEditorFoot}>
            {!off && (
              <Button
                variant="ghost"
                onClick={() => {
                  onPlace("off");
                  onClose();
                }}
              >
                Take off the card
              </Button>
            )}
            <span style={{ flex: 1 }} />
            <Note>saves as you click</Note>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * What the picked reading draws, in one sentence. The names of the modes are
 * short, and a newcomer cannot picture "Filled" or "Both" from the word.
 */
function modeSaid(item: CardItem): string {
  const { kind, mode } = item;
  if (kind === "select") {
    if (mode === "both") return "A dot of the option's colour, then its name, in a thin box.";
    if (mode === "fill") return "The option's name on a fill of its colour.";
    if (mode === "colour") return "A square of the option's colour, no words.";
    return "The option's name in a thin box, no colour.";
  }
  if (kind === "person") {
    if (mode === "avatar") return "Their face, no name.";
    if (mode === "text") return "Their name, no face.";
    return "Their face and their name, in a thin box.";
  }
  if (kind === "desc")
    return mode === "one"
      ? "The first line of the description."
      : "The first two lines of the description.";
  if (kind === "checklist" || kind === "parts")
    return mode === "bar"
      ? "A small bar of what is done, then the count."
      : "The count alone, as 1/4.";
  if (kind === "comments") return "A speech bubble and the number of comments.";
  if (kind === "title") return "The task's title, on its own line.";
  if (mode === "icon") return "The checkbox's icon when it is ticked, no words.";
  return mode === "boxed" ? "The words in a thin box." : "The words alone.";
}

/**
 * The card, drawn small enough to click. Each box is one place, and the title
 * bar sits between the header and the body because that is where it always is.
 */
function PlaceGrid({
  item,
  edgeHolder,
  onPlace,
}: {
  item: CardItem;
  edgeHolder: CardItem | null;
  onPlace: (place: CardPlace) => void;
}) {
  const cell = (place: CardPlace, label: string, className: string) => {
    const on = item.place === place;
    const allowed = place !== "edge" || canEdge(item.kind);
    const taken = place === "edge" && edgeHolder && edgeHolder.id !== item.id;
    return (
      <button
        type="button"
        className={`${className} ${on ? styles.placeOn : ""}`}
        aria-pressed={on}
        aria-label={`Put ${item.name} in the ${CARD_PLACE_LABEL[place].toLowerCase()}`}
        disabled={!allowed}
        title={
          !allowed
            ? "The edge carries colour only"
            : taken
              ? `Edge stripe — ${edgeHolder.name} has it`
              : CARD_PLACE_LABEL[place]
        }
        onClick={() => onPlace(place)}
      >
        {label}
      </button>
    );
  };

  return (
    <span className={styles.placeGrid}>
      {cell("edge", "", styles.placeEdge)}
      <span className={styles.placeCard}>
        <span className={styles.placeRow}>
          {cell("headerL", "L", styles.placeBox)}
          {cell("headerR", "R", styles.placeBox)}
        </span>
        <span className={styles.placeTitle} title="The title never moves" />
        {cell("body", "Body", styles.placeWide)}
        <span className={styles.placeRow}>
          {cell("footerL", "L", styles.placeBox)}
          {cell("footerR", "R", styles.placeBox)}
        </span>
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* The card itself                                                     */
/* ------------------------------------------------------------------ */

/**
 * The board's own card component, drawn from the same card view the board
 * reads. A preview that draws itself would drift from the board within a
 * release; this one cannot.
 */
function Preview({ items, lit }: { items: CardItem[]; lit: string | null }) {
  const { data, runOf, stoppedOf, nameOf } = useBoard();
  const cards = useRef<HTMLDivElement>(null);
  const tasks = useMemo(
    () => previewTasks(data.tasks, data.properties, data.members, data.project.key),
    [data.members, data.project.key, data.properties, data.tasks],
  );

  /* The stand-in task of an empty project names a stand-in parent, which is
     on no board, so the board's lookup cannot name it. */
  const stand = data.tasks.length ? null : sampleParent(data.project.key);
  const parentOf = (id: string) => nameOf(id) ?? (stand?.id === id ? stand : null);

  useLit(cards, items, lit, tasks);

  return (
    <aside className={styles.preview} aria-label="What a card looks like">
      <div className={styles.previewHead}>
        <span className={styles.previewTitle}>On the board</span>
        <span className={styles.previewLive}>Live</span>
      </div>
      <div className={styles.previewCards} ref={cards}>
        {tasks.map((task) => (
          <TaskCard
            key={task.id}
            task={task}
            items={items}
            parentKey={task.parentId ? (parentOf(task.parentId)?.key ?? null) : null}
            parentTitle={task.parentId ? (parentOf(task.parentId)?.title ?? null) : null}
            run={runOf(task.id)}
            stopped={stoppedOf(task.id)}
          />
        ))}
      </div>
      <Note>
        A card only draws what a task actually holds, so a task with no due date has a shorter
        footer than the one beside it.
      </Note>
    </aside>
  );
}

/**
 * The board panel's preview: one card, as wide as a board card, on the
 * stand-in task, so every row that is on the card has a value to show.
 */
function SampleCard({
  items,
  lit,
  held,
}: {
  items: CardItem[];
  lit: string | null;
  /** Held at the top of the drawer while the drawing scrolls under it. */
  held?: React.RefObject<HTMLDivElement | null>;
}) {
  const { data, runOf, stoppedOf } = useBoard();
  const cards = useRef<HTMLDivElement>(null);
  const stuck = useStuck(held);
  const task = useMemo(
    () => sampleTask(data.properties, data.members, data.project.key),
    [data.members, data.project.key, data.properties],
  );
  const parent = sampleParent(data.project.key);
  useLit(cards, items, lit, task);

  /* Inert: it is a picture of a card, so it takes no click and no tab stop. */
  const drawn = (
    <div
      className={styles.sampleCard}
      ref={cards}
      data-testid="card-sample"
      aria-label="What a card looks like"
      role="img"
    >
      <div inert>
        <TaskCard
          task={task}
          items={items}
          parentKey={parent.key}
          parentTitle={parent.title}
          run={runOf(task.id)}
          stopped={stoppedOf(task.id)}
        />
      </div>
    </div>
  );
  if (!held) return drawn;
  return (
    <div
      className={styles.sampleHeld}
      ref={held}
      data-testid="card-sample-held"
      data-stuck={stuck ? "" : undefined}
    >
      {drawn}
    </div>
  );
}

/**
 * Whether a sticky box is held at the top of the box that scrolls it. A box
 * the window is too low to hold, which CSS leaves static, is never stuck.
 */
function useStuck(ref: React.RefObject<HTMLElement | null> | undefined): boolean {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = ref?.current;
    if (!el) return;
    let root: HTMLElement | null = el.parentElement;
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) {
      root = root.parentElement;
    }
    if (!root) return;
    const scroller = root;
    const measure = () => {
      const sticky = getComputedStyle(el).position === "sticky";
      const at = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      setStuck(sticky && scroller.scrollTop > 0 && Math.abs(at) < 1);
    };
    measure();
    scroller.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      scroller.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [ref]);
  return stuck;
}

/**
 * The row a person is on points at its part of the card. The chips say which
 * row they were drawn for; the title, the description and the edge are the
 * card's own parts and are found by what they are. Marked from here, so the
 * card itself still draws and decides nothing.
 */
function useLit(
  cards: React.RefObject<HTMLDivElement | null>,
  items: CardItem[],
  lit: string | null,
  drawn: unknown,
) {
  useEffect(() => {
    const root = cards.current;
    const item = items.find((i) => i.id === lit);
    if (!root || !item || item.place === "off") return;
    const selector =
      item.place === "edge"
        ? '[data-testid="card-edge"]'
        : item.id === "_title"
          ? '[data-testid="card-title"]'
          : item.id === "_desc"
            ? `[data-testid="card-desc"], [data-item="_desc"]`
            : `[data-item="${CSS.escape(item.id)}"]`;
    const found = [...root.querySelectorAll(selector)];
    if (!found.length) return;
    for (const el of found) el.setAttribute("data-lit", "");
    root.setAttribute("data-lighting", "");
    return () => {
      for (const el of found) el.removeAttribute("data-lit");
      root.removeAttribute("data-lighting");
    };
  }, [cards, items, lit, drawn]);
}
