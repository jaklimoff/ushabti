"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "@/lib/client";
import { NO_INBOX, type InboxCount } from "@/lib/inbox";
import { keepOpen, tabSeen, type Seen } from "@/lib/reopen";
import { homeReader, SILENCE_CHECK_MS, type HomeReader } from "@/lib/home-live";
import { agentsNamed } from "@/lib/agents-at-work";
import type { ProjectNow } from "@/lib/queries";
import {
  foldCookie,
  isWorking,
  projectOfPath,
  sidebarShown,
  type SidebarList,
} from "@/lib/sidebar";

/** The events a page's stream rings that the sidebar and Home answer. */
const RINGS = ["ready", "change", "elsewhere"] as const;
type Ring = (typeof RINGS)[number];
type Hear = (ring: Ring) => void;

/** How long a stream given back waits for the next page to lend one. */
const GIVE_BACK_MS = 1500;

/*
 * Home's stream hears the tab shown a task later than everything else. A
 * board that gave its stream back opens a new one in the same event, and
 * lends it at once, which stops Home's before it would open a second one.
 * Which listener the event calls first then no longer matters.
 */
const AFTER_THE_PAGE: Seen = {
  hidden: tabSeen.hidden,
  listen(changed) {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const off = tabSeen.listen(() => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        changed();
      }, 0);
      timers.add(timer);
    });
    return () => {
      off();
      for (const timer of timers) clearTimeout(timer);
    };
  },
};

/** Home's drag says so, because a person's own order broadcasts nothing. */
export const PROJECTS_MOVED = "ushabti:projects-moved";

type Sidebar = {
  projects: ProjectNow[];
  /** How many rows of the Inbox are new, and whether it holds any. */
  inbox: InboxCount;
  /** The Inbox moved its cursor: read the count again. */
  inboxSeen: () => void;
  lists: SidebarList[];
  /** The project of the page, or null off a project page. */
  current: string | null;
  shown: boolean;
  folded: boolean;
  toggle: () => void;
  /**
   * What the board knows of the open project, which the sidebar reads for it:
   * the count, and the open runs its dot and agents are worked out from.
   */
  own: (projectId: string, waiting: number, handedOver: number, runs: OwnRun[]) => void;
  /** The board of the project left: the sidebar reads its own answer again. */
  disown: (projectId: string) => void;
  /** A page that already holds a stream lends it, so a tab holds one. */
  lend: (source: EventSource) => () => void;
  hear: (listener: Hear) => () => void;
  /**
   * A page whose read draws the layout again says so while it is open. Its
   * refresh hands the sidebar fresh projects, so the sidebar's own read of a
   * ring would be the same answer twice. It hands its own ring, which the
   * sidebar's look rings instead, so an agent that falls silent somewhere
   * the page does not show still reaches the sidebar.
   */
  cover: (ring: () => void) => () => void;
  /** How often Home and the sidebar look on their own while an agent works. */
  look: number;
};

const SidebarContext = createContext<Sidebar | null>(null);

/* What never changes once the provider is up, apart from what changes with
   a count, a run or a clock: the board shell reads only this and `shown`,
   so the sidebar's own clock draws no column. */
type SidebarActions = Pick<Sidebar, "own" | "disown" | "lend" | "hear" | "cover" | "look">;
const ActionsContext = createContext<SidebarActions | null>(null);
/* Null is no provider, so no sidebar. */
const ShownContext = createContext<boolean | null>(null);

export function useSidebar(): Sidebar | null {
  return useContext(SidebarContext);
}

/** Whether the sidebar is drawn, or null with no provider. Changes only with it. */
export function useSidebarShown(): boolean | null {
  return useContext(ShownContext);
}

/** Two hands of the board's counts and runs read the same to the sidebar. */
export function sameOwned(
  a: { projectId: string; waiting: number; handedOver: number; runs: OwnRun[] },
  b: { projectId: string; waiting: number; handedOver: number; runs: OwnRun[] },
): boolean {
  if (a.projectId !== b.projectId || a.waiting !== b.waiting || a.handedOver !== b.handedOver)
    return false;
  if (a.runs.length !== b.runs.length) return false;
  return a.runs.every((run, i) => {
    const other = b.runs[i];
    return (
      run.status === other.status &&
      run.updatedAt === other.updatedAt &&
      run.beatAt === other.beatAt &&
      run.taskKey === other.taskKey &&
      run.agent.id === other.agent.id &&
      run.agent.name === other.agent.name
    );
  });
}

