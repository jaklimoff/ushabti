/* What a list's routes and forms both say, apart from the reads, so a form loads no filter code. */

/** Said for a source with no rules: it brings every task of its project. */
export const EVERY_TASK = "Every task";

/** Why the last project of a list cannot leave it. The route and the button say the same. */
export const LAST_SOURCE = "A list needs a project. Delete the list to remove it.";

/* Enough for every project a person works in at once, and no runaway: each one is a read. */
export const SOURCES_MAX = 20;

/** Why a list takes no more projects. The routes and the editor say the same. */
export const SOURCES_FULL = `A list reads ${SOURCES_MAX} projects at most.`;

/** Why a project cannot join a list twice. Both routes say the same. */
export const SOURCE_TWICE = "A project is on the list twice.";

/** The longest name a list takes. The route and the name box say the same. */
export const NAME_MAX = 80;
