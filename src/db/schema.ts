import { desc, sql } from "drizzle-orm";
import { PROJECT_COLORS } from "../lib/colors";
import {
  boolean,
  customType,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/*
 * Both drivers hand a jsonb value over already parsed. Drizzle's own jsonb
 * parses a string a second time, so text that spells 2.0 or null came back
 * as a number or nothing, and every option id threw and was caught on the way.
 */
const jsonb = customType<{ data: unknown; driverData: unknown }>({
  dataType: () => "jsonb",
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => value,
});

/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null for an agent. Only a human signs in. */
    email: text("email"),
    passwordHash: text("password_hash"),
    name: text("name").notNull(),
    /** human | agent. An agent is a member like any other, with no password. */
    kind: text("kind").notNull().default("human"),
    color: text("color").notNull().default("#6d5bd0"),
    /** One emoji drawn on the colour in place of the initials. Null is the initials. */
    avatarEmoji: text("avatar_emoji"),
    /**
     * Whether a question an agent asked, and nobody answered, may reach this
     * person by email. On until they turn it off on the account page.
     */
    askMail: boolean("ask_mail").notNull().default(true),
    /**
     * The Inbox's one cursor: the moment of the newest line the person's
     * Inbox drew. A line after it is new. It is a moment and never a mark on
     * a row, and only the Inbox moves it, forward.
     */
    inboxSeenAt: timestamp("inbox_seen_at", { withTimezone: true }),
    /**
     * What the person's Inbox shows: the kinds, one project and who acted.
     * Null shows everything. `readInboxChoice()` is its one reader.
     */
    inboxChoice: jsonb("inbox_choice"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_key").on(t.email)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/**
 * A token a person makes for a script of their own. It acts as that person on
 * every project they are a member of, with their role in each, and refuses
 * whatever lets somebody else in. Only its SHA-256 digest is kept, as for an
 * agent token.
 */
export const personalTokens = pgTable(
  "personal_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hash: text("hash").notNull(),
    prefix: text("prefix").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Null for a token that never expires. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /* Revoked rather than deleted, so a line written with it still says "via". */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("personal_tokens_hash_key").on(t.hash),
    index("personal_tokens_user_idx").on(t.userId),
  ],
);

/* ------------------------------------------------------------------ */
/* Projects and membership                                             */
/* ------------------------------------------------------------------ */

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** Short prefix for task keys, e.g. "USH" gives USH-14. */
    key: text("key").notNull(),
    /**
     * The colour Home draws the project by, one of `PROJECT_COLORS`. Picked
     * from the key when the project is made and stored, so renaming the key
     * keeps the colour people know it by. Every insert names one; the default
     * is there for code that predates the column.
     */
    color: text("color").notNull().default(PROJECT_COLORS[0]),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Monotonic counter that produces the number part of a task key. */
    taskCounter: integer("task_counter").notNull().default(0),
    /**
     * What every card on this board carries: `{ rows }`, a place and a mode
     * for each row, and no order: the rows follow `properties.position` and
     * `rowRanks`. Null until somebody arranges one, and read through
     * `readCardView`, which throws away a row naming a property that is gone.
     */
    cardView: jsonb("card_view"),
    /**
     * Where each part a task has of its own sits among the properties: a rank
     * in the same space as `properties.position`, for the rows somebody moved
     * and no other. Read through `readRowRanks`, which drops an id it does not
     * know. A row missing from it stands where it always stood.
     */
    rowRanks: jsonb("row_ranks").notNull().default({}),
    /**
     * What this project calls done: `{ propertyId, optionIds }`, or null. A
     * row saved before the list holds `optionId`, and reads as a list of one.
     *
     * A blocker stops blocking when it is over, and no status is hardcoded, so
     * the project says which option means it. Null falls back to archived, and
     * so does a row naming a property or an option that is gone: it is read
     * afresh through `readDoneWhen`, never cleaned up, exactly as a filter is.
     */
    doneWhen: jsonb("done_when"),
    /**
     * The number property this project counts progress by, or null for tasks.
     *
     * A column bar sums it over the tasks that are over. No foreign key, on
     * purpose: it is read afresh through `readProgressBy`, exactly as the done
     * rule is, so a property that is gone or changed type counts tasks again.
     */
    progressBy: text("progress_by"),
    /**
     * The select this project names as its Type, or null for none.
     *
     * A type is an option of this one select, never a table of its own. No
     * foreign key, on purpose: it is read afresh through `readTypeBy`, as
     * `progressBy` is, so a property that is gone or is no longer a select
     * reads as none.
     */
    typeBy: text("type_by"),
    /**
     * The dated select this project ships releases by, or null when the
     * project does not use releases. What the Use releases switch says.
     *
     * No foreign key, on purpose: it is read afresh through `readReleaseBy`,
     * as `typeBy` is, so a property that is gone reads as releases off.
     */
    releaseBy: text("release_by"),
    /**
     * The iteration this project runs sprints by, or null when the project
     * does not use sprints. What the Use sprints switch says, read afresh
     * through `readSprintBy`.
     */
    sprintBy: text("sprint_by"),
    /**
     * The zone this project's day is worked out in, as an IANA name.
     *
     * A filter can say "due this week", and a shared filter has to mean one
     * week for the whole team: a day taken from each reader's browser shows two
     * people different cards through one view, and an agent has no browser at
     * all. So the day is the project's, the server makes it, and it travels on
     * the board answer. Read it through `readTimeZone`, which falls back to UTC
     * for a name this runtime does not know.
     */
    timeZone: text("time_zone").notNull().default("UTC"),
    /**
     * Whether `/changelog/{key in lower case}` answers without a session. Off
     * until somebody turns it on. A key is not unique, so the index below lets
     * only one project per key turn it on: one address, one project.
     */
    publicChangelog: boolean("public_changelog").notNull().default(false),
    /**
     * How an agent works on this board, in Markdown. Only the project knows
     * which option means review or what done means, because no field is
     * hardcoded. It travels on the answer to a claim and nowhere else, so a
     * run pays for it once.
     */
    agentRules: text("agent_rules").notNull().default(""),
    /**
     * How long an archived task keeps its files, one rule per kind of file.
     * Null until somebody changes one. Read afresh through
     * `readFileRetention`, which answers the defaults for anything missing
     * or unknown, so nothing cleans it up.
     */
    fileRetention: jsonb("file_retention"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("projects_public_changelog_key")
      .on(sql`lower(${t.key})`)
      .where(sql`${t.publicChangelog}`),
  ],
);

