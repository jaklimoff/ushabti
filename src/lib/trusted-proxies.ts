/**
 * How many proxies in front of this server write `x-forwarded-for`.
 *
 * A proxy that appends to the header keeps whatever the caller sent at the
 * front, so the first value is the caller's own word. The value a proxy wrote
 * is counted from the right: the last one with a single proxy, one further left
 * for each proxy more. `USHABTI_TRUSTED_PROXIES` is that count. Unset or empty
 * reads as 1, which is right for a proxy that replaces the header too, because
 * then the header holds one value.
 */

type Env = Record<string, string | undefined>;

export type TrustedProxies = {
  hops: number;
  /** The sentence the server logs once at start; null when the value is good or unset. */
  why: string | null;
};

const WHOLE = /^\d+$/;

/** What the environment asks for. Read afresh, so a test drives every answer. */
export function trustedProxiesConfig(env: Env = process.env): TrustedProxies {
  const raw = env.USHABTI_TRUSTED_PROXIES?.trim() ?? "";
  if (!raw) return { hops: 1, why: null };
  const hops = WHOLE.test(raw) ? Number(raw) : 0;
  if (hops >= 1 && Number.isSafeInteger(hops)) return { hops, why: null };
  return {
    hops: 1,
    why: "USHABTI_TRUSTED_PROXIES takes a whole number of 1 or more, the proxies in front of the server, so the address is read behind one.",
  };
}

/** The count of proxies the address is read behind. */
export function trustedProxies(env: Env = process.env): number {
  return trustedProxiesConfig(env).hops;
}