/**
 * What the sidebar draws, and the one stream a tab holds.
 *
 * It sits in the layout every signed-in page shares, and Next does not draw a
 * layout again on navigation, so the stream and the fold outlive the page. A
 * board lends its own stream: `elsewhere` rings for the other projects and
 * the board's own events for this one. Off a board the sidebar holds
 * `/api/home/stream`, and Home listens to that one rather than opening its
 * own.
 *
 * A ring is a doorbell, as everywhere: the sidebar reads
 * `/api/home/projects` again, gathered by `homeReader`. Of two reads only the
 * newer lands. Going silent rings nothing, so while an agent is at work it
 * also looks on its own.
 */
export function SidebarProvider({
  projects: given,
  inbox: givenInbox = NO_INBOX,
  lists: givenLists,
  folded: givenFolded,
  look = SILENCE_CHECK_MS,
  children,
}: {
  projects: ProjectNow[];
  inbox?: InboxCount;
  lists: SidebarList[];
  folded: boolean;
  /** The server's interval: the end to end server looks sooner. */
  look?: number;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const current = projectOfPath(path);
  const [projects, setProjects] = useState(given);
  const [inbox, setInbox] = useState(givenInbox);
  const [lists, setLists] = useState(givenLists);
  const [folded, setFolded] = useState(givenFolded);
  const [owned, setOwned] = useState<{
    projectId: string;
    waiting: number;
    handedOver: number;
    runs: OwnRun[];
    /* When the runs were last weighed: an agent falls silent as time passes. */
    now: number;
  } | null>(null);
  const [lent, setLent] = useState<EventSource | null>(null);
  /* A board lends its stream in its own effect, which runs before this
     one: the ref says so at once, so the first paint opens no second
     stream that the next render would close. */
  const lentNow = useRef<EventSource | null>(null);
  const listeners = useRef(new Set<Hear>());
  /* Whether the stream held now has said `ready`. A page that streams in
     after it did is told at once, or it would never read on connect. */
  const ready = useRef(false);
  /* Whether a page lent a stream and gave it back: between two boards the
     loading frame stands in for a moment, and that is no time to open
     Home's stream only to close it again. */
  const gaveBack = useRef(false);
  /* Stops Home's stream, while it is the one held. */
  const homeStop = useRef<(() => void) | null>(null);
  /* The projects and the lists each count their own reads: most rings read
     the projects alone, and must not drop a lists answer still on its way. */
  const asked = useRef(0);
  const askedLists = useRef(0);
  const reader = useRef<HomeReader | null>(null);
  /* How many open pages read the layout again on a ring themselves. */
  const covered = useRef(new Set<() => void>());

  /* A refresh of the layout hands down a fresh answer, which is newer than
     any read still out. */
  const [was, setWas] = useState({ given, givenLists, givenInbox });
  if (was.given !== given || was.givenLists !== givenLists || was.givenInbox !== givenInbox) {
    setWas({ given, givenLists, givenInbox });
    asked.current += 1;
    askedLists.current += 1;
    setProjects(given);
    setLists(givenLists);
    setInbox(givenInbox);
  }

  const read = useCallback((withLists: boolean) => {
    const ask = ++asked.current;
    void api
      .get<{ projects: ProjectNow[]; inbox?: InboxCount }>("/api/home/projects")
      .then(({ projects: rows, inbox: count }) => {
        if (ask !== asked.current || !Array.isArray(rows)) return;
        setProjects(rows);
        if (count && typeof count.count === "number") setInbox(count);
      })
      .catch(() => {
        /* The next ring reads again. */
      });
    if (withLists) {
      const askLists = ++askedLists.current;
      void api
        .get<{ lists?: SidebarList[] }>("/api/lists")
        .then(({ lists: rows }) => {
          if (askLists === askedLists.current && Array.isArray(rows)) setLists(rows);
        })
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    const live = homeReader({
      read: () => read(false),
      hidden: () => document.visibilityState === "hidden",
    });
    reader.current = live;
    const shown = () => live.shown();
    const moved = () => read(false);
    document.addEventListener("visibilitychange", shown);
    window.addEventListener(PROJECTS_MOVED, moved);
    return () => {
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener(PROJECTS_MOVED, moved);
      live.stop();
      reader.current = null;
    };
  }, [read]);

  /* A project or a list is made, joined or left by moving to another page,
     so each page asks once, lists and all. The first one was drawn with it. */
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    read(true);
  }, [path, read]);

  /* The one stream: the page's, or Home's when the page lent none. A page
     opens its own again when it closes for good, and lends the new one;
     Home's is opened again here. */
  useEffect(() => {
    const borrowed = lentNow.current ?? lent;
    /* Every ring reads the projects and the Inbox's count again, a board's
       own too; the open project's dot and count still come from the board. */
    const hold = (held: EventSource) => {
      ready.current = false;
      const heard = RINGS.map((ring) => {
        const on = () => {
          if (ring === "ready") ready.current = true;
          /* A board's own ring reads too: a line on the open project can
             concern this person, and the Inbox's count rides on this read.
             `homeReader` gathers a burst into one read. A page that draws
             the layout again reads for it. */
          if (covered.current.size === 0) reader.current?.ring();
          for (const listener of listeners.current) listener(ring);
        };
        held.addEventListener(ring, on);
        return [ring, on] as const;
      });
      return () => {
        for (const [ring, on] of heard) held.removeEventListener(ring, on);
      };
    };
    const home = () => {
      const stop = keepOpen(
        () => new EventSource("/api/home/stream"),
        (held) => {
          const unhear = hold(held);
          return () => {
            unhear();
            held.close();
          };
        },
        { seen: AFTER_THE_PAGE },
      );
      let stopped = false;
      const once = () => {
        if (stopped) return;
        stopped = true;
        if (homeStop.current === once) homeStop.current = null;
        stop();
      };
      homeStop.current = once;
      return once;
    };
    if (borrowed) {
      gaveBack.current = false;
      const unhear = hold(borrowed);
      return () => {
        unhear();
        gaveBack.current = true;
      };
    }
    let stop: (() => void) | null = null;
    let wait: ReturnType<typeof setTimeout> | null = null;
    if (gaveBack.current) wait = setTimeout(() => (stop = home()), GIVE_BACK_MS);
    else stop = home();
    return () => {
      if (wait) clearTimeout(wait);
      (stop as (() => void) | null)?.();
    };
  }, [lent]);

  const toggle = useCallback(() => {
    setFolded((was) => {
      document.cookie = foldCookie(!was);
      return !was;
    });
  }, []);

  const own = useCallback(
    (projectId: string, waiting: number, handedOver: number, runs: OwnRun[]) => {
      const next = { projectId, waiting, handedOver, runs };
      setOwned((was) => (was && sameOwned(was, next) ? was : { ...next, now: Date.now() }));
    },
    [],
  );

  const disown = useCallback((projectId: string) => {
    setOwned((was) => (was?.projectId === projectId ? null : was));
  }, []);

  const lend = useCallback((source: EventSource) => {
    lentNow.current = source;
    /* A page's stream is the tab's one: Home's goes now, not on the render. */
    homeStop.current?.();
    setLent(source);
    return () => {
      if (lentNow.current === source) lentNow.current = null;
      setLent((was) => (was === source ? null : was));
    };
  }, []);

  /* A read already out may have left before the cursor moved, so this one
     is newer and only it lands. */
  const inboxSeen = useCallback(() => read(false), [read]);

  const hear = useCallback((listener: Hear) => {
    listeners.current.add(listener);
    if (ready.current) queueMicrotask(() => listeners.current.has(listener) && listener("ready"));
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  const cover = useCallback((ring: () => void) => {
    covered.current.add(ring);
    return () => {
      covered.current.delete(ring);
    };
  }, []);

  /* The open project's count and agents are the board's own, so the sidebar
     and the board never disagree, and a ring of the board needs no read of
     every project to light the dot. */
  const drawn = useMemo(
    () =>
      owned
        ? projects.map((p) =>
            p.id === owned.projectId
              ? {
                  ...p,
                  waiting: owned.waiting,
                  handedOver: owned.handedOver,
                  agents: agentsNamed(owned.runs, owned.now),
                }
              : p,
          )
        : projects,
    [projects, owned],
  );

  const working = drawn.some(isWorking);

  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => {
      /* A covering page looks only for what it shows; the sidebar's look
         goes through the page's read, which draws the layout too. */
      if (covered.current.size === 0) reader.current?.ring();
      else for (const ring of covered.current) ring();
      setOwned((was) => (was ? { ...was, now: Date.now() } : was));
    }, look);
    return () => clearInterval(timer);
  }, [working, look]);

  const value = useMemo<Sidebar>(
    () => ({
      projects: drawn,
      inbox,
      inboxSeen,
      lists,
      current,
      shown: sidebarShown(drawn, lists, inbox.any),
      folded,
      toggle,
      own,
      disown,
      lend,
      hear,
      cover,
      look,
    }),
    [drawn, inbox, inboxSeen, lists, current, folded, toggle, own, disown, lend, hear, cover, look],
  );

  const actions = useMemo<SidebarActions>(
    () => ({ own, disown, lend, hear, cover, look }),
    [own, disown, lend, hear, cover, look],
  );

  return (
    <ActionsContext.Provider value={actions}>
      <ShownContext.Provider value={value.shown}>
        <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>
      </ShownContext.Provider>
    </ActionsContext.Provider>
  );
}

