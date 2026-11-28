import { reportClientError } from "@/lib/client-error";

/*
 * A throw nothing caught — an event handler, a timer, a promise nobody
 * awaited — reaches no boundary, so it is reported from here. At most five
 * a minute per tab: one fault in a loop would otherwise spend the person's
 * whole allowance on the server in a second, and say nothing new.
 */

const PER_MINUTE = 5;
const sent: number[] = [];

function report(error: unknown): void {
  const now = Date.now();
  while (sent.length && sent[0] <= now - 60_000) sent.shift();
  if (sent.length >= PER_MINUTE) return;
  sent.push(now);
  reportClientError(error);
}

try {
  window.addEventListener("error", (event) => report(event.error ?? event.message));
  window.addEventListener("unhandledrejection", (event) => report(event.reason));
} catch {
  // Instrumentation that fails must not stop the page.
}
