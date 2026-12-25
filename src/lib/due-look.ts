import "server-only";
import { kickAskMail } from "./ask-sender";
import { lookForWebhooks } from "./webhooks";

/** How often each server looks for what fell due while nobody was reading. */
export const DUE_LOOK_EVERY_MS = 60_000;

/**
 * Looks about once a minute for an ask email that is due and a webhook retry
 * that is due, in this process.
 *
 * A board read and a stream's ping look too, but a board nobody has open is
 * read by nobody, and that is the board whose agent is waiting. Every server
 * runs it; the claims in the database keep each email and each try to one.
 */
export function startDueLook(every = DUE_LOOK_EVERY_MS): () => void {
  const look = () => {
    kickAskMail();
    lookForWebhooks();
  };
  const timer = setInterval(look, every);
  timer.unref();
  return () => clearInterval(timer);
}
