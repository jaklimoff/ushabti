import "server-only";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * The header that names the `board.mjs` this board serves. `board.mjs` reads
 * it by the same name, and holds the name as a literal, because it imports
 * nothing of the repository.
 */
export const SKILL_HEADER = "X-Ushabti-Skill";

/* On `globalThis` because Next builds each route on its own, and each would
   read and hash the file again. Null is a build without the file. */
const globalForSkill = globalThis as unknown as { __ushabtiSkillVersion?: string | null };

/** The version `board.mjs update` prints: the start of the file's SHA-256. */
export function skillVersion(): string | null {
  if (globalForSkill.__ushabtiSkillVersion === undefined) {
    globalForSkill.__ushabtiSkillVersion = readVersion();
  }
  return globalForSkill.__ushabtiSkillVersion;
}

function readVersion(): string | null {
  try {
    const file = readFileSync(path.join(process.cwd(), "examples/skill/ushabti/board.mjs"));
    return createHash("sha256").update(file).digest("hex").slice(0, 12);
  } catch {
    return null;
  }
}
