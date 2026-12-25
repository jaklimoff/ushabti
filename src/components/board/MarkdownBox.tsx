"use client";

import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { markdownLine } from "@/lib/attachments";
import { inBrowser, onServer, tellNobody } from "@/lib/mounted";
import { uploadFile } from "@/lib/upload-client";
import { insertLines, replaceFirst, uploadingLine } from "@/lib/uploads";
import type { PreviewContext } from "@/lib/live-markdown";
import { MentionList, useMentions, type TextBox } from "./Mentions";
import styles from "./panel.module.css";
import { errorText } from "@/lib/error-text";

type Send = <T>(write: () => Promise<T>) => Promise<T>;

/* The native key event, handed to handlers typed for React's. They read only
   the key, the modifiers, the target and the two stops, which both have. */
type KeyboardEventLike = KeyboardEvent<HTMLTextAreaElement>;

type BoxProps = {
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
  "data-testid"?: string;
  autoFocus?: boolean | (() => boolean);
  onKeyDown?: (event: KeyboardEventLike) => void;
  onFocus?: () => void;
  onBlur?: () => void;
};

/* CodeMirror comes in its own chunk, so the board itself does not carry it.
   The panel asks for it as it opens, so a click on the description does not
   wait for the download. */
type LiveEditorModule = typeof import("./LiveEditor");
let loaded: LiveEditorModule["default"] | null = null;
export const loadLiveEditor = () =>
  import("./LiveEditor").then((mod) => {
    loaded = mod.default;
    return mod;
  });
/* `lazy` suspends once even when the chunk is already here, and React holds
   the reveal for up to 300 ms after a fallback. So a box opened after the
   load draws the editor itself, and only a box opened before it waits. */
const LazyLiveEditor = lazy(loadLiveEditor);

/**
 * The one box a person writes markdown in: the description, the edit of a
 * comment and the composer. It holds the `@` list, and it takes a dropped or
 * pasted file: the upload starts at once, a line at the cursor says how far
 * it got, and the line becomes the file's markdown when it is ready.
 *
 * It decides nothing about saving, as `PropertyControl` does not. Each place
 * keeps its own save and asks `onUploading` whether a file is still on its
 * way. The box is a CodeMirror editor that shows every line rendered but
 * the cursor's, so every box reads alike.
 */
