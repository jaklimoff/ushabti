import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, showTooltip, type ViewUpdate } from "@codemirror/view";
import { linkAt, openTarget, type DrawnLink } from "./live-markdown";

/**
 * A drawn link opens on a plain press, so the ways to change it were all
 * hidden, and a phone had none. A mouse that rests on a link, or a finger
 * that taps one, brings up a small bubble with Open and Edit. The plain press
 * still opens: the bubble only adds a way in.
 */

/** How long a mouse rests on a link before the bubble comes. */
export const HOVER_MS = 300;
/* How long the pointer may be off both the link and the bubble, so it can
   cross the gap between them. */
const LEAVE_MS = 250;
/* A finger that moved this far was scrolling, not tapping. */
const TAP_PX = 10;

const setBubble = StateEffect.define<DrawnLink | null>();

const bubble = StateField.define<DrawnLink | null>({
  create: () => null,
  update(shown, tr) {
    for (const e of tr.effects) if (e.is(setBubble)) shown = e.value;
    // Words that moved leave the bubble pointing at another place.
    return tr.docChanged ? null : shown;
  },
  provide: (field) =>
    showTooltip.compute([field], (state) => {
      const link = state.field(field);
      if (!link) return null;
      return { pos: link.from, end: link.to, above: true, create: (view) => draw(view, link) };
    }),
});

const same = (a: DrawnLink | null, b: DrawnLink | null) =>
  !!a && !!b && a.from === b.from && a.to === b.to;

function hide(view: EditorView) {
  if (view.state.field(bubble)) view.dispatch({ effects: setBubble.of(null) });
}

/** Where Edit puts the caret, which turns the link's line into its source. */
export function editLink(view: EditorView, link: DrawnLink) {
  view.focus();
  view.dispatch({
    selection: { anchor: link.end },
    effects: setBubble.of(null),
    scrollIntoView: true,
  });
}

function draw(view: EditorView, link: DrawnLink) {
  const dom = document.createElement("div");
  dom.className = "cm-lp-bubble";
  dom.setAttribute("role", "group");
  dom.setAttribute("aria-label", "Link");
  dom.setAttribute("data-testid", "link-bubble");
  const button = (words: string, act: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = words;
    // The press keeps the focus where it is, so the box does not blur first.
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", act);
    dom.append(b);
  };
  button("Open", () => {
    hide(view);
    openTarget(view, link.target);
  });
  button("Edit", () => editLink(view, link));
  dom.title = "key" in link.target ? link.target.key : link.target.href;
  return { dom };
}

/* The link under an element of the box, if it is drawn as one. */
function linkOf(view: EditorView, target: EventTarget | null): DrawnLink | null {
  const el = (target as Element | null)?.closest?.("[data-lp-open]");
  if (!el || !view.contentDOM.contains(el)) return null;
  return linkAt(view.state, view.posAtDOM(el));
}

