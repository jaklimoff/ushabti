"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { Annotation, Compartment, EditorState, Prec, Transaction } from "@codemirror/state";
import { EditorView, keymap, placeholder as hint } from "@codemirror/view";
import {
  drawnWrite,
  liveLine,
  livePreview,
  previewContext,
  type PreviewContext,
} from "@/lib/live-markdown";
import { linkBubble } from "@/lib/link-bubble";
import type { TextBox } from "./Mentions";
import { tabRowMargins } from "./panel/tab-row";

/**
 * The CodeMirror box, behind the same few things a textarea gives
 * `MarkdownBox`: the words, the caret, focus. So the `@` list and the upload
 * work it without knowing which box they hold.
 */
export type LiveEditorProps = {
  value: string;
  onChange: (text: string) => void;
  /** The caret moved or the words changed: the `@` list reads the box again. */
  onSelect: () => void;
  /** True when the key was used, so CodeMirror leaves it alone. */
  onKeyDown: (event: KeyboardEvent) => boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  onFiles: (files: File[]) => void;
  boxRef: RefObject<TextBox | null>;
  /** What a screen reader calls the box, and what a test finds it by. */
  label: string;
  testId: string;
  placeholder?: string;
  /** A function is asked as the editor lands, which may be after the focus moved on. */
  autoFocus?: boolean | (() => boolean);
  /** Where the box was pressed before the editor was here, if it was. */
  pressed?: RefObject<{ x: number; y: number } | null>;
  className?: string;
  /** The task's files and the board's keys, so the box draws them as the page does. */
  preview?: PreviewContext;
  /** One line of plain words with its chips, as the title is: no Markdown, no files. */
  line?: boolean;
};

/** Marks words put in by a prop, as against words typed in the box. */
const fromOutside = Annotation.define<boolean>();

const told = (preview?: PreviewContext) => (preview ? previewContext.of(preview) : []);

export default function LiveEditor(props: LiveEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const context = useRef(new Compartment());
  /* CodeMirror keeps its handlers for its whole life, so they ask for the
     props of the latest render. */
  const latest = useRef(props);
  latest.current = props;
  /* A write the drawn words made while nobody was in the box, owed the
     blur that a write in the box gets when somebody leaves it. */
  const owesLeave = useRef(false);

  /* A layout effect, so its cleanup runs before React takes the node off the
     page. A focused node that goes sends a blur on its way out, and the blur
     saves: Escape closes the box to throw a draft away, and a plain effect
     would save that draft first. */
  useLayoutEffect(() => {
    const p = latest.current;
    let gone = false;
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: p.value,
        extensions: [
          history(),
          Prec.highest(
            EditorView.domEventHandlers({
              keydown: (e) => latest.current.onKeyDown(e) || e.defaultPrevented,
              drop: (e) => take(e.dataTransfer?.files, e),
              paste: (e) => take(e.clipboardData?.files, e),
              focus: () => latest.current.onFocus?.(),
              /* A box taken off the screen sends no blur, as a textarea does
                 not: Escape unmounts the box and must save nothing. */
              blur: () => {
                if (!gone) latest.current.onBlur?.();
              },
            }),
          ),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          /* The caret stays clear of the panel's tab row, which sticks to
             either edge: CodeMirror reads no `scroll-padding`. */
          EditorView.scrollMargins.of((v) => tabRowMargins(v.dom)),
          EditorView.contentAttributes.of({
            "aria-label": p.label,
            "data-testid": p.testId,
          }),
          p.placeholder ? hint(p.placeholder) : [],
          p.line ? liveLine() : [livePreview(), linkBubble()],
          context.current.of(told(p.preview)),
          EditorView.updateListener.of((u) => {
            /* Words that came from outside were not typed here. A textarea
               fires nothing for a value React sets, so neither does this. */
            const typed = !u.transactions.some((t) => t.annotation(fromOutside));
            if (u.docChanged && typed) latest.current.onChange(u.state.doc.toString());
            if (
              u.docChanged &&
              !u.view.hasFocus &&
              u.transactions.some((t) => t.annotation(drawnWrite))
            )
              owesLeave.current = true;
            if (u.docChanged || u.selectionSet) latest.current.onSelect();
          }),
        ],
      }),
    });
    function take(list: FileList | undefined, e: Event) {
      const files = list && !latest.current.line ? [...list] : [];
      if (files.length === 0) return false;
      e.preventDefault();
      latest.current.onFiles(files);
      return true;
    }
    view.current = v;
    const box: TextBox = {
      get value() {
        return v.state.doc.toString();
      },
      get selectionStart() {
        return v.state.selection.main.head;
      },
      get offsetParent() {
        return v.dom.offsetParent;
      },
      focus: () => v.focus(),
      setSelectionRange: (from, to) => v.dispatch({ selection: { anchor: from, head: to } }),
      owns: (el) => !!el && v.dom.contains(el),
    };
    latest.current.boxRef.current = box;
    const at = p.pressed?.current;
    if (at) {
      v.focus();
      v.dispatch({ selection: { anchor: v.posAtCoords(at) ?? v.state.doc.length } });
    } else if (typeof p.autoFocus === "function" ? p.autoFocus() : p.autoFocus) {
      v.focus();
      v.dispatch({ selection: { anchor: v.state.doc.length } });
    }
    return () => {
      gone = true;
      v.destroy();
      view.current = null;
    };
  }, []);

  /* A file that lands, or a task that is made, changes how the words read. */
  useLayoutEffect(() => {
    view.current?.dispatch({ effects: context.current.reconfigure(told(props.preview)) });
  }, [props.preview]);

  /* Words from outside — a picked name, an upload line, another person's
     save — are put in before the caller moves the caret, so this runs in the
     layout pass. Only the part that differs is replaced, so a caret before it
     stays where it was. */
  useLayoutEffect(() => {
    const v = view.current;
    if (!v) return;
    const now = v.state.doc.toString();
    if (now === props.value) return;
    let start = 0;
    while (start < now.length && now[start] === props.value[start]) start++;
    let end = 0;
    while (
      end < now.length - start &&
      end < props.value.length - start &&
      now[now.length - 1 - end] === props.value[props.value.length - 1 - end]
    )
      end++;
    v.dispatch({
      // Not a key pressed here, so not typing and nothing Mod + Z takes back.
      annotations: [fromOutside.of(true), Transaction.addToHistory.of(false)],
      changes: {
        from: start,
        to: now.length - end,
        insert: props.value.slice(start, props.value.length - end),
      },
    });
  }, [props.value]);

  /* The blur waits for the render that holds the new words, because the
     caller saves what its own render holds. */
  useLayoutEffect(() => {
    const v = view.current;
    if (!owesLeave.current || !v || v.state.doc.toString() !== props.value) return;
    owesLeave.current = false;
    if (!v.hasFocus) latest.current.onBlur?.();
  });

  return <div ref={host} className={props.className} />;
}
