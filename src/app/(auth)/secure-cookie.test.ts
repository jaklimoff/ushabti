import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";

/*
 * The plain http notice of a sign-in form reads `secureCookie`, which only a
 * page on the server can know. A page that draws the form and forgets it
 * says nothing on a LAN address, as the invite page did.
 */

const ROOT = join(__dirname, "..", "..", "..");

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return pages(path);
    return entry.name === "page.tsx" ? [path] : [];
  });
}

test("every page that draws a sign-in form tells it whether the cookie is Secure", () => {
  const drawn = pages(join(ROOT, "src", "app")).flatMap((file) => {
    const source = readFileSync(file, "utf8");
    return [...source.matchAll(/<AuthForm\b[^>]*>/g)].map((m) => ({
      file: relative(ROOT, file),
      told: /secureCookie=\{sessionCookieSecure\(\)\}/.test(m[0]),
    }));
  });
  expect(drawn.map((d) => d.file)).toContain("src/app/(auth)/invite/[token]/page.tsx");
  expect(drawn.filter((d) => !d.told)).toEqual([]);
});
