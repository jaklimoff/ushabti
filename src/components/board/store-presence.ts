"use client";

import { api, CLIENT_ID } from "@/lib/client";
import { expirePresence, mergePresence, type PresenceSaid, type Room } from "@/lib/presence";

/*
 * Which task every other tab on this project has open.
 *
 * It lives outside React state on purpose. A tab says where it is every 25
 * seconds, and holding the room in the store would draw the whole board again
 * each time; only the faces in a panel header need to hear it. Nothing here
 * reads the board, because a panel opening somewhere is not a change to it.
 */
export type Presence = {
  watch: (tell: () => void) => () => void;
  room: () => Room;
  /** Says what this tab has open. A later `field` is how a box says it is being typed in. */
  say: (taskId: string | null, field: string | null) => void;
  /** Takes one message off the stream. */
  heard: (said: PresenceSaid) => void;
  /** Says it again, so the tabs that are already here answer a new stream. */
  announce: () => void;
  /** The tab gave its stream back: it says nothing until the next `announce`. */
  away: () => void;
  /** The lease: says it again while a task is open, and drops who went quiet. */
  tick: () => void;
  touch: () => void;
};

export function makePresence(projectId: string): Presence {
  let room: Room = {};
  let mine: { taskId: string | null; field: string | null } = { taskId: null, field: null };
  const watchers = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let line: Promise<unknown> = Promise.resolve();
  /* A tab with no stream is not looking. The stream's goodbye took its face
     away, and a touch would put it back. */
  let quiet = false;

  const tell = () => {
    for (const fn of watchers) fn();
  };

  /*
   * One send at a time, and each sends what is true when its turn comes. A
   * panel that moves from one task to the next closes one and opens the other
   * in the same breath; two requests in flight could land the wrong way round
   * and leave the face on nothing.
   */
  const send = (after: number) => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (quiet) return;
    timer = setTimeout(() => {
      timer = null;
      if (quiet) return;
      line = line.then(() =>
        api.post(`/api/projects/${projectId}/presence`, mine).catch(() => undefined),
      );
    }, after);
  };

  return {
    watch(fn) {
      watchers.add(fn);
      return () => {
        watchers.delete(fn);
      };
    },
    room: () => room,
    say(taskId, field) {
      if (mine.taskId === taskId && mine.field === field) return;
      mine = { taskId, field };
      send(0);
    },
    heard(said) {
      if (said.clientId === CLIENT_ID) {
        /* A stream this tab has already replaced can say goodbye late, after
           a blip, and the other tabs would drop a face that is still here. */
        if (said.taskId === null && mine.taskId) send(300);
        return;
      }
      const merged = mergePresence(room, said);
      room = merged.room;
      tell();
      /* A stranger is a tab that just came, so it knows nobody. Answering
         once teaches it the room in a second rather than in 25. A tab with
         nothing open has nothing to teach. The short wait folds the answers
         to several strangers into one. */
      if (merged.stranger && mine.taskId) send(300);
    },
    announce() {
      quiet = false;
      send(0);
    },
    away() {
      quiet = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    tick() {
      const kept = expirePresence(room);
      if (kept !== room) {
        room = kept;
        tell();
      }
    },
    touch() {
      if (mine.taskId) send(0);
    },
  };
}
