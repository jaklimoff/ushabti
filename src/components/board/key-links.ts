"use client";

import { useLayoutEffect, useMemo, useState } from "react";
import { taskByAddress } from "@/lib/board";
import { cardAccent } from "@/lib/card-view";
import { keyFactsOf, keyFactsSource, type KeyFactsSource } from "@/lib/key-chips";
import { isOver } from "@/lib/links";
import { useStable } from "@/components/ui/useStable";
import { useBoard } from "./store";

/* Apart from Markdown, so a page that draws Markdown with no board, as the
   public changelog does, does not load the store. */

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
