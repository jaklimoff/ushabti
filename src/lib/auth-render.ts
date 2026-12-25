import { cache } from "react";
import { getCurrentUser, requireMembership } from "./auth";

/*
 * The readers a server component uses. One render draws a layout, the
 * metadata and a page, and each asked the database for the same person and the
 * same membership. `cache` keeps one answer for the length of that render.
 *
 * A route handler never imports these: `cache` lasts a render, and a handler
 * reads afresh on every request through `auth.ts`.
 */

/** The person signed in, read once a render. */
export const renderUser = cache(getCurrentUser);

/** The membership of a person in a project, read once a render; throws as `requireMembership`. */
export const renderMembership = cache(requireMembership);
