import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * The words people read have to stand 4.5:1 off every ground they sit on.
 * Read from globals.css itself, so a ground made a step lighter, or a grey
 * made a step darker, fails here and not in somebody's eyes.
 */

const css = readFileSync(join(__dirname, "..", "..", "app", "globals.css"), "utf8");
const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf("\n}", css.indexOf(":root {")));

const tokens = new Map(
  [...rootBlock.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
);

type Rgb = [number, number, number];

function hex(name: string): Rgb {
  const value = tokens.get(name) ?? "";
  const m = /^#([0-9a-f]{6})$/i.exec(value);
  if (!m) throw new Error(`${name} is not a hex colour: ${value}`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) as Rgb;
}

/** A white wash laid over a ground, as the browser composites it. */
function washed(ground: Rgb, wash: string): Rgb {
  const value = tokens.get(wash) ?? "";
  const m = /^rgba\(255,\s*255,\s*255,\s*([\d.]+)\)$/.exec(value);
  if (!m) throw new Error(`${wash} is not a white wash: ${value}`);
  const a = Number(m[1]);
  return ground.map((c) => c + (255 - c) * a) as Rgb;
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const grounds: [string, Rgb][] = [
  ["--bg", hex("--bg")],
  ["--bg-column", hex("--bg-column")],
  ["--bg-card", hex("--bg-card")],
  ["--bg-menu", hex("--bg-menu")],
  ["--bg-tag", hex("--bg-tag")],
  ["a menu row lit by --bg-menu-hover", washed(hex("--bg-menu"), "--bg-menu-hover")],
];

describe("words on every ground", () => {
  for (const word of ["--text", "--muted", "--text-meta"]) {
    it.each(grounds)(`${word} stands at least 4.5:1 off %s`, (_, ground) => {
      expect(contrast(hex(word), ground)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("the grounds rise in steps: page, column, card, menu", () => {
    const steps = ["--bg", "--bg-column", "--bg-card", "--bg-menu"].map((g) => luminance(hex(g)));
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
  });
});
