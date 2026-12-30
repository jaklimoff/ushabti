"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
import { useLendStream } from "@/components/ui/SidebarProvider";
import { boardReader, REMOTE_CHANGE, type RemoteChange } from "@/lib/board-live";
import { CLIENT_ID } from "@/lib/client";
import { LISTEN_TOUCH_MS, type PresenceSaid } from "@/lib/presence";
import { keepOpen } from "@/lib/reopen";
import { makePresence } from "./store-presence";

/** The board's one stream: who else is here, and when to read again. */
export function useBoardStream(projectId: string, refreshRef: RefObject<() => Promise<void>>) {
  const [live, setLive] = useState(false);
  const presence = useMemo(() => makePresence(projectId), [projectId]);
  useEffect(() => {
    /* The sweep runs more often than the touch, so a tab that died goes
       within a few seconds of its lease, not up to a whole touch later. */
    const sweep = setInterval(presence.tick, 5_000);
    const touch = setInterval(presence.touch, LISTEN_TOUCH_MS);
    return () => {
      clearInterval(sweep);
      clearInterval(touch);
    };
  }, [presence]);

  /* --- live updates from the other people on the board ---------------- */
  const lend = useLendStream();
  useEffect(() => {
    const reader = boardReader({
      read: () => void refreshRef.current(),
      rung: (taskIds) =>
        window.dispatchEvent(new CustomEvent<RemoteChange>(REMOTE_CHANGE, { detail: { taskIds } })),
      hidden: () => document.visibilityState === "hidden",
    });
    const shown = () => reader.shown();
    document.addEventListener("visibilitychange", shown);

    /*
     * Server-sent events have no replay, so everything that happened between
     * the server rendering this board and the stream opening is invisible.
     * That gap is small but real, and it grows whenever hydration is slower —
     * a loading boundary, a cold cache, a slow phone. Ask once on connect, and
     * the same line re-syncs after every reconnect: a network blip, a laptop
     * waking up, a stream `keepOpen` opened again after a deploy. Only `ready`
     * asks: it comes after the server subscribed, and `open` comes on every
     * connect too, so asking on both read the whole board twice and threw one
     * copy away.
     */
    const attach = (source: EventSource) => {
      source.addEventListener("ready", () => {
        setLive(true);
        reader.ready();
        presence.announce();
      });
      source.addEventListener("change", (event) => {
        const payload = JSON.parse((event as MessageEvent).data) as {
          clientId?: string;
          taskId?: string;
        };
        if (payload.clientId === CLIENT_ID) return;
        reader.ring(payload.taskId);
      });
      /* Presence carries its data and changes nothing on the board, so it
         never reads the board again. */
      source.addEventListener("presence", (event) => {
        presence.heard(JSON.parse((event as MessageEvent).data) as PresenceSaid);
      });
      /* `elsewhere` rings for another project and is for the pages that
         follow all of them; the board has no listener for it on purpose. */
      source.onerror = () => setLive(false);
      source.onopen = () => setLive(true);
      /* The sidebar hears this stream rather than opening a second one. */
      const release = lend?.(source);
      return () => {
        release?.();
        source.close();
      };
    };

    /* An EventSource cannot set a header, so the tab names itself in the
       address. The stream says goodbye for it when it closes. */
    const stop = keepOpen(
      () => new EventSource(`/api/projects/${projectId}/stream?client=${CLIENT_ID}`),
      attach,
      {
        away: () => {
          reader.gone();
          presence.away();
        },
      },
    );

    return () => {
      document.removeEventListener("visibilitychange", shown);
      reader.stop();
      stop();
    };
  }, [presence, projectId, lend, refreshRef]);

  return { live, presence };
}
