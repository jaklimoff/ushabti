/*
 * Read mode is the person's and lasts the tab: one switch for every task,
 * kept in `sessionStorage`, so a reload keeps it and a new tab starts with
 * the box open. Nothing is written to the server and nobody else sees it.
 */

export const READ_MODE_KEY = "ushabti.readMode";

const listeners = new Set<() => void>();

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    // A browser that refuses storage still gets a switch, for this page.
    return null;
  }
}

/* What the tab holds when storage refuses to keep it. */
let fallback = false;

export function readModeOn(): boolean {
  const s = store();
  if (!s) return fallback;
  try {
    return s.getItem(READ_MODE_KEY) === "1";
  } catch {
    return fallback;
  }
}

export function setReadMode(on: boolean) {
  fallback = on;
  const s = store();
  try {
    if (on) s?.setItem(READ_MODE_KEY, "1");
    else s?.removeItem(READ_MODE_KEY);
  } catch {
    // The page keeps the switch in memory; only a reload forgets it.
  }
  for (const tell of listeners) tell();
}

export function onReadMode(tell: () => void) {
  listeners.add(tell);
  return () => {
    listeners.delete(tell);
  };
}

/** The server draws the box open: it cannot see this tab's storage. */
export const readModeOnServer = () => false;
