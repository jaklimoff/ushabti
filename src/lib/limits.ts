/**
 * How long a piece of a task may be. The route that writes it refuses more,
 * and an import cuts at the same length, so nothing an import makes is a row
 * the edit screens then refuse to save.
 */
export const MAX_TITLE = 400;
export const MAX_DESCRIPTION = 20_000;
export const MAX_OPTION_NAME = 40;
export const MAX_CHECKLIST_ITEM = 400;
export const MAX_COMMENT = 20_000;