export const projectMembers = pgTable(
  "project_members",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /**
     * "owner", "admin" or "member"; `src/lib/roles.ts` says what each may do.
     * One owner per project, the person `projects.owner_id` names. An admin
     * manages people, agents and structure. An agent is always a member.
     */
    role: text("role").notNull().default("member"),
    /**
     * Where this project sits in this person's own list, as a rank from
     * `src/lib/rank.ts`. It is the person's and nobody else's, which is why it
     * lives on the membership. `joinProject` puts a new one at the top.
     */
    position: text("position").notNull(),
    /**
     * What an admin switched off or on for an agent on this board, act by
     * act, holding only what somebody changed. An act missing here takes its
     * default from `src/lib/roles.ts`, and `readAgentActs()` drops a word the
     * code no longer knows. A person's stays empty and is never read.
     */
    acts: jsonb("acts").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    index("project_members_user_idx").on(t.userId),
  ],
);

/**
 * An email the owner added before it had an account. The invite is a link:
 * whoever opens it registers with that email, joins the project, and the row
 * goes. It is also the one way in through a closed sign-up. The email alone
 * opens nothing, because nothing in Ushabti proves that somebody owns an
 * address — only the link the owner sent there does.
 *
 * The table keeps the digest of the link's token, as `password_resets` does.
 * A row made before invites had links has none, and opens nothing; inviting
 * the email again gives it one.
 */
export const projectInvites = pgTable(
  "project_invites",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** SHA-256 of the link's token. Null on an invite older than links. */
    hash: text("hash"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** The role the person joins with: "member" or "admin", never "owner". */
    role: text("role").notNull().default("member"),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.email] }),
    index("project_invites_email_idx").on(t.email),
    uniqueIndex("project_invites_hash_key").on(t.hash),
  ],
);

