import type { PropertyOptionDTO as OptionDTO, TaskDTO } from "@/lib/types";

/*
 * A task and an option as the board sends them, with every field a test does
 * not name at its empty value. A new field on either changes this file and
 * no test.
 */

const DAY = "2026-01-01T00:00:00.000Z";

/** A live task. Its key and title follow its id unless a test names them. */
export function taskOf(over: Partial<TaskDTO> & { id: string }): TaskDTO {
  return {
    number: 1,
    key: `USH-${over.id}`,
    title: over.id,
    description: "",
    position: "V",
    createdAt: DAY,
    updatedAt: DAY,
    archivedAt: null,
    values: {},
    checklistTotal: 0,
    checklistDone: 0,
    commentCount: 0,
    blockedBy: [],
    parts: null,
    parentId: null,
    ...over,
  };
}

/** An open option with no dates, no icon and no note. Its name follows its id. */
export function optionOf(over: Partial<OptionDTO> & { id: string }): OptionDTO {
  return {
    name: over.id,
    color: "#888888",
    icon: null,
    position: "a",
    startAt: null,
    targetAt: null,
    shippedAt: null,
    note: null,
    ...over,
  };
}
