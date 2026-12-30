import { describe, expect, it } from "vitest";
import type { NextConfig } from "next";

// A plain JavaScript config has no types, so it is read through a cast.
const config: string = "../../../next.config.mjs";
const nextConfig = ((await import(/* @vite-ignore */ config)) as { default: NextConfig }).default;

/* Every response carries these, from `headers()` in next.config.mjs. */

describe("the headers every response carries", () => {
  it("covers every path", async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toHaveLength(2);
    expect(rules[0].source).toBe("/:path*");
  });

  /* The last entry for a key wins, so this one has to come after. That it
     arrives on the built server is `e2e/files-folder.spec.ts`. */
  it("sandboxes a served file, keeps the site's words and changes nothing else", async () => {
    const [all, file] = await nextConfig.headers!();
    expect(file.source).toBe("/api/attachments/:id");
    expect(file.headers.map((h) => h.key)).toEqual(["Content-Security-Policy"]);
    const site = all.headers.find((h) => h.key === "Content-Security-Policy")!.value;
    expect(file.headers[0].value).toBe(
      `${site}; default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; sandbox allow-same-origin`,
    );
  });

  it("says nosniff, a strict referrer, no camera, and the wider CSP", async () => {
    const [rule] = await nextConfig.headers!();
    const sent = Object.fromEntries(rule.headers.map((h) => [h.key, h.value]));
    expect(sent).toEqual({
      "Content-Security-Policy":
        "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
  });

  it("names no script-src, which Next's inline scripts would need a nonce for", async () => {
    const [rule] = await nextConfig.headers!();
    const csp = rule.headers.find((h) => h.key === "Content-Security-Policy")!.value;
    expect(csp).not.toMatch(/script-src|default-src/);
  });
});