/* ------------------------------------------------------------------ */
/* Custom properties                                                   */
/* ------------------------------------------------------------------ */

/**
 * Nothing about a task is hardcoded. Status, Priority, Assignee and every other
 * field is a row in this table, created when the project is created and fully
 * editable afterwards.
 */
export const properties = pgTable(
  "properties",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** One of `PROPERTY_TYPES` in `src/lib/types.ts`. */
    type: text("type").notNull(),
    position: text("position").notNull(),
    /**
     * The settings of the property, as `PropertyConfig` in `src/lib/types.ts`
     * says. Some are for one type only.
     */
    config: jsonb("config").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("properties_project_idx").on(t.projectId)],
);

export const propertyOptions = pgTable(
  "property_options",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull(),
    // A name from `OPTION_ICONS`, read afresh: one that left the list reads as none.
    icon: text("icon"),
    position: text("position").notNull(),
    // Only a select option carries these: a Version or a Sprint is an option with dates.
    startAt: date("start_at"),
    targetAt: date("target_at"),
    shippedAt: date("shipped_at"),
    note: text("note"),
  },
  (t) => [index("property_options_property_idx").on(t.propertyId)],
);

/* ------------------------------------------------------------------ */
/* Tasks                                                               */
/* ------------------------------------------------------------------ */

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    /** Fractional index. One global order per project drives every view. */
    position: text("position").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * When somebody archived this task. Null for a live task. It is a mark on
     * the row and not a property: Status is the owner's and may be renamed or
     * deleted, while "off the board but still here" is the product's own idea.
     * An archived task keeps every row that points at it.
     */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /**
     * When somebody deleted this task. Null for a task that is still here.
     *
     * A delete is a mark for the same reason an archive is, and it says a
     * different thing: an archived task is over, a deleted one was a mistake.
     * The row leaves every board, list, search and count at once and comes
     * back whole for thirty days; after that the sweep takes it and the
     * cascade below with it. The key is kept, so a task comes back as the
     * USH-14 it was.
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("tasks_project_number_key").on(t.projectId, t.number),
    // A rank is sorted in the byte order of the "C" collation (`byPos`), so the
    // two rank indexes are built in it, and the number that breaks a tie sits
    // after it. In the database's own collation neither one could hand back
    // the order, and every read and every create sorted in memory. This one
    // holds every row, archived and deleted too, because a rank is worked out
    // among all of them: a create or a move reads its neighbours here.
    index("tasks_project_position_idx").on(t.projectId, sql`${t.position} collate "C"`, t.number),
    // The board reads the live tasks of one project in rank order, and that is
    // the read on every page load. A partial index keeps the archived rows out
    // of it for good, however many of them pile up. A deleted row is out of it
    // too: nothing on a board draws one.
    index("tasks_project_live_idx")
      .on(t.projectId, sql`${t.position} collate "C"`, t.number)
      .where(sql`${t.archivedAt} is null and ${t.deletedAt} is null`),
    // The drawer reads one project's deleted rows newest first, and the sweep
    // reads the old ones of one project. Both walk this index, and it holds
    // only the few rows inside the window.
    index("tasks_project_deleted_idx")
      .on(t.projectId, desc(t.deletedAt))
      .where(sql`${t.deletedAt} is not null`),
    // The archived counts, the archive search and the board's archived list
    // read one project's archived rows, the list in rank order. The live
    // index above leaves every one of them out, and the position index walks
    // the live ones too.
    index("tasks_project_archived_idx")
      .on(t.projectId, sql`${t.position} collate "C"`, t.number)
      .where(sql`${t.archivedAt} is not null and ${t.deletedAt} is null`),
  ],
);

/**
 * One row per (task, property). `value` holds the shape that matches the
 * property type: option id for select, array of option ids for multi_select,
 * user id for person, string / number / boolean for the scalar types.
 */
export const taskValues = pgTable(
  "task_values",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    value: jsonb("value"),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.propertyId] }),
    index("task_values_property_idx").on(t.propertyId),
  ],
);