/**
 * Lends a page's stream to the sidebar while the page holds it. A page drawn
 * without the sidebar, as in a component test, lends nothing.
 */
export function useLendStream(): Sidebar["lend"] | null {
  return useContext(ActionsContext)?.lend ?? null;
}

/**
 * Hears the tab's one stream. Without a sidebar around it, as in a component
 * test or a page drawn alone, it holds Home's stream itself.
 */
export function useTabRings(listener: Hear) {
  const sidebar = useContext(ActionsContext);
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  const hear = sidebar?.hear;
  useEffect(() => {
    if (hear) return hear((ring) => latest.current(ring));
    return keepOpen(
      () => new EventSource("/api/home/stream"),
      (source) => {
        for (const ring of RINGS) source.addEventListener(ring, () => latest.current(ring));
        return () => source.close();
      },
    );
  }, [hear]);
}

/**
 * Reads a page again when the tab's stream rings, as Home does: `homeReader`
 * gathers a burst into one read, a hidden tab reads nothing and reads once
 * when it is shown, and while `working` it also looks every `look`, because
 * time passing rings nothing. `layout` says the read is `router.refresh()`,
 * which draws the sidebar's data too, so the sidebar leaves the ring to it.
 * Gives back a ring of its own, for a write that owes a read.
 */
