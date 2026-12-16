/**
 * The words to show a person for a failure: the error's own, or the fallback
 * when it has none. It lives apart from `client.ts`, which is a client module,
 * because the bulk rules call it on the server too.
 */
export function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}