/**
 * One task waiting on another — `from` blocks `to` — or one task part of
 * another: a `parent` row's `from` is the parent and its `to` the child.
 *
 * The kind is part of the key, so the second kind cost a value and not a
 * migration. Every reader names the kind it wants: a parent row read as a
 * blocker would put a chain on a card that waits on nothing. Both ends
 * cascade, so a deleted task takes its links with it, and an archived one
 * keeps every row that points at it — archived is what "over" usually means,
 * and a blocker that is over still has to be nameable in the panel.
 */
export const taskLinks = pgTable(
  "task_links",
  {
    fromId: uuid("from_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    toId: uuid("to_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    /** `blocks` or `parent`. The words live in `src/lib/links.ts`. */
    kind: text("kind").notNull().default("blocks"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.fromId, t.toId, t.kind] }),
    // "What is this task waiting on?" is the question every board read asks.
    index("task_links_to_idx").on(t.toId),
  ],
);

export const checklistItems = pgTable(
  "checklist_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    done: boolean("done").notNull().default(false),
    position: text("position").notNull(),
  },
  (t) => [index("checklist_task_idx").on(t.taskId)],
);

export const comments = pgTable(
  "comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    // Written by the project itself, as a roll does, so a null author is not a removed user.
    byProject: boolean("by_project").notNull().default(false),
    /** The personal token the author wrote it with, if any. */
    viaTokenId: uuid("via_token_id").references(() => personalTokens.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Set only when an edit changed the words, so "edited" never marks a save of the same text.
    editedAt: timestamp("edited_at", { withTimezone: true }),
  },
  (t) => [index("comments_task_idx").on(t.taskId)],
);

/**
 * One edit of a description: the text it replaced and the text it left.
 * The feed and the webhooks send a line's data whole, so the old words live
 * here and the `description` line names only this row.
 */
export const descriptionVersions = pgTable(
  "description_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    before: text("before").notNull(),
    after: text("after").notNull(),
    /* The version a put-back restored. No foreign key: both rows go with
       the task, and a put-back is never moved by a later edit. */
    restoredFrom: uuid("restored_from"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("description_versions_task_time_idx").on(t.taskId, t.createdAt)],
);

/**
 * A file on a task. The bytes live in the file store under `key`; this row is the
 * only way to reach them, because a file is read through the board, which
 * checks who asks. A row with no `readyAt` is an upload nobody confirmed yet.
 */
export const attachments = pgTable(
  "attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    uploaderId: uuid("uploader_id").references(() => users.id, { onDelete: "set null" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    // Null unless the file is an image.
    width: integer("width"),
    height: integer("height"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    /* When the board took the bytes away. The row stays, so the markdown that
       names the file still reads as a quiet line with its name. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [
    index("attachments_task_idx").on(t.taskId),
    index("attachments_project_idx").on(t.projectId),
    /* Every board read and task read sweeps the uploads nobody confirmed.
       Nearly every file is ready, so the sweep reads only the few that are
       not, and not every file the project ever had. */
    index("attachments_unready_idx")
      .on(t.projectId, t.createdAt)
      .where(sql`${t.readyAt} is null`),
  ],
);

export const activity = pgTable(
  "activity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    /** created | title | description | value | checklist | comment | run | archive | link | reset | deleted */
    kind: text("kind").notNull(),
    data: jsonb("data").notNull().default({}),
    /** The personal token the actor acted with, if any. */
    viaTokenId: uuid("via_token_id").references(() => personalTokens.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The panel pages one task's history newest first, and the id breaks a
    // tie. A lookup by task alone walks the same index.
    index("activity_task_time_idx").on(t.taskId, desc(t.createdAt), desc(t.id)),
    // The feed an agent reads to catch up walks a project in time order.
    index("activity_project_time_idx").on(t.projectId, t.createdAt),
  ],
);

/**
 * One line of the feed that concerns one person, and why: `ask`, `mention`,
 * `assigned` or `comment`. It is an index into the feed and never a copy:
 * the words stay on the line, and nothing here is read or unread.
 * `src/lib/concerns.ts` is the one writer. A pointer goes with its line.
 */
