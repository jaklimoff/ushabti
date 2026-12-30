import { readFileSync } from "node:fs";

// Plain JavaScript, not TypeScript: a `.ts` config has to be compiled before
// the build or `next dev` can read it, and the JSDoc line below already gives
// the checking. Production reads no config file at all — `next build` writes
// these values into `.next/standalone/server.js`, which is what runs.

// The dev server allows localhost and the name it was started with, and blocks
// its own HMR for any other name. A dev server reached as `devbox.local` logs
// "Blocked cross-origin request", the client never hydrates, and the login form
// posts as plain HTML with no error on screen. So the hosts come from the
// environment: a name here would be tracked, and a mounted file went stale
// every time git rewrote this one. Only `next dev` reads the key.
const allowedDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((host) => host.trim())
  .filter(Boolean);

// The version goes to the browser as one string. A JSON import would put the
// whole of package.json, every dependency named, in the bundle.
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

/** @type {import("next").NextConfig} */
const SITE_POLICY =
  "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: SITE_POLICY },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig = {
  // Unset or empty leaves the key off, so the default stands.
  ...(allowedDevOrigins.length > 0 ? { allowedDevOrigins } : {}),
  reactStrictMode: true,
  // No answer says what serves it.
  poweredByHeader: false,
  // Nothing here draws `next/image`, and the optimiser would answer anybody
  // without a session. Off, `/_next/image` is a 404.
  images: { unoptimized: true },
  // `next dev` rewrites everything between its `nextjs-agent-rules` markers in
  // AGENTS.md on each start, and our own rules had grown inside them: a start
  // deleted them and left the checkout dirty, so the loop could not land a
  // task. Off, it removes the markers' block, and AGENTS.md carries none.
  agentRules: false,
  env: { USHABTI_VERSION: version },
  // The image runs `.next/standalone/server.js`. Next traces which files the
  // server really touches and copies them, so the runner stage installs no
  // packages at all. Without this the image carries the whole dependency tree.
  output: "standalone",
  // `scripts/migrate.mjs` runs before the server on every start, so nothing in
  // the app imports it and the tracer never sees it. These lines put it, the SQL
  // it applies and the package it loads into the traced output by hand.
  //
  // The whole of `drizzle-orm` goes in, not only `node-postgres`. The migrator
  // is resolved at run time, not bundled, so it needs the package.json of the
  // package to read its `exports` map, and it then reaches back into the rest
  // of the package. 16 MB is a small price for a start that cannot fail.
  //
  // `scripts/reset-password.mjs` is run by hand in the container, to make a
  // reset link for an account nobody may make one for on the web. It loads
  // only `pg`, which the server brings.
  //
  // `examples/skill/ushabti` is the same story: /skill/[file] reads those two
  // files off disk so the settings page can hand somebody a working install
  // command, and nothing imports them either.
  outputFileTracingIncludes: {
    "/**": [
      "./scripts/migrate.mjs",
      "./scripts/reset-password.mjs",
      "./drizzle/**",
      "./node_modules/drizzle-orm/**",
      "./examples/skill/ushabti/**",
    ],
  },
  // Next traces sharp and libvips for that optimiser even when it is off, about
  // 19 MB. The server's own trace goes by the name `next-server`, which no
  // route glob matches. sharp stays a dev dependency for `scripts/promo`.
  outputFileTracingExcludes: {
    "next-server": ["**/node_modules/sharp/**", "**/node_modules/@img/**"],
    "/**": ["**/node_modules/sharp/**", "**/node_modules/@img/**"],
  },
  // Nobody may draw the app inside a frame: a framed board under a page of
  // somebody else's is how a click is stolen. Every page and route says so.
  // The rest are the headers a reviewer looks for first: no plugin, no base
  // and no form that posts off the site, no guessing a file's type, no full
  // address sent to another site, and no camera, microphone or location.
  // There is no script-src: Next's inline scripts would need a nonce.
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // A file somebody uploaded, answered from the server's own folder, must
      // never act as a page of the board: no script, and no load but its own
      // media. The origin is kept because a video opened in its own tab asks
      // for its bytes again, and a page with no origin asks without the
      // sign-in cookie and gets 401. Never add `allow-scripts` beside it: with
      // both, a file could act as the person. It is said here because Next
      // drops a header a route sets when this list sets the same one, and the
      // last entry for a key wins.
      {
        source: "/api/attachments/:id",
        headers: [
          {
            key: "Content-Security-Policy",
            value: `${SITE_POLICY}; default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; sandbox allow-same-origin`,
          },
        ],
      },
    ];
  },
  experimental: {
    // The default merge put the board's rules in a sheet the sign-in page and
    // Home waited on. The graph groups sheets by the routes that import them
    // (USH-653). Turbopack only, which is what `next build` uses.
    cssChunking: "graph",
    optimizePackageImports: ["@dnd-kit/core", "@dnd-kit/sortable"],
  },
};

export default nextConfig;
