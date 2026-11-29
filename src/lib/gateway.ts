/**
 * The headers a gateway in front of this board asks for, by name only.
 *
 * `USHABTI_GATEWAY_HEADERS` lists them, comma separated, so the screens that
 * hand out a token can print a headers file to fill in. The values are the
 * team's secret and never reach the server: a value with a `:` is somebody
 * pasting a whole header line, so the setting is ignored and the warning at
 * start does not repeat it.
 *
 * Nothing here reads the environment on import, so a client screen may use
 * the recipe below.
 */

export type GatewayConfig =
  | { on: true; names: string[] }
  /** `why` is the sentence the server logs once at start; null when nothing was asked for. */
  | { on: false; why: string | null };

type Env = Record<string, string | undefined>;

/** A header name as a gateway would ask for one. Narrower than HTTP allows, so a shell quote never meets it. */
const NAME = /^[A-Za-z0-9_-]+$/;

/** What the environment asks for. Read afresh, so a test drives every answer. */
export function gatewayConfig(env: Env = process.env): GatewayConfig {
  const raw = env.USHABTI_GATEWAY_HEADERS?.trim() ?? "";
  if (!raw) return { on: false, why: null };
  const names = raw
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (raw.includes(":") || names.length === 0 || !names.every((name) => NAME.test(name))) {
    return {
      on: false,
      why: "The gateway step is off: USHABTI_GATEWAY_HEADERS takes header names only, comma separated, and never a value.",
    };
  }
  return { on: true, names };
}

/** The names a screen prints, or none. */
export function gatewayHeaders(env: Env = process.env): string[] {
  const config = gatewayConfig(env);
  return config.on ? config.names : [];
}

/**
 * The lines that make the headers file once and point board.mjs at it. A file
 * that is already there is left alone, because it holds the filled-in values.
 */
export function headerFileLines(host: string, names: readonly string[]): string {
  const file = `~/.config/ushabti/${host || "board"}.headers`;
  const lines = names.map((name) => `'${name}: '`).join(" ");
  return `mkdir -p ~/.config/ushabti
[ -e ${file} ] || (umask 077 && printf '%s\\n' ${lines} > ${file})
export USHABTI_HEADERS_FILE=${file}`;
}