export const activityConcerns = pgTable(
  "activity_concerns",
  {
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activity.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.activityId, t.userId] }),
    // The Inbox reads one person's pointers across every project.
    index("activity_concerns_user_idx").on(t.userId, t.activityId),
  ],
);

/**
 * A person who follows a task, with the first reason they did: `mentioned`,
 * `set` or `commented`. A later reason never rewrites it. Leaving a project
 * deletes nothing here; a reader asks the membership afresh.
 */
export const taskFollowers = pgTable(
  "task_followers",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.userId] }),
    index("task_followers_user_idx").on(t.userId),
  ],
);

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

export const views = pgTable(
  "views",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /**
     * board | list | roadmap. What shape the same tasks are drawn in: columns,
     * one dense list, or a bar per dated option. Nothing else about a view changes with it, which is why it
     * is one word and not a second table.
     */
    kind: text("kind").notNull().default("board"),
    /** The property that becomes the columns of the board. */
    /** Never cascades: the delete route refuses while any view points here. */
    /** A list may hold none: it groups nothing, so it needs nothing. */
    groupById: uuid("group_by_id").references(() => properties.id, { onDelete: "set null" }),
    position: text("position").notNull(),
    /** The first view of a project cannot be deleted. */
    isDefault: boolean("is_default").notNull().default(false),
    /**
     * What this view does to the board beyond grouping it.
     * `{ filters: { rules: FilterRule[] } }` - which tasks it shows.
     */
    config: jsonb("config").notNull().default({}),
    /**
     * This view's own card view, or null to draw the project's. It is a copy,
     * not a set of changes: once somebody arranges it, the project's card view
     * no longer reaches this view. Read through `readCardView`, as the
     * project's is.
     */
    cardView: jsonb("card_view"),
  },
  (t) => [
    index("views_project_idx").on(t.projectId),
    // One main view per project, whatever lock a future write forgets. A swap
    // clears the old one before it sets the new one, so it passes.
    uniqueIndex("views_one_main")
      .on(t.projectId)
      .where(sql`${t.isDefault}`),
  ],
);

/**
 * The rules one person added to one view, which only that person sees.
 *
 * A filter on the view is the team's answer to "what is this board about". A
 * filter a person adds is their own question, and broadcasting it re-filtered
 * the board for everybody who was looking. So a person's rules live here,
 * beside the view rather than on it, and the board shows the view's plus
 * theirs. They never widen: every rule of both sets has to pass.
 *
 * Only a person has one. An agent reads the view's filters and nothing else.
 */
export const viewLenses = pgTable(
  "view_lenses",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    viewId: uuid("view_id")
      .notNull()
      .references(() => views.id, { onDelete: "cascade" }),
    /** `{ rules: FilterRule[] }`, read through `readFilters` exactly as a view's is. */
    filters: jsonb("filters").notNull().default({ rules: [] }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.viewId] }),
    index("view_lenses_view_idx").on(t.viewId),
  ],
);

/* ------------------------------------------------------------------ */
/* Agents                                                              */
/* ------------------------------------------------------------------ */

/**
 * A token is how a machine member signs in. The plain text is shown once and
 * never stored: only its SHA-256 digest is kept, next to a short prefix so a
 * person can tell two tokens apart in the list.
 */
export const agentTokens = pgTable(
  "agent_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** A token opens one project and no other. */
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hash: text("hash").notNull(),
    prefix: text("prefix").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /**
     * The last moment this token held the project stream open. It is written
     * while the stream lives and cleared when it closes. The board reads it
     * against a short lease, so a process that died without closing anything
     * stops reading as listening on its own.
     */
    listeningAt: timestamp("listening_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("agent_tokens_hash_key").on(t.hash),
    index("agent_tokens_agent_idx").on(t.agentId),
    index("agent_tokens_project_idx").on(t.projectId),
  ],
);

/**
 * One piece of work an agent does on one task. The board reads the open run of
 * a task to draw the live signal, and the panel reads its steps and its log.
 */
