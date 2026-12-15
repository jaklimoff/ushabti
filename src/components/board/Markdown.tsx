"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";
import { taskByAddress } from "@/lib/board";
import { cardAccent } from "@/lib/card-view";
import {
  keyFactsOf,
  keyFactsSource,
  paintKeySquares,
  readKeyFacts,
  type KeyFactsSource,
} from "@/lib/key-chips";
import { isOver } from "@/lib/links";
import { taskKeysIn } from "@/lib/task-keys";
import {
  copyMentionsAsWritten,
  mentionChips,
  paintFace,
  type MentionPeople,
} from "@/lib/mention-chips";
import { markFound } from "@/lib/mark-found";
import { personOf } from "@/lib/people";
import type { FileFacts } from "@/lib/uploads";
import { watchVideo } from "@/lib/video-fallback";
import { useStable } from "@/components/ui/useStable";
import { useBoard } from "./store";
import styles from "./panel.module.css";

/** A task a key can open: which one, and the key its link carries. */
type Openable = { id: string; key: string };

/** What the markdown needs to draw a task key as a link, and to open it. */
export type TaskKeyLinks = {
  projectId: string;
  projectKey: string;
  /** Every key a link may name, the board's and the archive's, joined by a space. */
  keys: string;
  /** What a key's chip draws of each task. It holds still, so a rename draws no owner again. */
  facts: KeyFactsSource;
  /** Opens the task a key names, and says whether there was one. */
  open: (key: string | null) => boolean;
};

/**
 * The links of every Markdown under one owner, from the board. The keys are
 * joined once per board read, and the answer is the same object while they
 * are the same keys, so a read that only moved a value draws no comment
 * again. What a chip draws comes through `facts`, which a Markdown asks for
 * the keys it names only, so a rename draws again the words that name the
 * task and nothing else. `open` looks the key up when it is pressed, in the
 * tasks of the latest read.
 */
export function useKeyLinks(open: (task: Openable) => void): TaskKeyLinks {
  const { data, cardItems } = useBoard();
  const { tasks, archived, members, former } = data;
  const projectId = data.project.id;
  const projectKey = data.project.key;
  const doneWhen = data.project.doneWhen;
  const keys = useMemo(
    () => [...tasks.map((t) => t.key), ...archived.map((t) => t.key)].join(" "),
    [tasks, archived],
  );
  /* The card's colour by the card's own rule, as the search palette leads
     with it, and over by the rule the count of parts reads. */
  const now = useMemo(
    () =>
      keyFactsOf(tasks, archived, (t) => ({
        over: isOver(t, doneWhen),
        accent: cardAccent(cardItems, t, members, former),
      })),
    [tasks, archived, doneWhen, cardItems, members, former],
  );
  const [facts] = useState(() => keyFactsSource(now));
  useLayoutEffect(() => facts.set(now), [facts, now]);
  const openKey = useStable((key: string | null) => {
    const task = taskByAddress([...tasks, ...archived], key);
    if (task) open(task);
    return task !== null;
  });
  return useMemo(
    () => ({ projectId, projectKey, keys, facts, open: openKey }),
    [projectId, projectKey, keys, facts, openKey],
  );
}

type Render = typeof import("./markdown-html").markdownHtml;

/*
 * marked and DOMPurify come in after the first Markdown mounts, as one chunk
 * loaded once for every Markdown on the page, so no page carries them in its
 * first load. The server's answer is null, so hydration matches the plain
 * text it drew.
 */
let render: Render | null = null;
let loading: Promise<void> | null = null;
const waiting = new Set<() => void>();

function subscribe(tell: () => void) {
  waiting.add(tell);
  loading ??= import("./markdown-html").then(
    (m) => {
      render = m.markdownHtml;
      for (const t of waiting) t();
    },
    () => {
      // A chunk that failed to load leaves the plain text, and the next mount asks again.
      loading = null;
    },
  );
  return () => {
    waiting.delete(tell);
  };
}
const renderNow = () => render;
const noSubscribe = () => () => {};
const renderOnServer = () => null;

/**
 * DOMPurify needs a real DOM, and Next renders client components on the server
 * too. Until the component is mounted in a browser, and the render has loaded,
 * we show the plain text, which React escapes. The markdown is never turned
 * into HTML without going through the sanitiser first: `markdownHtml` is the
 * only way in.
 */