export function MarkdownBox({
  taskId,
  value,
  onChange,
  send,
  onUploading,
  onUploaded,
  boxRef,
  line = false,
  preview,
  waiting,
  className,
  placeholder,
  "aria-label": label = "Description",
  "data-testid": testId = "live-editor",
  autoFocus,
  onKeyDown,
  onFocus,
  onBlur,
}: BoxProps & {
  taskId: string;
  value: string;
  /** How this box keeps its words. Typing, a picked name and an upload all write through it. */
  onChange: (text: string) => void;
  /** Every write is watched, so a read of the task that crosses one is asked again. */
  send: Send;
  /**
   * How many files are still on their way. When one lands it carries the
   * words as they are now; a stop that dropped them all carries none.
   */
  onUploading?: (count: number, words?: string) => void;
  /** A file is ready, so the task's file list has one more. */
  onUploaded?: () => void;
  boxRef?: RefObject<TextBox | null>;
  /** A box of one line of plain words, as the title is. */
  line?: boolean;
  /** What the box draws files and keys by, as the page does. */
  preview?: PreviewContext;
  /** What the box draws in its place until the editor is here. */
  waiting?: ReactNode;
}) {
  const own = useRef<TextBox>(null);
  const ref = boxRef ?? own;
  const [refused, setRefused] = useState<{ taskId: string; said: string } | null>(null);
  /* Picked once for the life of the box: the chunk that lands while a lazy
     editor waits must not swap it for another, which would draw a new one. */
  const [LiveEditor] = useState(() => loaded ?? LazyLiveEditor);
  /* The server cannot draw the editor, and a lazy one it drew would come
     back empty, so the first paint is the waiting box on both sides. */
  const mounted = useSyncExternalStore(tellNobody, inBrowser, onServer);
  /* A press on the waiting box is a press on the box: the editor takes the
     focus when it lands, with the caret where the press was. A ref, not
     state: a render inside the press could swap the box out from under it,
     and the drawer reads a press on a removed node as a press outside. The
     suspended editor is drawn again with the props it had, so it reads the
     ref as it mounts. */
  const pressed = useRef<{ x: number; y: number } | null>(null);

  /* An upload answers long after it started, so it asks for the words as
     they are then. A write sets them at once, before React renders them, so
     two answers in one tick do not undo each other. */
  const text = useRef(value);
  text.current = value;
  const latest = useRef({ onChange, onUploading, onUploaded, send });
  latest.current = { onChange, onUploading, onUploaded, send };
  function write(next: string) {
    text.current = next;
    latest.current.onChange(next);
  }

  const picker = useMentions(ref, write);

  /* The files go one after another, so the lines fill in the order they
     were written. Another task, or a box that closed, stops them all: an
     answer about one task must never land in the words of the next. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  const stop = useRef<AbortController | null>(null);
  const inFlight = useRef(0);
  function count(by: number) {
    inFlight.current += by;
    latest.current.onUploading?.(inFlight.current, text.current);
  }
  useEffect(() => {
    const controller = new AbortController();
    stop.current = controller;
    queue.current = Promise.resolve();
    return () => {
      controller.abort();
      if (inFlight.current === 0) return;
      inFlight.current = 0;
      latest.current.onUploading?.(0);
    };
  }, [taskId]);

  async function run(file: File, first: string, signal: AbortSignal) {
    let line = first;
    try {
      const ready = await uploadFile(
        taskId,
        file,
        (percent) => {
          const said = uploadingLine(file.name, percent);
          if (signal.aborted || said === line) return;
          const next = replaceFirst(text.current, line, said);
          line = said;
          if (next !== null) write(next);
        },
        signal,
        latest.current.send,
      );
      if (signal.aborted) return;
      const next = replaceFirst(text.current, line, markdownLine(ready.id, ready.name));
      if (next !== null) write(next);
      latest.current.onUploaded?.();
    } catch (err) {
      if (signal.aborted) return;
      const next =
        replaceFirst(text.current, `${line}\n`, "") ?? replaceFirst(text.current, line, "");
      if (next !== null) write(next);
      setRefused({ taskId, said: errorText(err, "The file did not upload.") });
    } finally {
      if (!signal.aborted) count(-1);
    }
  }

  function take(files: File[]) {
    const signal = stop.current?.signal;
    if (!signal || files.length === 0) return;
    setRefused(null);
    const el = ref.current;
    const lines = files.map((f) => uploadingLine(f.name, 0));
    const next = insertLines(text.current, el?.selectionStart ?? text.current.length, lines);
    /* The render that takes the words moves the caret to the end, so it is
       put back after that render, as a picked name does. */
    /* Counted first, so the render that draws the lines already knows they
       stand for files on their way. */
    count(files.length);
    flushSync(() => write(next.text));
    el?.focus();
    el?.setSelectionRange(next.caret, next.caret);
    files.forEach((file, i) => {
      queue.current = queue.current.then(() => run(file, lines[i], signal));
    });
  }

  /* Named after its box: the description and the comment box wait at once. */
  const wait = (
    <div
      className={className}
      data-testid={`${testId}-wait`}
      onPointerDown={(e) => {
        if (!(e.target as Element).closest?.("a, img"))
          pressed.current = { x: e.clientX, y: e.clientY };
      }}
    >
      {waiting}
    </div>
  );
  return (
    <>
      {!mounted ? (
        wait
      ) : (
        <Suspense fallback={wait}>
          <LiveEditor
            boxRef={ref}
            value={value}
            label={label}
            testId={testId}
            className={className}
            placeholder={placeholder}
            autoFocus={autoFocus}
            pressed={pressed}
            preview={preview}
            line={line}
            onChange={(text) => write(text)}
            onSelect={() => picker.sync()}
            onKeyDown={(e) => {
              const key = e as unknown as KeyboardEventLike;
              if (picker.onKeyDown(key)) return true;
              onKeyDown?.(key);
              return e.defaultPrevented;
            }}
            onFocus={() => onFocus?.()}
            onBlur={() => {
              picker.close();
              onBlur?.();
            }}
            onFiles={take}
          />
        </Suspense>
      )}
      <MentionList picker={picker} />
      {refused?.taskId === taskId && (
        <span className={styles.boxRefused} role="status" data-testid="upload-refused">
          {refused.said}
        </span>
      )}
    </>
  );
}
