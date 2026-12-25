import type { PropertyDTO, ViewDTO } from "./types";

/**
 * What Use releases or Use sprints keeps when it goes off, said in real
 * numbers. Off clears the project's pointer and nothing else, so the question
 * names what stays: a person who reads only "turn off?" fears for the data.
 *
 * `holders` is the server's count over the whole project, archived tasks
 * included, because Settings reads only a preview of the tasks. Until it
 * arrives, or when it could not be had, it is null and the question names no
 * task number rather than a wrong one.
 */
export function offQuestion(
  noun: "release" | "sprint",
  property: Pick<PropertyDTO, "id" | "name" | "options">,
  holders: number | null,
  views: readonly Pick<ViewDTO, "groupById" | "filters">[],
): string {
  const options = property.options.length;
  const using = views.filter(
    (v) => v.groupById === property.id || v.filters.rules.some((r) => r.propertyId === property.id),
  ).length;
  const plural = `${noun}s`;
  const kept = [
    `${property.name} keeps its ${options} ${options === 1 ? noun : plural}`,
    holders === null
      ? null
      : holders === 0
        ? `no task holds a ${noun}`
        : `${holders} ${holders === 1 ? "task keeps its" : "tasks keep their"} ${noun}`,
    `${using} ${using === 1 ? "view stays" : "views stay"}`,
  ].filter((part): part is string => part !== null);
  const said = kept.length === 3 ? `${kept[0]}, ${kept[1]}, and ${kept[2]}` : kept.join(", and ");
  return `Turn ${plural} off? Nothing is deleted: ${said}.`;
}
