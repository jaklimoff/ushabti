/** "A", "A and B", "A, B and C"; nothing for none. */
export function namesSaid(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
