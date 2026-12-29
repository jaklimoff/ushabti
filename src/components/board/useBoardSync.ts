"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useRouter } from "next/navigation";
import type { Notify } from "@/components/ui/Toasts";
import { api, ApiError } from "@/lib/client";
import { sweepDrafts } from "@/lib/draft";
import { errorText } from "@/lib/error-text";
import { loginFor } from "@/lib/next-path";
import { oneRead } from "@/lib/one-read";
import { backoff } from "@/lib/reopen";
import { shareEqual } from "@/lib/share";
import type { ArchivedTaskDTO, BoardAnswer, BoardData } from "@/lib/types";
import { trackWrites, writeLine } from "@/lib/writes";
import type { BoardWrites, Leaving, Send } from "./store-types";

/**
 * How this tab writes to the board and reads it again: the one rule on a read
 * that crosses a write, the line of one task's writes, and the read itself.
 */
export function useBoardSync({
  initial,
  projectId,
  reads,
  shipped,
  setData,
  notify,
}: {
  initial: BoardData;
  projectId: string;
  reads: "board" | "settings";
  shipped: boolean;
  setData: Dispatch<SetStateAction<BoardData>>;
  notify: Notify;
}) {
  const router = useRouter();

  /*
   * Every write this tab makes, watched from the moment it goes out until it
   * is answered. A read that crosses one answers with the board as it may have
   * been before it, and putting that on screen quietly undoes the click that
   * just happened. The stream asks for a board the moment it connects, so the
   * window is widest right after a page loads — which is exactly when somebody
   * clicks. `trackWrites` holds the rule; a read it drops is asked again once
   * no write is out.
   *
   * So every write of the store goes through `tracked`, never through `api`.
   * A write that forgets is a write a read can undo.
   */
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const [writes] = useState(() => trackWrites(() => void refreshRef.current()));
  /* One read out at a time; an ask made meanwhile waits for it, then reads
     once with the newest `refresh`. `oneRead` holds the rule. */
  const [single] = useState(() => oneRead(() => refreshRef.current()));
  const wrote = useCallback(() => writes.begin(), [writes]);
  const tracked = useMemo<Send>(() => {
    const out = <T>(request: Promise<T>): Promise<T> => request.finally(writes.sending());
    return {
      post: <T>(url: string, payload?: unknown, options?: Leaving) =>
        out(api.post<T>(url, payload, options)),
      put: <T>(url: string, payload?: unknown, options?: Leaving) =>
        out(api.put<T>(url, payload, options)),
      patch: <T>(url: string, payload?: unknown) => out(api.patch<T>(url, payload)),
      del: <T>(url: string) => out(api.del<T>(url)),
    };
  }, [writes]);

  /*
   * The values and moves of one task go out one at a time, in the order they
   * were made, and the lens has a line of its own. `writeLine` holds the rule.
   * A tab that closes sends what still waits there with `keepalive`, since
   * the screen already shows it.
   */
  const [line] = useState(() => writeLine(writes.begin));
  useEffect(() => {
    const leave = () => line.leave();
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [line]);
  /*
   * A read that failed is owed, as one dropped for a write is: a refused
   * change rolled back by a read that failed stayed on screen until the next
   * ring. It is asked again after a wait that grows, and only the newest read
   * is owed, so an older one that fails asks for nothing. The new read goes
   * through `refresh`, so it is held to the same rule as any other.
   */
  const retry = useRef<{ timer: ReturnType<typeof setTimeout> | null; attempt: number }>({
    timer: null,
    attempt: 0,
  });
  /* A read answered after the board went away speaks to nobody: it retries
     nothing and sends nobody anywhere from the page they moved on to. */
  const mounted = useRef(true);
  useEffect(() => {
    const owed = retry.current;
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (owed.timer) clearTimeout(owed.timer);
      owed.timer = null;
    };
  }, []);

  /*
   * The archived list as the server last sent it, with its stamp, kept apart
   * from the list the board draws. The store changes its own list before a
   * write is answered, so a read that leaves the list out is read as this
   * one, and a refused archive, delete or rename is put back as it always was.
   */
  const served = useRef<{ stamp: string | null; list: ArchivedTaskDTO[] }>({
    stamp: initial.archivedStamp ?? null,
    list: initial.archived,
  });

  /* Set once the board has sent the person to sign in. */
  const signingIn = useRef(false);

  const readNow = useCallback(async () => {
    if (signingIn.current || !mounted.current) return;
    const reading = writes.reading();
    if (retry.current.timer) clearTimeout(retry.current.timer);
    retry.current.timer = null;
    /* The list the stamp names, as it was when the read went out: an answer
       without the list is about that stamp and no other. */
    const held = served.current;
    const search = new URLSearchParams();
    if (shipped) search.set("shipped", "1");
    if (reads === "board" && held.stamp) search.set("archivedStamp", held.stamp);
    const query = search.size ? `?${search}` : "";
    try {
      const answer = await api.get<BoardAnswer>(`/api/projects/${projectId}/${reads}${query}`);
      if (!mounted.current || !writes.keep(reading)) return;
      retry.current.attempt = 0;
      const fresh: BoardData = { ...answer, archived: answer.archived ?? held.list };
      served.current = { stamp: answer.archivedStamp ?? null, list: fresh.archived };
      setData((current) => shareEqual(current, fresh));
      /* The board's answer names every task this project still has, so it is
         the one place that can say which unsent notes have nothing left to
         sit on. Settings' answer names a few. */
      if (reads === "board") {
        sweepDrafts(projectId, [
          ...fresh.tasks.map((t) => t.id),
          ...fresh.archived.map((t) => t.id),
        ]);
      }
    } catch (err) {
      if (!mounted.current) return;
      // The project is gone, or this person was removed from it.
      if (err instanceof ApiError && err.status === 404) return router.push("/projects");
      /* The session ran out. Asking again cannot help, and the board would sit
         stale with every write failing, so it goes to sign in, once, and the
         sign-in brings the person back here. */
      if (err instanceof ApiError && err.status === 401) {
        if (signingIn.current) return;
        signingIn.current = true;
        if (retry.current.timer) clearTimeout(retry.current.timer);
        retry.current.timer = null;
        const here = `${window.location.pathname}${window.location.search}`;
        return router.replace(loginFor(here));
      }
      if (!writes.newest(reading) || retry.current.timer) return;
      retry.current.timer = setTimeout(
        () => void refreshRef.current(),
        backoff(retry.current.attempt),
      );
      retry.current.attempt += 1;
    }
  }, [projectId, reads, setData, shipped, router, writes]);
  const refresh = useCallback(() => single.ask(readNow), [single, readNow]);

  /*
   * The stream must outlive every re-render, so the effect in
   * `useBoardStream` holds the project id and nothing that changes under it.
   * It used to depend on `refresh`, which depends on the router, which gets a
   * new identity whenever the route's shape changes: the EventSource then
   * closed and reopened, and any broadcast that arrived in the gap was gone
   * for good, because SSE does not replay.
   */
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  /*
   * The refresh corrects the board, which is all most writes draw early. A
   * write that is drawn somewhere else as well — the panel of an archived task
   * has no card — needs to hear that it was refused, so the answer says so.
   */
  const guarded = useCallback(
    async (work: () => Promise<void>): Promise<boolean> => {
      try {
        await work();
        return true;
      } catch (err) {
        notify(errorText(err, "The change did not save."));
        await refresh();
        return false;
      }
    },
    [notify, refresh],
  );

  const out: BoardWrites = { projectId, setData, tracked, line, guarded, refresh, notify };
  return { writes: out, wrote, refreshRef };
}
