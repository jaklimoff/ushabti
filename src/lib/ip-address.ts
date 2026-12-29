/**
 * Reads a literal IP address, and says which caller one stands for.
 *
 * The webhook guard and the rate limit both read addresses, and they must read
 * them alike, so the two parsers live here once.
 */

export function ipv4Parts(address: string): number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const numbers = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  return numbers.every((n) => n >= 0 && n <= 255) ? numbers : null;
}

/**
 * The IPv6 groups, or null. It expands `::` and reads a trailing IPv4 part,
 * which is how an IPv4 address arrives dressed as an IPv6 one.
 */
export function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase();
  if (!text.includes(":")) return null;

  /* `::ffff:127.0.0.1` is 127.0.0.1 wearing another coat. The four numbers
     become the last two groups, and the rest reads as usual. */
  const dotted = text.lastIndexOf(".") > text.lastIndexOf(":") ? text.split(":").pop()! : null;
  if (dotted !== null) {
    const v4 = ipv4Parts(dotted);
    if (!v4) return null;
    const high = (v4[0] << 8) | v4[1];
    const low = (v4[2] << 8) | v4[3];
    text = text.slice(0, text.length - dotted.length) + `${hex(high)}:${hex(low)}`;
  }

  const halves = text.split("::");
  if (halves.length > 2) return null;
  const read = (part: string) =>
    part === ""
      ? []
      : part.split(":").map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : -1));

  const head = read(halves[0]);
  const tail = halves.length === 2 ? read(halves[1]) : [];
  if ([...head, ...tail].some((g) => g < 0)) return null;

  if (halves.length === 1) return head.length === 8 ? head : null;
  const gap = 8 - head.length - tail.length;
  if (gap < 1) return null;
  return [...head, ...Array<number>(gap).fill(0), ...tail];
}

function hex(n: number): string {
  return n.toString(16);
}

/**
 * The one caller an address counts as.
 *
 * The cheapest server is given a whole IPv6 /64, so its addresses are free to
 * change and the network is what counts. An IPv4 address counts alone, however
 * it is written. A port or brackets, which some proxies add, say nothing about
 * who is calling. A value that is no address stays as it is.
 */
export function callerOf(value: string): string {
  const bare = value.replace(/^\[([^\]]*)\](:\d{1,5})?$/, "$1");
  return networkOf(bare) ?? networkOf(bare.replace(/:\d{1,5}$/, "")) ?? value;
}

function networkOf(address: string): string | null {
  const v4 = ipv4Parts(address);
  if (v4) return v4.join(".");

  const v6 = ipv6Groups(address.split("%")[0]);
  if (!v6) return null;
  if (v6.slice(0, 5).every((g) => g === 0) && v6[5] === 0xffff) {
    return [v6[6] >> 8, v6[6] & 0xff, v6[7] >> 8, v6[7] & 0xff].join(".");
  }
  return `${v6.slice(0, 4).map(hex).join(":")}::/64`;
}