export function Markdown({
  text,
  testId = "markdown",
  links = null,
  files = null,
  people = null,
  marks = null,
  markClass,
}: {
  text: string;
  /** Words to mark where they stand in the drawn text, as a search marks them. */
  marks?: readonly string[] | null;
  markClass?: string;
  /** Who a `@Name` can be, so a member it names reads as a chip. */
  people?: MentionPeople | null;
  testId?: string;
  links?: TaskKeyLinks | null;
  /** The task's own files, which say how a file the text names is drawn. */
  files?: FileFacts[] | null;
}) {
  const draw = useSyncExternalStore(subscribe, renderNow, renderOnServer);
  const projectId = links?.projectId;
  const projectKey = links?.projectKey;
  /* The owner joins the keys once for every Markdown it draws, and the
     text is parsed again only when they change. */
  const keys = links?.keys ?? null;
  /* Only the keys this text names, as a string, so a change to another
     task's title or colour draws nothing here. */
  const source = links?.facts ?? null;
  const named = useSyncExternalStore(
    source?.subscribe ?? noSubscribe,
    () =>
      source && projectKey
        ? source.writtenFor(new Set(taskKeysIn(text, projectKey).map((m) => m.key)))
        : "",
    () => "",
  );
  const chips = useMemo(() => readKeyFacts(named), [named]);

  /* The same for the files: a read brings a new list, and what a file looks
     like changes only when one comes, goes or is removed. */
  const shown = useMemo(
    () =>
      files
        ? JSON.stringify(
            files.map(({ id, name, mime, size, removed }) => [
              id,
              name,
              mime,
              size,
              removed ?? null,
            ]),
          )
        : null,
    [files],
  );

  const html = useMemo(() => {
    if (!draw) return null;
    const known =
      projectId && projectKey && keys !== null
        ? { projectId, projectKey, keys: keys ? keys.split(" ") : [], facts: chips }
        : null;
    const list = shown
      ? (JSON.parse(shown) as [string, string, string, number, string | null][]).map(
          ([id, name, mime, size, removed]) => ({ id, name, mime, size, removed }),
        )
      : null;
    return draw(text, known, list, people ? (words) => mentionChips(words, people) : null);
  }, [draw, text, projectId, projectKey, keys, chips, shown, people]);

  /* The sanitiser lets no style through, so a chip's colours are put on the
     drawn element here, from the people and never from the markdown. */
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!html || !people) return;
    for (const el of box.current?.querySelectorAll<HTMLElement>("[data-mention]") ?? []) {
      const id = el.getAttribute("data-mention");
      const who = personOf(id, people.members, people.former);
      if (!who) continue;
      el.style.setProperty("--mention-c", who.color);
      const face = el.querySelector<HTMLElement>("[data-mention-face]");
      if (face) paintFace(face, who);
    }
  }, [html, people]);
  useEffect(copyMentionsAsWritten, []);
  useLayoutEffect(() => {
    if (html && box.current) paintKeySquares(box.current, chips);
  }, [html, chips]);

  /* A mark wraps text after the sanitiser, so it adds no tag of the
     markdown's own and needs no second pass through it. */
  const marked = marks?.join(" ") ?? "";
  useLayoutEffect(() => {
    if (!html || !box.current) return;
    markFound(box.current, marked ? marked.split(" ") : [], markClass);
  }, [html, marked, markClass]);

  // A player the browser cannot play hands over the file instead.
  useLayoutEffect(() => {
    if (!html) return;
    for (const video of box.current?.querySelectorAll("video") ?? []) watchVideo(video);
  }, [html]);

  /* A plain click on a task key opens the task in the panel, as search does,
     with no page load. A click with a key held, or a middle click, is the
     browser's: the href is the task's own address. */
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as Element).closest?.("a[data-task-key]");
    if (!a || !links) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (links.open(a.getAttribute("data-task-key"))) e.preventDefault();
  };

  if (html === null) {
    return (
      <div className={styles.markdown} data-testid={testId} style={{ whiteSpace: "pre-wrap" }}>
        {text}
      </div>
    );
  }

  return (
    <div
      className={styles.markdown}
      data-testid={testId}
      data-rendered="true"
      ref={box}
      onClick={onClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
