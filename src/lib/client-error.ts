/**
 * The one way a browser tells the server it crashed. The boundaries call it
 * once for the error they draw, and `instrumentation-client.ts` for a throw
 * nothing caught. It sends no toast and changes nothing on the page: a report
 * that fails is swallowed, because the page has already said what it can.
 */

import { digestOf } from "./broken";
import { loggablePath } from "./log-path";

/* What the server keeps of each field, and the browser sends no more. */
export const CLIENT_ERROR_LIMITS = {
  message: 1000,
  stack: 4000,
  digest: 200,
  path: 1000,
} as const;

export type ClientErrorReport = Partial<Record<keyof typeof CLIENT_ERROR_LIMITS, string>>;

/** The fields of a thrown value, which need not be an Error. */
export function reportOf(error: unknown): ClientErrorReport {
  const report: ClientErrorReport = {};
  if (error instanceof Error) {
    report.message = error.message;
    if (error.stack) report.stack = error.stack;
  } else {
    try {
      report.message = typeof error === "string" ? error : String(error);
    } catch {
      report.message = "A value that cannot be read as text.";
    }
  }
  const digest = digestOf(error);
  if (digest) report.digest = digest;
  if (typeof location !== "undefined") report.path = loggablePath(location.pathname);
  for (const [name, max] of Object.entries(CLIENT_ERROR_LIMITS)) {
    const key = name as keyof ClientErrorReport;
    if (report[key]) report[key] = report[key]!.slice(0, max);
  }
  return report;
}

export function reportClientError(error: unknown): void {
  try {
    fetch("/api/client-errors", {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(reportOf(error)),
    }).catch(() => {});
  } catch {
    // A report that cannot even be sent is swallowed too.
  }
}