export function useRingReader(
  read: () => void,
  { working = false, layout = false }: { working?: boolean; layout?: boolean } = {},
): () => void {
  const sidebar = useContext(ActionsContext);
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
  });
  const reader = useRef<HomeReader | null>(null);

  useEffect(() => {
    const live = homeReader({
      read: () => latest.current(),
      hidden: () => document.visibilityState === "hidden",
    });
    reader.current = live;
    const shown = () => live.shown();
    document.addEventListener("visibilitychange", shown);
    return () => {
      document.removeEventListener("visibilitychange", shown);
      live.stop();
      reader.current = null;
    };
  }, []);

  const ring = useCallback(() => reader.current?.ring(), []);
  useTabRings(ring);

  const cover = sidebar?.cover;
  useEffect(() => (layout && cover ? cover(ring) : undefined), [layout, cover, ring]);

  const every = sidebar?.look ?? SILENCE_CHECK_MS;
  useEffect(() => {
    if (!working) return;
    const look = setInterval(ring, every);
    return () => clearInterval(look);
  }, [working, every, ring]);

  return ring;
}

/** An open run as the sidebar names its agent: with the key of its task. */
export type OwnRun = Parameters<typeof agentsNamed>[0][number];

/** The board's own counts and runs of the open project, handed to the sidebar. */
export function useOwnProject(
  projectId: string,
  waiting: number,
  handedOver: number,
  runs: OwnRun[],
) {
  const sidebar = useContext(ActionsContext);
  const own = sidebar?.own;
  const disown = sidebar?.disown;
  /* Let go only when the board leaves its project, never between two reads,
     or every read would hand the sidebar a new value to draw. */
  useEffect(() => () => disown?.(projectId), [disown, projectId]);
  useEffect(
    () => own?.(projectId, waiting, handedOver, runs),
    [own, projectId, waiting, handedOver, runs],
  );
}
