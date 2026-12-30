import { formatDate } from "@/lib/board";
import { keyName } from "@/lib/filters";
import type { ListColumn } from "@/lib/list-view";
import { personName, personOf } from "@/lib/people";
import type { FormerDTO, MemberDTO, PropertyDTO, TaskDTO, PropertyType } from "@/lib/types";
import { NO_VALUE_KEY } from "@/lib/types";
import { isShown } from "@/lib/when";

/*
 * Which cells of a list row change their value in place. A select, a sprint,
 * a person and a date are one pick and done; every other cell needs an answer
 * of its own, so a press there still opens the task.
 */
const IN_PLACE: ReadonlySet<PropertyType> = new Set(["select", "iteration", "person", "date"]);

export function changesInPlace(property: PropertyDTO | null): property is PropertyDTO {
  return !!property && IN_PLACE.has(property.type);
}

/**
 * The columns of one row whose cell opens its value's box, as one string of
 * ids, so a row is handed something that holds still while its task does. A
 * property the task does not carry, by its own rule, opens the task.
 */
export function cellsInPlace(
  columns: readonly ListColumn[],
  task: TaskDTO,
  properties: PropertyDTO[],
): string {
  return columns
    .filter(
      (column) =>
        changesInPlace(column.item.property) &&
        isShown(column.item.property, task.values, properties),
    )
    .map((column) => column.id)
    .join(" ");
}

/** What a reader hears on such a cell: "Status of USH-3, In Progress". */
export function cellSaid(
  property: PropertyDTO,
  task: TaskDTO,
  members: MemberDTO[],
  former: FormerDTO[],
): string {
  const value = task.values[property.id] ?? null;
  const none = keyName(NO_VALUE_KEY, property, members, former);
  let words = none;
  if (property.type === "person") {
    const person = personOf(value, members, former);
    if (person) words = personName(person);
  } else if (property.type === "date") {
    if (typeof value === "string" && value) words = formatDate(value);
  } else {
    const option = property.options.find((o) => o.id === value);
    if (option) words = option.name;
  }
  return `${property.name} of ${task.key}, ${words}`;
}
