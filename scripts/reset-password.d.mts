export interface QueryClient {
  /** As `pg` and PGlite answer it. The rows are read by name. */
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

export type MadeLink = { made: true; token: string; name: string; email: string };

export type NoLink =
  | { made: false; why: "no-email" }
  | { made: false; why: "no-account"; email: string }
  | { made: false; why: "agent" | "no-password"; name: string; email: string | null };

export const RESET_PREFIX: string;
export const RESET_MS: number;
export const LOCAL_ORIGIN: string;

export function makeResetLink(client: QueryClient, email: string): Promise<MadeLink | NoLink>;
export function boardOrigin(value: string | undefined): string | null;
export function linkLines(made: MadeLink, origin: string | null): string[];
export function refusalLine(answer: NoLink): string;