export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    /* Removing an agent keeps its user row, so this cascade never runs for
       one and the history stays. Delete the row and every run goes with it. */
    agentId: uuid("agent_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** What the whole run is for, in one line. */
    goal: text("goal").notNull().default(""),
    /** What the agent is doing right now, in one line. */
    step: text("step").notNull().default(""),
    /**
     * running | paused | waiting | handed_over | done | failed | stopped |
     * taken_over | lost. `waiting` and `handed_over` are open runs that
     * stopped on purpose, and the lease leaves both alone.
     */
    status: text("status").notNull().default("running"),
    /**
     * What a person asked for: pause, resume or stop. The agent reads it in the
     * answer to its next write and obeys. Nothing here forces it.
     */
    control: text("control"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    /** The last report. It moves only when the agent says the work moved. */
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * The last sign of life, which is not the last report. A beat says the
     * process is alive and nothing else. The two are kept apart on purpose: a
     * timer must never be able to paint progress that nobody made.
     */
    beatAt: timestamp("beat_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * When the next report is due, when the last one said how long it would
     * be. Null is the ordinary lease, which is what almost every run holds.
     * Only a report writes this column, and the next report clears it again,
     * so a long step is stretched once and never for ever.
     */
    reportDueAt: timestamp("report_due_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /**
     * When the run began to wait on its question. Only a report that moves a
     * run into `waiting` writes it, so asking again after an answer is a new
     * ask with a new moment. Null for a run that never asked.
     */
    askedAt: timestamp("asked_at", { withTimezone: true }),
    /**
     * When the ask was taken for its one email. Set before the send, so a
     * second read can never take the same ask again.
     */
    askMailedAt: timestamp("ask_mailed_at", { withTimezone: true }),
  },
  (t) => [
    index("agent_runs_task_idx").on(t.taskId),
    // Removing an agent asks whether it has an open run.
    index("agent_runs_agent_idx").on(t.agentId),
    // The read path asks for the asks that may be due on every board read.
    index("agent_runs_ask_due_idx")
      .on(t.askedAt)
      .where(sql`${t.endedAt} is null and ${t.status} = 'waiting' and ${t.askMailedAt} is null`),
    index("agent_runs_project_idx").on(t.projectId),
    /* The lease look, the board's open runs, the parts' open runs and the
       open-run counts of Home and the sidebar ask a project for its open
       runs on every read. A project's history is nearly all closed runs. */
    index("agent_runs_open_project_idx")
      .on(t.projectId)
      .where(sql`${t.endedAt} is null`),
    // The board's stopped-run read starts from a project's lost runs.
    index("agent_runs_lost_project_idx")
      .on(t.projectId)
      .where(sql`${t.status} = 'lost'`),
    // One task holds one open run. A second start has to wait or take over.
    uniqueIndex("agent_runs_open_task_key")
      .on(t.taskId)
      .where(sql`${t.endedAt} is null`),
  ],
);

export const agentRunSteps = pgTable(
  "agent_run_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    /** todo | active | done */
    state: text("state").notNull().default("todo"),
    index: integer("index").notNull(),
  },
  (t) => [index("agent_run_steps_run_idx").on(t.runId)],
);

export const agentRunLog = pgTable(
  "agent_run_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The tail of one run's log, and the newest line of each open run, both
    // read this table by run and newest first: the newest line is a lateral
    // `limit 1` per run, so it touches about one row of each. Without the
    // second column the newest line of a busy run is a sort of everything that
    // run ever said.
    index("agent_run_log_run_time_idx").on(t.runId, desc(t.createdAt)),
  ],
);

/* ------------------------------------------------------------------ */
/* A way back into an account                                          */
/* ------------------------------------------------------------------ */

/**
 * One link that sets one password. The person who vouches for you is the
 * owner of a project you are in: they make the link, the server emails it when
 * mail is on, and the page shows it to copy either way.
 *
 * The plain token is shown once and never stored, exactly as an agent token
 * is: only its SHA-256 digest is kept. A row is read afresh and never cleaned
 * up, so a link that is spent, old or superseded stays here until it expires
 * and the reader is the one that calls it dead.
 */
export const passwordResets = pgTable(
  "password_resets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hash: text("hash").notNull(),
    /** The owner who made it. Null once that account is gone. */
    madeBy: uuid("made_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** When somebody set a password with it. A link works once. */
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("password_resets_hash_key").on(t.hash),
    index("password_resets_user_idx").on(t.userId),
  ],
);

