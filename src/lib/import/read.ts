import { parseFile, type ExportFile, type SourceRead } from "./source";
import { GITHUB, isGitHub, readGitHubFile } from "./github";
import { isGitHubProject, readGitHubProject } from "./github-project";
import { isTrello, readTrelloFile, TRELLO } from "./trello";

/**
 * Which reader a file goes to, by its shape.
 *
 * There is no form field for the kind of export: a file says what it is, and a
 * box that has to agree with the file is one more way to be wrong. A second
 * source is one more row here, with a `knows` that no other row answers.
 */
type Reader = {
  name: string;
  knows: (file: ExportFile) => boolean;
  read: (file: ExportFile) => SourceRead;
};

/* `knows` has already looked at the shape when `read` is asked, which is
   what the casts lean on. */
const READERS: Reader[] = [
  { name: TRELLO.name, knows: isTrello, read: (f) => readTrelloFile(f as Record<string, unknown>) },
  { name: GITHUB.name, knows: isGitHub, read: (f) => readGitHubFile(f as Record<string, unknown>) },
  /* The GraphQL export of a GitHub project: the same source, another file. */
  { name: GITHUB.name, knows: isGitHubProject, read: readGitHubProject },
];

/** The kinds the import takes, as one sentence names them: "Trello or GitHub". */
function kinds(): string {
  const names = [...new Set(READERS.map((r) => r.name))];
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0];
}

/** The sentence a JSON file no reader knows is refused with. */
export function unknownSaid(): string {
  return `That file is not an export the import knows. It takes a board exported from ${kinds()}.`;
}

/** Reads one export of any kind the import takes, or says why it cannot. */
export function readExport(raw: string): SourceRead {
  const parsed = parseFile(raw);
  if (!parsed.ok) return parsed;
  const reader = READERS.find((r) => r.knows(parsed.file));
  if (!reader) return { ok: false, said: unknownSaid() };
  return reader.read(parsed.file);
}
