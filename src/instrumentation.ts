import type { Instrumentation } from "next";
import { log } from "./lib/log";
import { loggablePath } from "./lib/log-path";

/**
 * Runs once as the server starts.
 *
 * Mail set up by halves stays off, and the person who set it has no screen
 * that would tell them, so the server says why here, once, where they will
 * look for it: the log of the process they just started. "Forgot password?"
 * needs mail and a public address, and attachments a bucket and its keys,
 * and both say so the same way.
 *
 * With attachments on, it also gets the file store ready, so a fresh one needs
 * no helper, and starts the hourly sweep of archived files. It looks
 * for due ask emails and webhook retries about once a minute. And it ends
 * every open stream when the server is told to stop, or a deploy waits out
 * its whole grace period.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  /* Next closes the server on a stop and waits for every request; the
     streams are ended here so that wait is short. */
  const { onStop } = await import("./lib/shutdown");
  const exit = process.exit.bind(process);
  onStop((signal, listener) => process.once(signal, listener), exit, {
    /* Both sit on the process, so these are the ones the routes used. */
    closeListen: async () => (await import("./lib/events")).closeListening(),
    closePool: async () => (await import("./db")).pool.end(),
    /* Next calls process.exit once server.close() has waited for every
       running request, so the pool closes there and fails none of them. */
    beforeExit: (last) => {
      process.exit = ((code?: number | string | null) => last(Number(code ?? 0))) as never;
    },
  });
  const { mailConfig } = await import("./lib/mail");
  const config = mailConfig();
  if (!config.on && config.why) log("warn", "mail", { message: config.why });
  const { forgotConfig } = await import("./lib/forgot");
  const forgot = forgotConfig();
  if (!forgot.on && forgot.why) log("warn", "forgot", { message: forgot.why });
  const { gatewayConfig } = await import("./lib/gateway");
  const gateway = gatewayConfig();
  if (!gateway.on && gateway.why) log("warn", "gateway", { message: gateway.why });
  const { trustedProxiesConfig } = await import("./lib/trusted-proxies");
  const proxies = trustedProxiesConfig();
  if (proxies.why) log("warn", "proxies", { message: proxies.why });
  /* An email about a waiting agent and a webhook's retry fall due while
     nobody reads a board, so each server looks for them about once a
     minute, whatever else is on. */
  const { startDueLook } = await import("./lib/due-look");
  startDueLook();
  const { attachmentConfig } = await import("./lib/attachments");
  const files = attachmentConfig();
  if (!files.on && files.why) log("warn", "attachments", { message: files.why });
  if (files.on) {
    // Not awaited: the server must not wait a minute for a store to wake.
    const { prepareStore } = await import("./lib/storage");
    void prepareStore().catch((err: unknown) =>
      log("error", "file-store", { error: err instanceof Error ? err : String(err) }),
    );
    // The files of archived tasks go when their days are up, about hourly.
    const { startFileSweep } = await import("./lib/file-sweep");
    startFileSweep();
  }
}

/**
 * Every error a request ends in, as one line of JSON. Without it a page
 * that fails leaves only a digest in the browser and nothing here to match
 * it to.
 */
export const onRequestError: Instrumentation.onRequestError = (err, request, context) => {
  const error = err instanceof Error ? err : new Error(String(err));
  const digest = (err as { digest?: unknown } | null)?.digest;
  log("error", "request", {
    method: request.method,
    path: loggablePath(request.path),
    route: context.routePath,
    routeType: context.routeType,
    digest: typeof digest === "string" ? digest : undefined,
    error,
  });
};