/* ------------------------------------------------------------------ */
/* Webhooks                                                            */
/* ------------------------------------------------------------------ */

/**
 * A call out of the board, for a service that cannot hold a socket open.
 *
 * It rings the same doorbell the stream rings: that something changed and
 * where, never what. The receiver then reads the feed, exactly as an agent
 * on the stream does.
 *
 * The secret is stored whole, unlike an agent token, because the server signs
 * every body with it. It is still shown once: the page keeps a prefix so a
 * person can tell two apart, and the only way to see another is to roll it.
 */
export const webhooks = pgTable(
  "webhooks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    /** The HMAC key. Whole, because the signature is made from it. */
    secret: text("secret").notNull(),
    /** Enough of the secret to tell two of them apart in the list. */
    prefix: text("prefix").notNull(),
    /**
     * The feed words that ring it, as a list of strings. An empty list means
     * every kind, and it is read afresh like a filter: a word nobody knows is
     * thrown away on the way out rather than cleaned up in the table.
     */
    kinds: jsonb("kinds").notNull().default([]),
    /** Off keeps the row and rings nothing. */
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("webhooks_project_idx").on(t.projectId)],
);

/**
 * One attempt to ring one webhook, and the record of how it went.
 *
 * The body is kept as it was built, so a retry sends the same bytes the first
 * try did and a receiver that skips a delivery it has seen can do so by its
 * id. `nextTryAt` is when the sender should pick it up; null means there is
 * nothing more to do, either because it was taken or because the tries ran out.
 */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    webhookId: uuid("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    /** The doorbell, as it will be sent and signed. */
    body: jsonb("body").notNull(),
    tries: integer("tries").notNull().default(0),
    /** When the sender should try. Null when it is over, either way. */
    nextTryAt: timestamp("next_try_at", { withTimezone: true }),
    /** The HTTP code of the last try, or null if nothing answered. */
    code: integer("code"),
    /** Why the last try failed, in one line. Null while it has not. */
    error: text("error"),
    /** When the receiver took it. Null until it does. */
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The page reads the newest delivery of one webhook, and the sweep reads
    // the oldest. Both walk this index.
    index("webhook_deliveries_hook_time_idx").on(t.webhookId, desc(t.createdAt)),
    // The sender asks one question: what is due now. A partial index keeps
    // every finished delivery out of it for good.
    index("webhook_deliveries_due_idx")
      .on(t.nextTryAt)
      .where(sql`${t.nextTryAt} is not null`),
  ],
);

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

/**
 * One person's list of tasks from several projects. It is theirs alone: no
 * project knows about it, and an agent has none, as it has no lens.
 */
export const lists = pgTable(
  "lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: text("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lists_user_idx").on(t.userId)],
);

/**
 * One project and the rules that pick its tasks for a list. The rules are a
 * view's `{ rules: FilterRule[] }`, read through `readFilters` against the
 * project on every read, so nothing cleans them up. A source whose project
 * the person left stays, and brings nothing until they rejoin.
 */
export const listSources = pgTable(
  "list_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    filters: jsonb("filters").notNull().default({ rules: [] }),
    position: text("position").notNull(),
  },
  (t) => [index("list_sources_list_idx").on(t.listId)],
);

/* ------------------------------------------------------------------ */
/* Charts                                                              */
/* ------------------------------------------------------------------ */

/**
 * One person's chart on Home: how many tasks entered a column a day, summed
 * over its sources. It is a name-less list of sources, as a list is.
 */
export const charts = pgTable(
  "charts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    position: text("position").notNull(),
  },
  (t) => [index("charts_user_idx").on(t.userId)],
);

/**
 * One option of one select in one project, counted by a chart. The property
 * and the option carry no foreign key on purpose: a source whose option is
 * gone counts nothing, and nothing deletes it, as a filter rule.
 */
export const chartSources = pgTable(
  "chart_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chartId: uuid("chart_id")
      .notNull()
      .references(() => charts.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id").notNull(),
    optionId: uuid("option_id").notNull(),
    position: text("position").notNull(),
  },
  (t) => [index("chart_sources_chart_idx").on(t.chartId)],
);