const pointer = ViewPlugin.fromClass(
  class {
    showing: ReturnType<typeof setTimeout> | undefined;
    leaving: ReturnType<typeof setTimeout> | undefined;
    touch: { x: number; y: number } | null = null;

    constructor(readonly view: EditorView) {
      view.dom.addEventListener("keydown", this.key, true);
      view.dom.addEventListener("focusout", this.blur);
      view.dom.addEventListener("mouseover", this.over);
      view.dom.addEventListener("mouseout", this.out);
      document.addEventListener("scroll", this.scroll, true);
      document.addEventListener("pointerdown", this.elsewhere, true);
    }

    update(u: ViewUpdate) {
      if (!u.state.field(bubble)) this.stopLeaving();
    }

    destroy() {
      this.stopShowing();
      this.stopLeaving();
      this.view.dom.removeEventListener("keydown", this.key, true);
      this.view.dom.removeEventListener("focusout", this.blur);
      this.view.dom.removeEventListener("mouseover", this.over);
      this.view.dom.removeEventListener("mouseout", this.out);
      document.removeEventListener("scroll", this.scroll, true);
      document.removeEventListener("pointerdown", this.elsewhere, true);
    }

    stopShowing() {
      clearTimeout(this.showing);
      this.showing = undefined;
    }
    stopLeaving() {
      clearTimeout(this.leaving);
      this.leaving = undefined;
    }
    inBubble(target: EventTarget | null) {
      return !!(target as Element | null)?.closest?.(".cm-lp-bubble");
    }

    /* A mouse resting on a link brings the bubble; one that wanders off both
       the link and the bubble takes it away. A held button is a selection
       being dragged, which wants no bubble. */
    move(e: MouseEvent) {
      if (e.buttons !== 0) return;
      const link = linkOf(this.view, e.target);
      const shown = this.view.state.field(bubble);
      if (link && same(link, shown)) {
        this.stopShowing();
        this.stopLeaving();
        return;
      }
      if (!link) {
        this.stopShowing();
        if (shown && !this.leaving) this.leaveSoon();
        return;
      }
      this.stopShowing();
      this.showing = setTimeout(() => {
        this.showing = undefined;
        this.stopLeaving();
        this.view.dispatch({ effects: setBubble.of(link) });
      }, HOVER_MS);
    }

    leaveSoon() {
      this.stopLeaving();
      this.leaving = setTimeout(() => {
        this.leaving = undefined;
        hide(this.view);
      }, LEAVE_MS);
    }

    over = (e: MouseEvent) => {
      if (this.inBubble(e.target)) {
        this.stopLeaving();
        this.stopShowing();
      }
    };

    // Inside the words, the move decides whether the pointer is still on the link.
    out = (e: MouseEvent) => {
      const into = e.relatedTarget as Node | null;
      if (this.inBubble(into) || (into && this.view.contentDOM.contains(into))) return;
      this.stopShowing();
      if (this.view.state.field(bubble)) this.leaveSoon();
    };

    /* Escape takes the bubble away and nothing else: not the draft, not the
       panel. Any other key typed in the box takes it away too, while Tab and
       a key on the bubble's own buttons are how a keyboard uses it. */
    key = (e: KeyboardEvent) => {
      if (!this.view.state.field(bubble)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        const fromBubble = this.inBubble(e.target);
        hide(this.view);
        if (fromBubble) this.view.focus();
        return;
      }
      if (this.inBubble(e.target)) return;
      if (["Tab", "Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      hide(this.view);
    };

    // Tabbing into the bubble keeps it; leaving both takes it away.
    blur = (e: FocusEvent) => {
      const into = e.relatedTarget as Node | null;
      if (into && this.view.dom.contains(into)) return;
      hide(this.view);
    };

    scroll = () => {
      this.stopShowing();
      hide(this.view);
    };

    elsewhere = (e: PointerEvent) => {
      if (this.inBubble(e.target)) return;
      this.stopShowing();
      // A tap on a link brings it back from the touch's own end.
      hide(this.view);
    };

    touchStart(e: TouchEvent) {
      const t = e.touches.length === 1 ? e.touches[0] : null;
      this.touch = t ? { x: t.clientX, y: t.clientY } : null;
    }

    /* A tap shows the bubble and opens nothing: a finger cannot rest on a
       link first. Holding back the touch's default holds back the click it
       would make, so the plain press never sees it. */
    touchEnd(e: TouchEvent) {
      const start = this.touch;
      this.touch = null;
      const t = e.changedTouches[0];
      if (!start || !t || Math.hypot(t.clientX - start.x, t.clientY - start.y) > TAP_PX)
        return false;
      const link = linkOf(this.view, e.target);
      if (!link) return false;
      if (e.cancelable) e.preventDefault();
      this.stopShowing();
      this.view.dispatch({ effects: setBubble.of(link) });
      return true;
    }
  },
  {
    eventObservers: {
      mousemove(e) {
        this.move(e);
      },
      mousedown() {
        this.stopShowing();
        hide(this.view);
      },
      touchstart(e) {
        this.touchStart(e);
      },
    },
    eventHandlers: {
      touchend(e) {
        return this.touchEnd(e);
      },
    },
  },
);

/** The Open and Edit bubble of a drawn link, for a box that draws links. */
export function linkBubble(): Extension {
  return [bubble, pointer];
}
