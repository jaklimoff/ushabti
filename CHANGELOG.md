# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
the numbers follow [semantic versioning](https://semver.org/spec/v2.0.0.html).

While the major number is 0, a minor bump may break something. From 1.0.0 the
usual promise applies: a patch fixes, a minor adds, a major breaks.

## Unreleased

## 0.93.0 — 2027-01-01

- An agent now learns that its copy of the skill is not the one the board serves. Every answer of the board names its `board.mjs` in the header `X-Ushabti-Skill`, and a copy that is another one prints one line on stderr with the command to run. `board.mjs watch` says it again when the board changes while it runs. There is no line inside a run or under `CI`. With `USHABTI_AUTO_UPDATE=1` a command brings both files up to date by itself once its work is done. An old copy cannot say any of this: run `node board.mjs update` once by hand in each project to get it.

## 0.92.0 — 2027-01-01

- An agent keeps working while the board restarts for a release. In those seconds the proxy in front answers 502 or 503 in its own words, and `board.mjs` used to give up on the first one. A read, and a write that carries the words it replaces, now ask again for about 30 seconds and go on; any other write still fails at once, so nothing is written twice. `board.mjs watch` tries a claim and the wake of an answer again, so a mention is no longer lost to a release. A login page still fails at once. Run `node board.mjs update` to get it.
- The [self-hosting guide](https://ushabti.dev/start/self-host/#the-gap-in-an-update) says why an update stops the board for some seconds, and how to keep that short.

## 0.91.0 — 2027-01-01

- The image is built on a newer build of its Node 24 base image. Nothing changes on the board.

## 0.90.0 — 2026-12-31

- A task with many parts keeps its description in reach. The panel lists the open parts first, eight at a time, and Show all brings the rest; the done ones fold behind their count, such as "12 done", and a press opens them. Blocks does the same. Thank you, [@jay23606](https://github.com/jay23606).

## 0.89.0 — 2026-12-30

- A server without a bucket takes screen recordings too. Files in a folder can now be MP4, WebM and MOV video by default, as in a bucket: drop a recording on a task, press play, and press anywhere on its bar to go there, in Safari too. `GET /api/attachments/{id}` answers one range with `206`. An upload into the folder may take up to an hour; it was cut off after five minutes. A file is still at most 8 MiB there. To take 50 MiB, change your proxy first: the self-hosting guide's Caddy and nginx examples now allow 50 MiB on the route for a file's bytes and 10 MB everywhere else, and a copy you made earlier stops at 10 MB. Then set `ATTACHMENT_MAX_BYTES=52428800`. When a proxy refuses a file for its size, the line under the box says "The server in front of the board does not take a file this large."
- A new server takes a screenshot with nothing to set up. Files can live in a folder on the server, named by `FILES_DIR`, and `docker-compose.prod.yml` now sets it to a volume of its own: paste a picture into a task and it is there. The folder takes files up to 8 MiB; `ATTACHMENT_MAX_BYTES` and `ATTACHMENT_MIMES` change both. A server with `S3_BUCKET` and its keys goes on as before and ignores the folder. To get it on a server you already run, download the compose file again, or add both `FILES_DIR` and a volume for it to yours: without the volume the files go with the container. Back up the `files-data` volume with the database, as the self-hosting guide shows. An empty `FILES_DIR=` in `.env` keeps files off. While they are off, Settings → Project says what to set, under Files, and the routes answer "Attachments are off, because this server has no place for files."
- Uploads are ready for a file store that is not a bucket. `uploadUrl` in the answer of `POST /api/tasks/{taskId}/attachments` can now be a path on the board, to be sent with the caller's own token; with S3 set it stays the signed URL, and nothing else changes. `board.mjs attach` takes both, and never sends the token to an address that names a host: run `node board.mjs update` to get it. When the board itself refuses the bytes of a file, the line under the box says why. The messages about an upload now say "the file store" where they said "the bucket".
- Seven small faults on the board and in Settings are gone. "Add a description…" is drawn whole; the tops of its letters were cut. The values in the filter box wear the icon of their option, as the column heads do. New project asks "Start with" only when you have a project whose setup it can copy, and Default set then says what it holds. The first Tab on a signed-in page shows Skip to content, which goes past the sidebar and the bars, on a board to the cursor card. A link inside a sentence in Settings is underlined. The card editor in Settings → Card keeps its lower corners, and after an import Open the board is the main button. An agent that does not listen reads "Not listening" in Settings → People; it read "Silent", even with a run in hand.
- The production compose file keeps at most 50 MB of log for each service, so Docker's log can no longer fill the disk: download the file again, or copy its `logging` lines, to get it. The image is about 19 MB smaller, `/_next/image` answers 404, no answer carries `X-Powered-By`, and a run report with an unknown status lists only the words an agent may send.
- Five small faults are gone. The sidebar no longer misses a new list when another project changes at the same moment. A task that was removed while its panel was open, and then restored, no longer opens its panel by itself. A webhook that could not be deleted keeps its one-time secret on screen. A container stopped while it waits to migrate the database leaves at once instead of waiting out its grace period. A page with the folded sidebar no longer throws a React error when a project's age changes as the page loads.
- A filter on a Tasks property or on Parent names its task in Settings → Views and where you edit or make a list. It read "a deleted task" for almost any task. In a list, + Rule now offers these filters too, and the picker finds every task of the project, archived ones too. `GET /api/projects/{projectId}/tasks/names` answers the key and title of each.
- A board, a task and the Inbox open a little faster: each waits for fewer trips to the database, which counts most when the database is not on the same machine.
- A question an agent waits on you for now stands on top of the Inbox, under Waiting for you, the longest wait first, however much came after it. The chips, the project and who acted do not hide it, and once it is answered it takes its own place in the list. `GET /api/inbox` answers these rows as `waiting`, and they are no longer in `rows`: a script that looks for `waitingSince` in `rows` must read `waiting`. On a phone a row of the Inbox now shows the title of its task: the project is a coloured dot, and why you hear of it and Unfollow are left out, since the task's own menu has Unfollow. The project box lines up with the other filters.
- The card you open stays in view beside its panel. A card on the right of the board used to disappear under the panel it opened; now the board scrolls sideways just far enough for it, however wide you made the panel, whether you press the card, find it by search or follow a link. A card that is clear already moves nothing, and closing the panel leaves the board where it is.
- A new board says how to start. The box on it now reads "Each column is an option of Status. Every field on a task is yours to change in Settings.", and has three steps: Add a task, Invite a teammate and Connect an agent. Only the owner and admins see the last two. It goes with the first task; for an owner or an admin who is alone on the board it stays until five tasks were ever made, except on a phone. The board answer of the API carries that number as `project.tasksMade`.
- Empty agent rules in Settings → People offer Use a starting text: five short rules to change to how your team works. It is there while the main board has Todo, In Progress and Ready, and it saves when you leave the box.
- The example in the agent skill sets Status to Ready, which a new project has, and no longer to In review, which the client refused.
- The rate limit now counts one IPv6 network, a /64, as one address. One cheap server with many IPv6 addresses could pass the ten tries on wrong passwords, sign-ups, agent tokens, reset links and mail, and lock an owner out of sign-in alone. An IPv4 address still counts alone, and it is the same caller when a proxy writes it as `::ffff:203.0.113.5` or with a port.

## 0.88.0 — 2026-12-27

- One press on Comments, Activity or Agent, or on the agent's line in the head, now brings its content into view however long the task's description is. On a phone the panel could stop short, with the tabs on screen and nothing under them. Scroll, press or type on the way and the panel stops there.
- An answer goes on with the work that asked the question, whichever watcher of the agent hears it. `board.mjs watch` now gives a reply the goal of the run that asked, with or without `--goal`, so an agent that asked while it refined a task goes on refining and does not start to build it. Only a run with an empty goal gives "go on with the task, using the answer". A run claimed again after a restart keeps that goal. With `--state`, an answer also survives a second stop before its new run is claimed; it used to be lost with no word. Run `node board.mjs update` to get it.
- An answer to an agent is no longer lost when `board.mjs watch --state` is stopped just as it wakes the run that asked. The stop closed that run, and the next start found it over and dropped the answer with no word. The next start now claims a new run with the same goal and starts one session, unless somebody else had a run on the task since. Run `node board.mjs update` to get it.

## 0.87.0 — 2026-12-27

- An import from Trello or GitHub now puts its new columns before your done ones, in the file's order, so the work no longer arrives to the right of Done. Which columns are done comes from the project's Done when; with none, new columns go to the end as before. A name now meets an option without case, spaces and hyphens, so a list called To Do lands in Todo; an option of exactly that name still wins, and "Release 1-1" stays apart from "Release 11".
- A board on a phone now opens on the first column you have not folded, so a new board opens on Backlog rather than on an empty Later. On a phone, Archived, Changelog and Settings are in the menu under your picture, under the project's name, and Find a task takes the room they left in the top bar, so it reads whole beside "1 for you". Where there is no hover, the search draws no key hints: no `/`, no `esc` and no move, open and close keys in the palette's foot.
- Comments, Activity and Agent stay on screen in an open task, however long its description is. Until you scroll down to them, the tabs wait at the bottom edge of the panel, and a press on one there scrolls to its content. A short task looks as before.
- A person can now steer an agent at work with a plain comment: the agent reads it at its next report. The answer to `PATCH /api/runs/{runId}` carries `said`, the comments people wrote on the task since the run's last report, oldest first, and `saidMore`, the number of older ones left out. Only a person's comments count, each comes once, at most the ten newest, each cut at 2,000 characters. A beat and `GET /api/runs/{runId}` carry none. `board.mjs step`, `pause`, `ask` and `finish` print them, and `watch` no longer starts a second session for a mention that a report already handed over. A client that reads only `run` and `control` works as before.
- The first command on the website now starts a board you can keep. The hero shows `docker compose -f docker-compose.prod.yml up -d`, and Copy takes the README's four lines, which work in an empty folder; the page used to start the development setup from a clone. The run section says that Safari does not stay signed in over plain http, and links to the proxy and to the demo data.
- Whoever runs the server can now let anybody back in who forgot a password, a sole owner on a server without mail included: `docker compose -f docker-compose.prod.yml exec app node scripts/reset-password.mjs ada@example.com` prints a reset link that works once, for 24 hours. Forgot password on a board without mail points to it, and the people guide explains it under "From the server".
- The nginx example in the self-hosting guide now serves HTTP/2, so a seventh open tab no longer hangs. If you copied the old block, change `listen 443 ssl;` to `listen 443 ssl http2;`. On nginx 1.25.1 and later, `listen 443 ssl;` with `http2 on;` does the same with no warning.
- You can open as many board tabs as you like. A seventh tab on a board served over plain `http` used to hang, and every open tab stopped with it, because a browser holds only six connections to one address and each tab kept one. A tab in the background now lets its live connection go after ten seconds, and a tab opened in the background opens none until you look at it; when you come back it reads the board once and is live again. A face on a task now means somebody is looking: it goes when their tab has been in the background for ten seconds.
- The API refuses a wrong body instead of answering yes and erasing data. A value write, one task or many, with no `value` key is now `400 Say the value as "value". Send null to clear it.`: a script that left `value` out to clear a value must now send `"value": null`. A view's or a list source's `filters` that is not `{ "rules": [ … ] }`, a bare list or `null` included, is refused and keeps the rules; `{ "rules": [] }` still clears them. `isDefault`, `done`, `showOnCard` and `atTop` take only `true` or `false`, so the text `"false"` no longer ticks an item or makes a view the main one. A refused request writes nothing.
- A press on a Status, a Priority, a person, a sprint, a release or a date in a list opens its choices right under that cell, and a pick changes that one task without opening it. A date opens ready to type. Labels, checkboxes, text, numbers, links and the title still open the task, and with a mouse the cells that change in place wear a soft ground on hover. Escape closes only the box, a drag from a cell still moves the row, and a value that would hide others asks first, as in the panel.
- Every way to an agent's question now opens the task on the question with the focus in the comment box, and the box in view: a pick in N for you, the amber strip in the panel head, the email, a waiting row of the Inbox and a row marked Waiting for you on Home or a list. The strip in the head shows the whole question, up to eight lines, and the card, the strip and N for you show it in plain words, with no Markdown marks.
- `board.mjs watch` no longer drops a mention or an assignment that comes while the agent is working on that task. It keeps it, says so in the terminal, and wakes the agent once more when the run ends. A Stop or a Take over lets go of what was written before it, and a question lets the answer wake the agent instead. With `--state`, the file now also keeps the jobs that wait and the ones that run, so a restart, even after a `kill -9`, takes them up again; without it, a stop names the work it leaves undone. A start with `--on assigned` names the tasks that name the agent and that nobody works on.
- The default job of `board.mjs watch` now follows the event: an assigned task is done and a mention is answered, and only a created task is refined. A watch without `--goal` no longer refines an assigned task, and the run on the card says the same job as the prompt. A run that waited for an answer keeps the goal it was claimed with, so the answer goes on with the work that asked. A script or a service that starts `watch` without `--goal` and relied on the refine must now pass it: `--goal "refine the task so that a developer or an agent can start it, and give it a title that says what it is"`. A `--goal` that is given works as before, and nothing changes for a program that calls the API and does not use `watch`. Connect now says to start the watcher in the folder it should work in, and shows a second command whose agent can edit files and run git. An agent that has no tool to change a file asks a person instead of finishing as done.
- An admin who lost an invite link makes a new one with New link on that person's row in Settings → People. The old link stops working, the new one works for 7 days, and whoever pressed becomes its sender. With mail on it is emailed too. A link made on localhost or 127.0.0.1 now says that it opens only on that computer, and links to how to give the board an address the team can reach.
- An invite link opens on making an account, so a new teammate types a name and a password and is in. It opens the same way for an email that has an account; that person presses Sign in instead, which keeps the typed password. When the email has an account, the error under it offers Sign in instead, in focus, so Enter goes on and the same link still joins.
- A quick second edit of a task is the one that is saved. Two quick picks of one value, or a drag and a pick, used to leave the server on the first while the card showed the second. An edit made just before the tab closes is still sent. A checklist tick or a comment followed at once by a close, or by another task, reaches the card's counts. A board with a run a few seconds old no longer draws its cards twice as it loads.
- A big board or list opened from a link answers the first click as soon as it is drawn. A board of 500 tasks whose options wear icons used to stay frozen for a second or more after it looked ready, and a list of 1,000 for half a minute. The icons now come with the board's first load.

## 0.86.0 — 2026-12-23

- The public changelog, Account, the project list and the list forms open faster on a slow connection: they no longer load the board's code. The public changelog loads about half the code it did. The browser gets the version and nothing else of `package.json`.
- The invites somebody sent stop working when they are removed, when they leave, and when an admin is made a member, so a removed admin can no longer come back through a link they made before. Handing the project over keeps the old owner's invites. The question before a removal or a leave says how many open invites will stop. An invite sent while its sender is being removed is refused or ended with them. The board's `invites` name their sender as `invitedBy`.
- Settings, Home and Account no longer lose a press or a typed word. The buttons of a new chart have their gap back, and a chart its grey line. The same export file can be picked twice in a row, and the import preview says how many long texts it cuts; the "Assigned on Trello to" line always stays. Two quick presses on webhook kinds or on "Show only when" are both saved. A refused new property keeps its name and options, and an empty name says what is missing. After failed picks, Account shows the colour and face that were saved. The invite page warns about plain http as sign-in does. The place picker of a card reads in the sans and brighter. "Sprint 01" is followed by "Sprint 02".
- A part drawn under an open parent in a list can be picked with `x`, its box and Shift, also when the filter hides it, and the bar counts it. Folding the parent lets go of the picks inside it. A jump to another view closes the Filter and Sort panels, so the next tick no longer changes a rule of the new view. The Enter that ends a word in a Japanese or Chinese keyboard no longer sends a box. The composer names and sends only the values a new task keeps, so it no longer says "sets Severity High" for a Severity its type hides. A cut Text value on a card ends in "…" and its tooltip holds all of it. With no edge row, the task panel takes the first colour the card draws.
- Archive and Ship take exactly the cards their question counted. Archiving the column of somebody who left the project archives their cards, where it used to refuse. Archiving No release or No sprint also takes the cards of a shipped one, as the board draws them there. A task reopened while a ship waits for it stays on the board.
- The pages off the board keep up without a reload. Settings → People shows an agent as listening for as long as it holds the stream, and one that starts or stops within about a minute. A list's page follows its projects as Home does. The Inbox reads once for a burst of changes and nothing while its tab is hidden, and once when it is shown again. On Home a change reads the projects once, not twice.
- The Inbox shows what a comment says around a block of code, and no longer the code: a block of any length, closed or not, is left out, and a mention of you after it is the line shown. A name is read whole in any alphabet, on the page, on the server and in `board.mjs watch`, so `@Яна` no longer names Ян and `@Anné` no longer names Ann. An inflected name such as `@Ивану` no longer names Иван.
- Ten wrong passwords from one address are the limit even when they are all sent at once: a try is counted before the password is checked, and given back when it was right, so people signing in right at the same moment from one office still all get in. The same holds for a change of password. A sign-in or a new personal token that crossed a change of password is refused, so the old password opens nothing after the change. Two changes sent at once with the same password no longer both win: the second answers 409. A webhook refused for a private address names its host and no longer the address the host resolves to; the server log keeps the address.
- A request with an odd value answers with a plain 400 instead of a server error: a moment outside the years 0001 to 9999, an image that claims a side larger than any image, a list preview with too many rules, a step index past a plan, a webhook kind nobody knows, and a move after a row that is not in the list. A number property refuses a blank, a boolean and a list. An activity `limit` such as 10.5 is cut to a whole number. An id in a path works in upper case everywhere, so shipping or deleting an option named that way changes its tasks too. Text cut at a limit never ends in half an emoji, and a comment full of unclosed `**` no longer slows the Inbox.
- A webhook delivery goes out once at a time, also with several servers, and a try whose answer could not be saved is no longer sent again at once. A try whose server stopped while it sent is tried again after ten minutes. Each server looks for due webhook retries and for the email about an agent's unanswered question about once a minute, so both go out with no board open.
- A box in Settings shows what is saved now. A name, a key, a time zone or the agent rules changed in another tab show at once in a box nobody typed in, and walking through such a box writes nothing, so an old tab no longer puts back a view's or a property's old name. Agent rules saved from an old text are refused, and both texts stay on screen with **Keep mine** and **Take theirs**. The project key asks before it renames tasks only when somebody typed a new one, and a name the server refuses no longer stays in its box. The project PATCH takes an optional `baseAgentRules`.
- `board.mjs watch` no longer drops an answer, a mention or an assignment. An answer sent while the asking session is still ending starts the reply, a claim the board answers 503 or never answers is tried again, and a line whose task could not be read is tried again, also after a restart with `--state`. A watcher stopped while it claims starts no session and closes the run as lost. `step`, `finish`, `beat`, `ask` and `pause` exit 9 when another agent took the task, and `set` refuses a word a checkbox cannot read instead of unticking it.
- Words typed in a box are saved when Back, Forward or another task takes the box away: a press on a card's parent line, a chip, search or a link. A property name in Settings left with Back is saved too. A box closed with Escape still saves nothing, and a checklist item that was never added is not added. A task made by leaving the composer no longer opens over the card that was pressed, and a closed task panel no longer shuts the next one.
- A title, a description or a checklist item whose save fails, as during a deploy, keeps its words on screen with **Try again**, which sends them as they were typed. A comment edit that fails opens again with its words, and words typed while a comment is on its way stay in the box.
- Home opens for every time zone Settings offers. A project set to an old name such as Europe/Kiev or Asia/Calcutta no longer takes Home down for its members, and a project set to an offset such as +05:30 draws its bars and charts on the right day.
- A stopping server closes its database connections once its streams have said goodbye, and leaves at once instead of waiting out its five seconds. A board or Home stream that fails as it starts, or whose browser went away, ends and leaves nothing running behind it. A connection to the database that died in silence is noticed and made again within about two minutes, and `/api/health` says it does not listen until then.

## 0.85.0 — 2026-12-19

- The README fits Docker Hub's page again, so the image's page shows it to the end. Using a database you already have and the files on a task moved to `docs/self-host.md`.
- Signing in after your session ran out on the Inbox, Account, Projects, a list, the archive, the changelog or a project's settings brings you back to that page instead of Home.
- Escape closes only the innermost thing that is open. A dropdown inside the selection bar's menu closes on its own and leaves the menu open, and a second Escape closes the menu.
- `board.mjs watch` left running for days no longer hangs on a request the board never answers: each request gives up after a minute, and a read is asked once more. Its state file is written whole or not at all, and a saved cursor that is not a moment is dropped with a warning instead of failing every pass.
- Save for everyone, pressed right after a filter change, now saves the filters on screen once. A change still on its way used to put the saved filters back into your own.

## 0.84.0 — 2026-12-19

- A pending invite in Settings → People now wears a solid grey avatar, with initials as easy to read as a member's. Its circle used to be see-through, with white letters floating on the page.
- An image of another site in a description or a comment becomes a link only when its address is http or https. Any other address, such as `data:`, is drawn as the image's alt text, or as its address in plain words.
- Shipping a sprint whose name ends in a very long number now makes the next one with that number plus one. When no next name fits, the ship still finishes and makes no new sprint, instead of hanging.
- An option, person or task id sent in upper case now lands on that option, person or task, instead of leaving the task under No value. Ids already stored in upper case are lower-cased by a migration.
- Opening another task while a checklist item is being added or edited no longer carries the draft or the open item to the new task, so nothing is posted to the wrong one. Its past runs and the comment box start fresh too.
- Escape on a question in the task panel puts the question away and keeps the panel open, so an edit in progress is not lost.
- An agent can be removed from a project while it works on a task in another project, or on a task here that was deleted. A run on a deleted task ends with the remove. A run on a task here that still stands still refuses it.
- Turn releases off and Turn sprints off now count every task in the project that holds one, archived ones too, instead of the few Settings previews. The number appears once the count arrives.

## 0.83.0 — 2026-12-16

- A task key in a description, a comment or the search pane reads as a chip with the task's title and its card's colour, so you see what it is without opening it. A task that is over is struck through, and an archived one says so. On the line you are typing in, the key stays plain.
- A link in the description or a comment can be changed: resting the mouse on it, or tapping it on a phone, shows Open and Edit, and Edit puts the caret in its address. A plain click still opens it.
- The agent guide lives in one place, the website. **How agents work** in Settings, the README and the skill open it there, and `docs/agents.md` in the repository is now a short page of links to each part, the headers file setting too.
- An import that the server never answers now fails after two minutes and says so, instead of holding the board still until the page is reloaded.

## 0.82.0 — 2026-12-15

- A board with a long archive opens faster: its first page carries only the archived tasks it shows, and the rest arrive a moment later for search.
- A timeline of a few hundred tasks keeps up with the pointer: a hover or a drag draws only the row under it, not every row.
- The Archived page and a tall column scroll smoothly at thousands of tasks: a row or card off screen is skipped until it comes near, and Find in page still finds it. A change on the board no longer draws every archived row again.
- A board is ready sooner on a slow connection: search, the bar for picked cards and the Filter and Sort panels load after the board, and each still opens on the first press.

## 0.81.0 — 2026-12-14

- A release no longer moves the `:0` image tag, because in 0.x a minor release may break: pin `x.y.z` or `x.y`. The image names its Node base by digest, so two builds of one commit are the same.
- Search stays instant on a project with thousands of tasks: each key shows at once, a task's words are read once rather than on every key, and a closed search does no work when the board changes.
- The sign-in page and Home load faster: they no longer wait on the board's stylesheet, which they never draw.
- A large board pauses less: a change draws the columns once, the sidebar's clock no longer draws the board while an agent works, and a new or deleted task draws only its own card.
- An open task with a long thread of comments stays quick while the team works elsewhere: somebody opening another task, or a change to another task, no longer draws its comments, its activity or its description again.

## 0.80.0 — 2026-12-13

- A mention chip leaves more room after the name, so the last letter no longer presses against its round end.
- The read-mode lock sits by the word Description, with a quiet Read mode beside it while it is on. A press on the locked words answers with a strip above them and an **Edit** button.

## 0.79.0 — 2026-12-13

### Added

- A lock in the description's head turns on read mode: the description reads
  as the page draws it, a link in it opens, and a stray click or key changes
  nothing. It holds on every task until the tab closes.

### Fixed

- The face in a mention chip sits in the middle of its pill, level with the
  name, in a comment, the description and a card. It used to hang low.

## 0.78.0 — 2026-12-13

### Added

- A double click on a view's pill renames it, in the same box **⋯ → Rename**
  opens. On another view's pill it opens that view first.
- A board's columns can be made wider or narrower with **Column width** in
  the Layout drawer, from 240 to 400 pixels. The width is yours and kept per
  board, so nobody else's board changes. **Reset my width** puts 272 back.

### Changed

- A board's Card drawer is now the Layout drawer. It says who sees the card,
  the Drawing and Rows switch sits in the Card heading, and the sample card
  stays in view while you scroll the drawing.

### Fixed

- A crash on a reset or an invite page no longer writes the link's token
  into the server log. The log names the page as `/reset/…` or `/invite/…`,
  so whoever reads it cannot open the account or join the project.
- The server stops reading a request body at a fixed size: 1 MiB for a JSON
  body and 5 MB for an import, answered 413, even when the request does not
  say its length. Before, anybody could send sign-in a body of any size and
  the server held all of it.
- A filled chip stays readable while the card editor lights another chip.
  It steps back onto the plain chip ground, as the other chips do.
- Text on the board loads no image from another site. Such an image shows
  as a link to it, so opening a task tells no stranger who read it. A task
  key link or a mention chip written by hand in the text is plain text or a
  plain link now, and cannot open a stranger's page dressed as a task.

### Security

- The demo seed refuses to run with `NODE_ENV=production`, and on a database
  that holds accounts other than the demo's, unless it is given `--anyway`.
- `.env.example` no longer sets `POSTGRES_PASSWORD=change-me`, so a copy of it
  makes `docker-compose.prod.yml` stop and ask for a password.

## 0.77.0 — 2026-12-13

### Changed

- **The quick start runs the shipped image, not the dev server.** The README and the site's _Run it_ page start with one downloaded `docker-compose.prod.yml`, a password and `docker compose -f docker-compose.prod.yml up -d`, with no clone. They say that plain `http` keeps you signed in only at `localhost` in Chrome and Firefox. The development compose now comes under _Work on Ushabti_, marked as not for keeping data, and holds the demo seed.
- **An open archived task no longer draws its whole panel every second.** Only the words saying when it was archived move, and they and the panel's "changed … ago" are read every 15 seconds, since they read in minutes.
- **A board read no longer carries the id of every archived task under every release.** The board answer's `archivedUnder` keeps `firstAt` and `count` and drops `taskIds`. A roadmap bar's panel asks the new `GET /api/options/{optionId}/archived` when it opens, and lists the archived tasks under the live ones once it answers.
- **An agent's watcher reads less on every ring.** A view's queue no longer reads the archive or the stopped runs, which it never used, and the watcher sends back the archived stamp of its last board read, so a long archive is not sent again while it has not changed. Run `node board.mjs update` to get it.
- **The agent docs say what a woken agent obeys.** A new section, _What the agent will obey_, says that any member's words steer the agent, that `Bash(node:*)` is code execution, and that the watcher belongs in a container or a throwaway account with trusted members. It says to start the watcher in the repository and which tools to add for code changes. The Connect panel points to it, and `SECURITY.md` lists it as a known limit.

### Fixed

- **Signing in over plain http says why the sign-in does not stay.** A production board sets its session cookie Secure, which a browser drops on http anywhere but localhost, so a sign-in at a LAN address or a bare server landed back on the form with nothing said. The sign-in and sign-up forms now say to open the board over https. Over https, on localhost and on the development server they say nothing.
- **Backup and restore read the same in the README and the self-host guide.** Both dump with `pg_dump -Fc` through `exec -T` to a dated `.dump` file and restore it with `pg_restore`. The guide now has the steps to restore onto the live database, which the README points to for the way back from an upgrade.
- **A caller can no longer dodge the rate limit by naming its own address.** The address is now read from the right of `X-Forwarded-For`, the value your proxy wrote, so a proxy that appends to the header, as nginx's `$proxy_add_x_forwarded_for` does, no longer lets every request carry a fresh address and ten fresh tries. With a proxy that replaces the header nothing changes. The new `USHABTI_TRUSTED_PROXIES` says how many proxies write the header, 1 unless set. The self-host guide now has a whole Caddyfile and nginx block to copy.
- **A stranger guessing a password from one or two addresses can no longer lock its owner out.** Sign-in still refuses an address after ten wrong passwords, but an email only after thirty, so the owner signs in from an address of their own while somebody guesses elsewhere. A guesser with three or more addresses can still keep the account shut for ten minutes at a time.
- **A board with a listening agent no longer draws every card again on each read.** The agent's stream moves its listening moment every 25 seconds, and the next read drew every card, row and open comment again for it. Now only the listening sign and the mention list read it.

## 0.76.0 — 2026-12-10

### Changed

- **The search palette reads as one calm list.** Every row is the same height and runs edge to edge, with its mark in one narrow column on the left, and a thin rule parts the headings. A task leads with a square in its card's colour, and under _Opened lately_ says when you opened it: _now_, _5m_, _3h_, _2d_. A view says only its name, and the main view carries a small _main_ tag. The Inbox shows its new lines as a badge, and New task no longer shows an `n` it could not use. The highlighted row has an accent edge.
- **The search pane previews a view and a page, not only a task.** On a view the pane says its kind, the property its columns follow, its filters and its sort, and draws a board's first four columns small, with their counts and a bar per task in its card's colour. Its foot says how many tasks the view shows. A page says its one line, and the Inbox how many lines are new since you last looked. A task's pane drops the stripe along its top for a small square in its card's colour before the key.

## 0.75.0 — 2026-12-10

### Changed

- **Search opens as a palette in the middle of the board.** The box in the top bar was too small to find a task in. Press `/`, ⌘K on a Mac or Ctrl+K elsewhere, or click **Find a task**, and a palette 680 px wide opens over the board. Each hit shows its key, its title and the line it was found on, with your words marked. Escape closes it and leaves an open task open. Opened again, it holds your last words.
- **The search palette shows the task under the cursor.** On a screen wider than 900 px the palette is 940 px wide, and beside the hits a pane shows the highlighted task: its key, its title, every property that holds a value, its checklist, its comments and who made it. An archived hit shows when it was archived, the release it shipped in and the line the search found. A click on the pane opens the task.
- **The search pane shows the description, the run and the parent.** Under the values the pane draws the task's description as the page does, with your words marked, cut at the pane's foot with a fade. A task an agent is working on shows the card's line for the run under the title, and a part names its parent there by key and title.
- **The search palette jumps to views, pages and projects.** The box says "Search or jump to…". Opened with no words, it lists the last three tasks you opened in this project, the views with their kind, Inbox, Archived, Changelog and Settings, and New task. Type a name and the matching views, pages, your other projects and New task join the tasks, each under its heading. Enter opens a view as its pill does, goes to a page or a project, or opens the composer where `n` would.

## 0.74.0 — 2026-12-09

### Fixed

- **A name at the start of a card title is drawn whole.** A card that opened with an `@Name` chip cut the top of the chip and its face off. The list's title cut it too. Both now draw the chip whole, and a card without one is laid out as before.

## 0.73.0 — 2026-12-09

### Changed

- **The README and the site show the interface of today.** The board and task stills, the demo at the top of the README and the film on the site were made again, with the new task panel and its Agent tab.

### Fixed

- **Two releases shipped on one day read newest first in the changelog.** A ship keeps the day and not the moment, so releases of one day used to keep their Settings order, oldest on top. The lower one in Settings now comes first, because a new release is added below the last.
- **Self-hosting says that an archived task's files can go.** The backup section said an archived task keeps everything. It keeps its comments and its history; its files stay as long as the project's days in Settings → Project → Files.

## 0.72.0 — 2026-12-08

### Added

- **A retention change that removes files asks first, and an archived task says when its files go.** In Settings → Project → Files, days that would remove files now turn the row into a question with real numbers, as in `This removes 14 files (820 MiB) from 6 archived tasks now.` **Yes, apply** saves and removes them at once; **Put it back** leaves the rule and the files alone. A change that removes nothing saves on blur as before, and a closed tab sends only days longer than the saved ones. An archived task's panel says above its files when they go, as in `Videos on this task are removed on 7 Jan.` The count is `GET /api/projects/{id}/files/due?video=7`, and the project PATCH takes `apply: true` to sweep at once.

- **Archived tasks lose their files when the project's days are up.** About once an hour the server removes each file whose task has been archived longer than its kind's days in Settings → Project → Files. The row stays, so the description and the comments read the quiet line; the task's activity says `The file “bug-repro.mov” was removed 31 days after the archive`, the same days the file's own line gives, and nobody's Inbox rings. Putting a task back stops the clock, and archiving it again starts it from zero.

- **A project says how long archived tasks keep each kind of file.** Settings → Project → Files has a row for videos, images and other files, while attachments are on: Keep, or Delete 1 to 3650 days after the task is archived. Videos start at 30 days, images and other files at Keep. Only the owner or an admin changes it; the project PATCH takes `fileRetention`, and the board carries it.

- **A file the board removed reads as one quiet line.** In the description, a comment and the files strip it is its name and when it went, as in `▶ bug-repro.mov — removed 30 days after archive (12 Jan)`, never a broken image or a black player. Its link answers 410 Gone, and the file list carries `removedAt`.

- **A comment has a link that opens the task at it.** Hover a comment, anybody's, and press the link button in its head: the link copies. Opening it opens the task on Comments, even while an agent works, scrolls to that comment and marks it in the accent for a moment. A link to a comment that was deleted opens the task on Comments and says so. The `comment` part leaves the address when the panel closes or another task opens.

## 0.71.0 — 2026-12-08

### Changed

- **A large import or a bulk change holds the project for less time.** Who follows a task and whose Inbox a line reaches are now written in batches of 500, as the tasks of an import are, and so are the feed lines and the values a rule takes away. An import of 2,000 assigned tasks ran about 4,000 statements for its follows under the project lock; it now runs a handful. A column archive, a ship or a rule change over more than about 8,000 tasks no longer fails on the database's limit of parameters.

- **A comment holds up to 20,000 characters, as a description does.** It was 8,000, so an agent that posted its whole report as one comment stopped on a 400. An edit of a comment and an import follow the same cap.

### Added

- **An image in the description can be made smaller by dragging its corner.** Hover or focus the image and drag the corner at its bottom right: the shape stays, and the release saves the width for every reader, the page and the comments too. With the image focused, the arrows change the width, Shift moves it further, Enter saves it and Escape puts it back. The width is written as `<img src="…" alt="…" width="N">`, which GitHub and agents read as they always have; dragging past the image's own width takes the width away again.
- **A screen recording from a Mac attaches and plays in place.** A `.mov` is now one of the types a board takes by default, and it draws the same player as an `.mp4` in the description and in a comment. A video the browser cannot play says so and offers its download link instead of a black box.
- **A click on an image of a task opens it over the page.** In the description, a comment or the files strip, the image lies on a dark scrim, fitted to the window. A click or `+` and `-` zoom to 100%, where a large image pans. The arrows step through the task's images, and Escape, ✕ or a click on the dark closes it and leaves the panel open. A click with a key held on the strip still opens the file in a new tab.
- **The agent skill makes a task with its description and its parent in one command.** `new` takes `--description`, `--file` and `--parent`. `set` takes `--remove` to take one value out of a Link, a Tasks or a multi-select property, and `--add` for a multi-select. `ship --sprint` closes the current sprint, and `ship --prop` ships an option of any dated select. Run `node board.mjs update` to get it.

## 0.70.0 — 2026-12-08

### Fixed

- **A link to a task opens on a styled panel.** The panel used to show as plain text down the right edge for a moment, until the page's scripts came.
- **The GitHub step finds a key next to an underscore.** A branch such as `feat_ush-12` or `USH-12_fix` now links the pull request to USH-12. Copy the step again to get it.
- **The sample agent claims nothing on a board it cannot move.** When Status has no option to move a task to, `examples/agent.mjs` says so and stops before it opens a run.
- **An export keeps every view setting.** A timeline carries its two dates, a list says whether it nests its parts, a board names the columns it starts folded, and the project carries its agent rules. A Tasks value no longer names a deleted task.
- **An import makes nothing the edit screens refuse.** An option's name, a checklist item and a comment are cut to the lengths the app takes, an address comes in as a link only when a Link would keep it, and a GitHub project with two fields of one name no longer fails: they become one property.
- **Two containers that start together migrate once.** The second waits for the first and then finds nothing to do, so a release that only changes data is never applied twice.
- **The animations play again.** The live dots pulse, a running card's bar scans, the task panel slides in and the small fade-ins show, as they did before the move to the new CSS build. Under reduced motion they still stand still.

## 0.69.0 — 2026-12-07

### Fixed

- **Escape no longer shuts a task while it asks which words to keep.** When a title, a description, a checklist item or a comment's edit changed while you typed, Escape on the question now does nothing: the panel stays open and both texts stay until you press **Keep mine** or **Take theirs**.
- **The start pages and the data model match the repo.** The dev container page names ports 3050 and 9050 and the dev server's own scripts, the self-host page shows the image's `exec node server.js`, and the configuration page names `HOST`. A version in an example reads `x.y.z`, so it does not go stale. The data model page and its drawing show all 31 tables in groups, and a test now fails when a table of the schema is not on them.
- **An unticked box loses nothing when its rule hides it.** A checkbox that was ticked and unticked again now behaves like one nobody touched: changing the select that hides it asks nothing and writes no line in the activity. A ticked box still asks first and is named in the line.
- **Moving a card an agent holds says "You took it over" only once it worked.** A take-over that failed shows only why. The card preview of a project with no tasks draws a chip for a Tasks property, the hint under a new task's box is set in the board's own font, and a link value with too many entries is refused at once.
- **On a phone the board keeps its heading, and a crashed page keeps its bar.** The project's name is the board's heading again, beside the button that opens the sidebar rather than inside it, and a screen reader reads it where the name has no room. A page that broke on a phone shows the bar with the mark that opens the sidebar, so **Try again** is no longer the only way off.
- **A screen reader finds more of the app.** Each settings page has a main landmark. A checklist item opens for an edit on Space as on Enter, and its boxes and the column's new task box say what they are for. The open saved list is marked as the current page in the sidebar, and the user menu holds only menu items, a separator and a group.
- **The settings and people guides name every control of the account and of an agent.** The account part names your face, personal tokens and the email when an agent waits; the project page names its colour. The people guide has a part on an agent's **May** switches and one on the rules for every agent, and its list of what only an admin may do is complete. The filters guide names a sprint and "is current".
- **The docs site has a guide for the Inbox and one for the changelog.** The Inbox guide says what brings a task in, how to follow and unfollow, what counts as new and how the chips narrow it. The changelog guide says what a ship puts in it, where it is in the app, and how to make it public and private again.
- **The task panel guide covers files, history and mentions.** It says how a file is added, shown and removed, and what a server with no bucket shows; how to see what an edit of the description changed and put it back; how a picked name reads as a chip and comes out; and what each of the task menu's seven items does.
- **The skill page lists every command of `board.mjs`.** It shows the list `node board.mjs help` prints, in its order, with `--project`, `--file` and the watcher's flags. A test now fails when a command of `board.mjs` is not on the page.
- **The API pages name the fields and the routes of today.** The board, task, view queue and account answers show every field they carry, with a line on each; the value shapes list sprints, and the filter rules list `within`, "current" and the built-in words. The Inbox and following a task are documented for a personal token, and every route the web app alone calls has a row. A test now fails when a route has no mention under the API pages.
- **A list that could not be read says so, and a refused save keeps the other boxes.** The webhooks, the agents and their tokens, and your personal tokens say when their list could not be read and offer **Try again**, instead of looking empty. A token that was made keeps its secret on the screen when the list after it cannot be read. A refused project name, key or time zone puts back only that box, so what you were typing in the next one stays.
- **A quiet board still retries its webhooks and frees a dead run.** A webhook that failed is tried again on time while only an agent holds the board's stream, and a delivery queued as the sender finished is no longer left for the next change. An agent that claims a task whose run went silent past its lease gets the task at once, and the old run reads as lost, without a read of the board first.
- **A mistyped address and a few odd names get a plain answer.** A board, settings, archived or changelog page under `/p/` with something that is not a project id answers the not-found page instead of an error. A public changelog asked for more entries than the project has shipped is kept as the page of all of them, so the count in the address cannot push other projects' pages out of memory. A webhook to a private name with a trailing dot, such as `localhost.`, or to `::ffff:0:a.b.c.d`, `fec0::/10`, `100::/64` or `2001:db8::/32`, is refused when it is saved. `/skill/constructor` answers 404 as any unknown file does. Settings tell an agent with **Change structure** off that it may not change the structure.
- **A list takes each project once, and twenty at most.** Adding a project a list already has, from a second tab or a raw call, used to draw it twice; it is now refused with the sentence a new list gives. A new list or an added project past twenty is refused too, and the list editor and the new list page stop offering a project once twenty are picked.
- **The watcher's command quotes safely and always stops.** `watch --run` refuses a placeholder inside quotes, such as `"{prompt}"`, which let the shell read the board's rules, and shows the bare form; it refuses to start on Windows and names WSL. The prompt is also in `USHABTI_PROMPT`. A harness that ignores `SIGTERM` gets `SIGKILL` ten seconds later, so its slot is free again, and leaving the watcher waits for its sessions to be gone. Two answers to one question while every slot is busy start one session. Run `board.mjs update` to get it.

- **An agent's `describe` knows whose description it is.** It used to look for the last edit among the newest sixty lines of the feed, so on a busy task it refused the agent's own description, and after `unmention` it took a person's description for the agent's and wrote over it. It now reads the feed back as far as it must and asks each of its own edits what it changed: taking its name out writes nothing of its own. When the board does not say who wrote the description, it refuses and names `--replace`. Run `board.mjs update` to get it.
- **A project copied from another starts with views that work.** A copied view used to keep the people and the tasks of the source in its rules, so it showed a chip such as "Assignee is ?", could hide every task, and refused a new task. Those values are left behind now, and a rule left with nothing is dropped; "me" and "nothing yet" stay. A view whose rule names somebody who is not a member adds a task without that person, and the composer names a ticked checkbox once.
- **A deleted task is out of an agent's reach.** A read, a report or a Pause or Stop on a run of a deleted task answers 404, so the agent stops and writes no more lines for a task nobody can see; putting the task back gives the run back as it was. A blocker link from a task deleted a moment before is refused, and somebody who left and is named only on deleted tasks is no longer offered as a filter choice. An archived task still names them.
- **The agent skill refuses a word it cannot read, and writes nothing.** `set` or `new --set` with a number property and a word used to clear the value; `beat --every abc` sent a beat every millisecond for an hour; `set --remove <url>` wrote that one link over all the others; and a flag a command does not take, such as `new --description`, was dropped in silence. Each now fails with a sentence that names the word or the flag. Run `board.mjs update` to get it.
- **An emailed reset or invite link always starts with `USHABTI_URL`.** It was built from the request's forwarded host, which a proxy that passed the header on let a caller choose. Mail now goes out only when `USHABTI_URL` is set as well as mail; without it, the link is shown on the screen as with mail off. A forwarded scheme other than http or https is refused.
- **A password change signs out every session, a copy of this one too.** The browser that changed it gets a new session and stays signed in.
- **The Card and Columns buttons shut their own drawer.** A press on the button while its drawer was open shut it and opened it again. Escape with a drawer open and cards picked now puts the drawer away first and keeps the picks for the next Escape.
- **The guides say what the product does today.** They no longer describe a pill beside the task key, name the owner alone where admins may act too, or say a comment edit saves on a blur. The task menu, the Settings pages, the arrows in a nested list, the Sprint type, the **Card** page and an agent's Delete match the interface.
- **Picking another task on a timeline keeps the panel.** A press on another row, name, bar or point opens it in the same panel, and Back walks the tasks one by one. Dragging a bar or a grip leaves the panel open, and closing a task puts the focus back on its row.
- **A timeline cannot start and end on the same date property.** A view saved that way reads as having no start, and neither end's picker offers the property the other one holds.
- **A failed read no longer shuts the open task.** A timeout, a lost connection or a server error used to close the panel and take the task out of the address, with what was being typed in it. Now the panel stays: a later read that fails says so in a toast and reads again, and a first read that fails says the task could not be loaded, with **Try again**. A task that was deleted, or that you may no longer see, still closes.
- **The agent skill's `list` shows every task on a board grouped by a person or a checkbox.** It printed only the unassigned or unticked tasks before. Now it prints a group for each member who holds a task, then for each former member, then Unassigned; a checkbox board prints its ticked and not ticked tasks. A task that fits no group prints in the last one. The grouping comes from the main view when it is a board or a roadmap, else from the first one, and never from a list or a timeline. Run `board.mjs update` to get it.
- **A far-off date no longer hangs the roadmap or the timeline.** A date of a task, and a start, target or shipped day of an option, has to fall between 1900-01-01 and 2200-12-31, and a date outside it is refused with a sentence that says so. A day already stored outside the range, or brought in by an import, stays as it is: the axis reaches at most ten years each side of today and cuts a bar or a point at its edge. A sprint that follows one dated past 9999 no longer fails to close.

## 0.68.0 — 2026-12-05

### Changed

- **The fields of an open task read as words, not as a form.** No rule runs under each row, and a value has no box, ring or tinted fill until you reach for it: hover, keyboard focus or an open picker bring back its ground and its caret. A row of buttons has no tray, Estimate's XS to XL read in the sans, a chip's ✕ and a field's + show when the row is hovered, and the switch is smaller. On a touch screen the caret, the ✕ and the + always show.

## 0.67.0 — 2026-12-05

### Fixed

- **A narrow list column keeps its width when you let go of an edge.** A column whose heading and values were under 40px wide jumped to 40px the moment any column's edge was let go. Every column of a list is now drawn at least 40px wide, the width a kept column is drawn with, so letting go moves nothing.

## 0.66.0 — 2026-12-05

### Added

- **A name after @ reads as a chip with the member's face.** In a card, a list row, the panel title, the description and a comment, `@Name` of a member of the project is drawn as their face and their name, so you can see where a name with a space ends and that it will wake somebody. Your own name reads in the accent, somebody who left in grey, and a name nobody has or a name in code stays plain. In a box a chip is one character to the caret, and two Backspaces take the whole name. The stored words are still `@Name`, and a copy carries them.
- **A view's queue says who each task names and whether a run is open.** Each row of `GET /api/views/{viewId}/tasks` now carries `assigneeIds`, the task's open `run` with its agent and status, and `updatedAt`, so an agent can tell its own work and free work apart from that one answer. `id` and `key` are as before.

### Changed

- **A restarted watcher remembers the tasks it already worked on.** With `--state`, `board.mjs watch --view` keeps in the file what it set aside, so after a restart it does not run again a task that still sits in the view. A task somebody changed while the watcher was down starts again once, and so does a task whose run the watcher's own `Ctrl-C` or `SIGTERM` cut short.
- **A watcher on a view takes what the view shows, whoever assigned it.** `board.mjs watch --view "<name>" --on assigned` now reads the view on every ring, when a job ends and every five minutes, and takes each task there that names the agent and is free, also one the agent assigned to itself from another session, and every such task on a first start. A task it worked on starts again only after it has left the view and come back; if its run ends with the task still in the view, the watcher says so once in a comment on the card.
- **New cards arrive with a spring, and menus open from their button.** A card somebody adds while you watch the board rises into its place and settles. A menu or a popover grows out of the button that opened it, and still closes at once. Neither moves when your system asks for reduced motion.
- **The board reads as trays of cards under one view control.** A column is a soft tray with no border and no line under its head, and its count is a plain number. A card stands on a shadow instead of a hairline. The card under the keyboard's cursor has an accent ring with a gap around it, so it no longer looks like a picked card. The views sit in one sunken track, with the open view raised in it, and still drag.
- **Buttons look pressable, and boxes sit below the page.** A primary button carries a light over its top and a soft shadow, and loses the light when pressed; every button sinks half a pixel under a press. A ghost button sits one step up with no border, and a danger button is a soft red ground. A text box is sunk with an inner edge, and its focus glow is strong enough to see. Buttons and boxes are 30px tall.
- **Labels and tags read as words, in sentence case.** Field labels, table heads, section titles and tags are now in the same sans as the rest of the page instead of small mono capitals, so a label no longer looks like a task key. A tag has round ends, and a state tag, such as an invite that is out or one whose link expired, wears its status's colour. Mono stays for what a machine wrote: keys, times, versions and code.

- **Each layer sits on its own ground, edged by one white line.** The page, a column, a card and a menu each step clearly lighter as they rise, so a menu no longer has the card's own colour. The edges are one faint white line that reads the same on every ground, and a row under the pointer is a light wash rather than a grey that hid the edges.
- **Corners follow what they round, and things that float lift off the page.** A chip, a control, a card, a panel and a sheet each have their own corner, and a menu's rows nest inside its corners. A menu, a popover and a lifted card draw a faint edge and soft layered shadows instead of one wide dark blur, and a card is as round as a menu.
- **Words read in three greys, and nothing is smaller than 11px.** Every word on screen is the text grey, the muted grey or the meta grey, and all three hold 4.5:1. The smallest labels went from 9.5px to 11px. A waiting chip, a warn line and a live tag now set their words in a lighter tone of their own colour, so they read on their ground.

- **The sort chip looks like a filter chip.** It reads "Sorted by Status, option order" in the same grey words and edge as a rule beside it. On a board, pressing it opens the Sort panel; on a list it is a label, because a list orders by its headings.

## 0.65.0 — 2026-12-04

### Added

- **Back and Forward walk the tasks you opened.** On a board, opening a task and closing the panel are each a step of the browser's history, so Back opens the task you read before, then the board with no panel, and Forward walks them again. Switching views is still no step, and a task that was deleted since is not opened again.
- **Narrow the Inbox.** Above the list, four chips — **Mentions**, **Assigned to me**, **Comments** and **Agent asks** — a project picker and **Everyone / People / Agents** narrow what the Inbox shows, together. The choice is saved on a press, for you in every browser, and the sidebar's count and the "N new" beside the title count only what it shows, so the chips also turn the noise down. While it narrows, the page says how beside the title, with **Show everything**. Lines it hid stay seen when you widen it again.
- **Follow and Unfollow a task.** The task's menu offers **Follow** on a task nobody named you on, and **Unfollow** on one you follow; a comment row of the Inbox offers **Unfollow** on hover. After Unfollow new comments stop arriving, while a mention, a person value set to you and a question still do, and the row says "Unfollowed" with **Follow** in its place. A task you follow by hand reads "You follow this".
- **An Inbox.** **Inbox** sits under Home in the sidebar and lists, across every project you are in, who mentioned you, who set you on a task, new comments on the tasks you follow and the questions agents ask you, one row a task. A question an agent still waits on is drawn in amber with how long it has waited. A line marks where new ends, as "You last looked 3 hours ago", and opening the page moves it. The sidebar counts what is new, and a person with one project now gets the sidebar once something concerns them.
- **The server knows who a change is for.** A comment, a title or a description that names somebody with `@Name`, a person set on a task, a comment on a task they follow and a question an agent asks are now each recorded for the people they concern, ready for the coming Inbox. People follow a task once they are named on it, set on it or comment on it; the people already on a task follow it from this release. Nothing on screen changes yet, except that a run that stops to ask now says "asked a question" in the task's activity.

### Changed

- **A board loads less before it draws.** The task panel and the icons of options now come in chunks of their own: the panel is fetched while the board sits idle or as the pointer reaches a card, and the icons only on a board whose options carry one. A link to a task still opens on its panel, and an icon holds its place while it arrives, so nothing moves. The board's first-load script went from 893 kB to 791 kB (277 kB to 246 kB compressed).

### Fixed

- **A chart preview, an agent call and a task's history cost less.** Picking a chart reads the names and selects of its projects and no longer loads up to twenty whole boards on every change. An agent or personal token used in the last minute no longer sends a second statement to the database. New indexes cover a task's history, an agent's runs and the archived tasks of a project. Self-hosters: this release carries a migration.
- **A screen reader can press what a card holds.** A card and a list row were read as one button, which hid the pick box, the fold arrow and the parent's chip inside them. Each is now a group named for its task, with its title as the button that opens it, so those controls can be reached and pressed.
- **Password routes resist guessing and floods.** Changing your password allows ten wrong current passwords per ten minutes, per account and per address, then answers `429` with `Retry-After`. Every password route refuses one longer than 256 characters. Sign-in takes as long for an unknown email as for a wrong password, so the time no longer says whether an account exists. Every response now carries `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and a wider Content Security Policy. A board's live stream that is refused for too many tries now says how long to wait. Self-hosters: cap the request body at the proxy, 10 MB fits a 5 MB import.
- **Bad input answers 400, not a server error.** A body that is not a JSON object, a malformed email in an invite address, a file name of only control characters, a first option name over 40 characters and a multi-select or Tasks value of more than 200 entries are refused with a sentence. A chained `X-Forwarded-Host` is read as its first host. A filter holds at most 50 rules and 200 values a rule, and a person, Tasks or Parent rule keeps only ids.
- **The board works better with a keyboard and a screen reader.** The task menu and the account menu are menus: the first item takes the focus, the arrows, Home and End walk them, and Escape closes them and gives the focus back to their button. Closing the Card or Columns drawer gives the focus back to its button. The pick bar announces only its count, a list's column edge says how wide its column is, and a bar moved with the keys on a timeline or a roadmap says its new dates. The key of a part in a list is easier to read.
- **A small save that fails goes back or says so.** A list's rename, rule or project change that the server refuses puts the list back as it is saved, and the same name can be sent again. A failed sign-out says so and keeps you signed in. On Account a failed face or colour puts back only that field, so a name being typed stays, and picking the old colour back right away is saved. An option's note grows with its lines in Firefox too. Closing a board or a task panel mid-request or mid-drag no longer sends you to the project list later or leaves the page unselectable, and a column drag's answer no longer drops a card being dragged.
- **Escape takes back a question and nothing more.** Escape on a "Yes, delete" row, or on a column's archive or ship question, now cancels the question, keeps the panel around it open and puts the focus back on the button that asked. On a timeline, **New task** and `n` put the caret straight in the box. A screen reader finds the board's main area, its top bar and the project name as the page heading.
- **Writes that land at the same moment keep what they said.** Putting back a deleted task as its thirty days run out either brings it back with its files or says it is gone, and never keeps the task without them. Archiving a column takes only the cards still in it, deleting a comment twice writes one line, two card toggles both stay, and a new property with options is made whole or not at all.

- **A hand-over stays a hand-over when the agent's heartbeat dies a moment later.** A late `lost` report that arrived while the hand-over was being written could turn the card's "handed over to …" into lost. It now answers 409 and leaves the run handed over, or waiting on its question.
- **The API reference lists every route a script or an agent can call.** Personal tokens, `GET /api/auth/me`, the rules for agents, a view's tasks, older activity and log lines, and one edit of a description each have their method, body and answer on the page of their area, and the overview says what each kind of token and each gate lets through, with an agent's switches. The Files page is in the sidebar, and the import guide names GitHub and its GraphQL export. The example agent now reports `stopped` when it is stopped while paused.
- **The docs say where each control is today.** A new project is described with its six properties and the views Board and List. Releases, sprints and Done when point at Settings → Properties, and Export at Settings → Import and export. Warnings about limits that are gone — a view missing from the address, an option deleted with no question, a list without its board's grouping property, an agent free to delete — now say what the app does instead.
- **Every link on ushabti.dev opens a page.** Five links on the Changelog, Roadmap and Contributing pages led nowhere. They now open the page of the site, or the file on GitHub, and the site's build fails on a link that has no page.
- **Home and the sidebar say "for you" only for a question.** A task an agent handed over to somebody no longer counts as waiting for you: a project's card and its line in the sidebar say "2 handed over" in plain text instead, and only a question brings the amber count. Home's number for a project is now the same as the "for you" on its board's top bar, and `project.waiting` of `/api/agent/me` counts questions only.

## 0.64.0 — 2026-12-02

### Added

- **Filter by Parent.** The filter menu offers Parent beside Blocked and Created: "Parent is USH-42" shows the parts of that task, "Parent is empty" shows only the top-level tasks, and "is not" keeps the tasks with no parent. A task added under "Parent is USH-42" becomes a part of USH-42, and the composer says so first.

## 0.63.0 — 2026-11-30

### Added

- **Every part of a card can move, the Task ID too.** The parent, the checklist, the children, the comments and the two dates sit in the same order as the properties: drag a chip along its row in Settings → Card, a row in Settings → Properties, a heading of a list or a row of the Columns drawer. Settings → Properties lists them among the properties, marked built in. Once the Task ID is moved, the order alone decides, so a square of colour can sit after it. Only the title and the description stay where they are.

### Changed

- **A face on a card sits where the property order puts it.** Only a square of colour still opens its place, ahead of the key. A face, and a checkbox drawn as its icon, now follow the order like any other chip, so Assignee moved to the left of the header lands after the key, and dragging a face along its row in Settings → Card moves it on the board.

## 0.62.0 — 2026-11-29

### Added

- **board.mjs reaches a board behind a gateway.** Name a file of `Name: value` lines in `USHABTI_HEADERS_FILE`, or put the same text in `USHABTI_HEADERS`, and every call to the board carries those headers: the two Cloudflare Access ones, or a gateway's API key. They go only to the board's own address, never over plain http off the machine, and no message prints a value. `watch` reads the file again on each request, so a rotated secret needs no restart.
- **Connect knows the board is behind a gateway.** Set `USHABTI_GATEWAY_HEADERS` to the header names the gateway asks for, such as `CF-Access-Client-Id,CF-Access-Client-Secret`, and Connect starts by making a headers file with those names to fill in, sends it with the install, and checks with `board.mjs me`. A new personal token's recipe makes the same file. The server holds names only: a value with a `:` is ignored, with a warning at start.
- **The docs say how to run the board behind a gateway.** A new page, Behind a gateway, walks through Cloudflare Access: a service token, a Service Auth policy, the two header lines and the bot protection rule. The GitHub workflow takes an optional `USHABTI_HEADERS` secret for such a board, and pins a `board.mjs` that sends it. Every count of the Connect steps now says four.

### Changed

- **The import preview shows where each option of a GitHub select lands.** A select such as Priority gets its own block, with a row per option, its count and the same chooser as a list, so P0 can go to Urgent rather than be added beside it.

### Fixed

- **A GitHub import no longer says the title is left behind.** The title always came in; a real text field, such as Notes, is still named.
- **board.mjs says when a gateway answers instead of the board.** Behind Cloudflare Access or another SSO gateway, a command used to crash on the login page, and `watch` reconnected every second. Now board.mjs follows no redirect, a command ends with one sentence naming what answered, and `watch` says it once and waits longer before each retry. The install commands use `curl -fsSL --max-redirs 0`, so a redirect fails instead of saving a login page as `board.mjs`.

## 0.61.0 — 2026-11-29

### Changed

- **A tree of parts drops the Children and Parent columns.** With **Parts under their parent** on, a parent already shows its parts by its title and a part sits under its parent, so the two columns step aside. A part whose parent the filter hides names its parent next to its title, and pressing the name opens it. Turn the tree off and both columns come back as they were.

## 0.60.0 — 2026-11-28

### Added

- **A list can show each parent's parts under it.** Turn on **Parts under their parent** at the top of a list's Columns drawer, and each parent gets a chevron that opens it to show all its parts. The filter picks the top rows, so a view of your epics opens each one onto everything in it. What is open is yours, and everything starts folded. Right and Left open, fold and move between a parent and its parts.
- **Drag to order a list of parts under their parents.** With no sort on, a top row drags among the top rows and takes its open parts with it, and a part drags among the parts of its own parent, so the order inside an epic is set where you read it. The board reads the same order. A drag never changes a parent: **Part of…** in the task menu does.

## 0.59.0 — 2026-11-28

### Added

- **A GitHub project comes in with its sub-issues.** A new export command, in [docs/import.md](docs/import.md), brings each sub-issue under its parent, every Status option as a column, and Priority and every other single select as a select. The preview says how many parts come under how many parents, and how many links it leaves out. The old `gh project item-list` file still imports.
- **A part names its parent.** A card and a list row say which task they are a part of, in one quiet line under the title, and pressing it opens the parent. Settings → Card moves it or takes it off as any other row.

### Fixed

- **A list, timeline or roadmap view opens after the pointer rested on its pill.** Pressing it no longer crashed the board.

## 0.58.0 — 2026-11-28

### Changed

- **The board and the changelog load faster.** The Markdown renderer and its sanitiser now load after the page is up, so the board's first load is about 27 KB lighter and the public changelog's about half. Notes and descriptions show their plain words for that moment, as they already did, and then draw as before.
- A board loads faster: the list, timeline and roadmap views and the Columns and roadmap drawers arrive only when they are opened, or as the pointer reaches their button.
- A board loads faster: the list, timeline and roadmap views and the Card, Columns and roadmap drawers arrive only when they are opened, or as the pointer reaches their button.

### Fixed

- **A file store, LISTEN or a migration that does not answer no longer holds the server.** Confirming or deleting a file gives up after about 18 s with a 503 that says to try again, a new stream waits at most 10 s for LISTEN, making the bucket gives up after 2 minutes, and a migration that waits on a lock fails after 30 s. `/api/health` answers 503 with `stopping: true` while the server stops, so a readiness probe takes it out of traffic first.

## 0.57.0 — 2026-11-28

### Added

- **A crash in the browser leaves a line in the server log.** When a signed-in page breaks, or a script throws that nothing catches, the browser sends the message, the stack, the digest and the path to the server, which writes one `"at": "client"` line with the user id. So "look at the server log" on the broken page now finds something.
- **Set… can clear a text, a number, a date, a link or a task list on many tasks.** A **Clear** chip sits beside the control, and asks first how many tasks lose a value. Clearing a task list now asks the same way.

### Changed

- **Setting a value a task already holds writes nothing.** No line in the activity feed, no webhook and no ring, and the task's updated time stays, so an agent that sets a status again to be sure no longer wakes every watcher. **Set…** on many tasks writes only those that change, and the one-task `PUT` answers `changed`.
- **The server log is one JSON line per event.** Every error and warning now reads `{ "level", "at", "time", … }`, and an API error names its method, its path and a request id. Every API answer carries that id as `X-Request-Id`, and a proxy's own `x-request-id` is kept. A failed broadcast, a refused session setting and a health check the database did not answer now leave a line too. A self-hoster who reads or filters the log by its old sentences needs to read the JSON instead.

### Fixed

- **A board whose session ran out sends you to sign in, and back to the board after.** Its read used to try again for ever, so the screen held a stale board and every write failed with nothing to say why. The sign-in page now carries the board, the task and the view, and opens them again once you are in.

- **An agent's watcher hears a dead stream within about a minute.** A stream silent for 70 seconds is dropped and made again, so a laptop that slept no longer leaves the board saying the agent listens while no work reaches it. A read, or a checklist item's new words, that meets a busy board waits the `Retry-After` it was given and tries again, twice at most.
- **Two saves of one view at once no longer undo each other.** A sort saved while somebody put their filters on the view for everyone keeps both, and two people making different views the main one at the same moment leave the project with one main view, not two. Deleting a view that was just deleted answers that it is gone instead of an error.
- **A change can no longer land without its line in the feed.** Every write now commits together with its line in the activity feed, or not at all, and webhooks ring only after the commit. Before, a crash or a timeout between the two could leave a change, such as a project's agent rules, an archived column, an attachment or a reset link, that an agent watching `/activity` never heard about.

## 0.56.0 — 2026-11-28

### Security

- **A copy of the database holds no session to sign in with.** A session is stored as the digest of its cookie, as a token already is, and a sign-in clears that person's expired sessions. Nobody is signed out.
- **An agent token reads no email, no invite and no list of agent tokens.** The board and Settings answer an agent with every member's email as null and no invites, and the list of agents and their tokens answers it 403. A leaked token hands out less, and every agent still finds each member by name or id.

### Fixed

- **Try again now loads the page again.** It used to draw the same failed answer once more, so a board that timed out stayed broken until a reload. A page that breaks inside a signed-in screen now says so in the page column, and the sidebar stays.

- **A busy database answers 503, and a double sign-up says the account exists.** A deadlock, a conflict Postgres rolled back or a lost database connection answers "The server is busy. Try again in a moment." with `Retry-After: 5`, as a timeout already did, instead of a server error. Two submits of one sign-up form answer the second "An account with that email already exists.".

- **On a phone, a toast shows above the open task.** A save that failed while a task was open used to say so behind the panel, and the toast was gone by the time the panel closed.

- **The task panel writes only what was typed, to the task on screen.** A title refused on one task no longer asks again, or saves, on the next task opened, and a write of the task you left no longer empties the panel of the one you opened. A number box keeps "1,5" or "5h" and says it takes a number, instead of clearing the value. A date or a text left unchanged writes nothing, and Tab out of Set… → Due no longer clears the date on every picked card.

- **A card moved while somebody writes a value on it no longer fails.** The two used to lock each other out, and one answered with a server error. The same held for a comment or a feed line written while a task, a project or a person's list was held.

## 0.55.0 — 2026-11-27

### Added

- **A GitHub project comes in through Settings → Import.** Export it with `gh project item-list <number> --owner <owner> --format json --limit 2000` and pick the file in the same box a Trello export goes in. Issues, pull requests and drafts become tasks with their title and body, Status becomes the columns, labels become Labels, and an issue's address goes into a Link property. The preview names every field it leaves behind, and says first when the file holds fewer items than the project.

### Changed

- **A shipped release folds away as a shipped sprint does.** It has no column on a board grouped by Release, the task panel's picker leaves it out unless the task holds it, the filter and Settings keep it behind a Shipped fold, and Move after a ship steps over it. A task that holds it still shows it.
- **An import knows a file by its shape.** A JSON file that is no export the import takes is refused with a sentence naming the kinds it takes. A Trello file imports as before.

## 0.54.0 — 2026-11-24

### Added

- **A new project can start with the setup of another.** New project asks what to start with: the
  default set, or the same setup as one of your projects. The second copies its properties and
  options, views, card, done rule and agent rules, and says what comes over in one line before you
  press Create. Tasks, people, webhooks and the dates of releases and sprints stay behind.

### Changed

- **New project opens a page of its own.** The sidebar's +, Home's + New project and the first-run
  panel all go to `/projects/new`, where the form is the only thing on the page. It used to open at
  the end of Home's grid, often below the fold.

## 0.53.0 — 2026-11-23

### Added

- **A description edit shows what it changed, and puts it back.** In the Activity tab, Show changes
  opens a description line to the lines taken away and added, with the changed words marked. Put
  back what was here before asks once, in place, and the new line says whose edit was put back.
- **A description edit keeps the text it replaced.** Every write of a description keeps the words
  that were there before, and its Activity line names the edit. Agents read both texts at
  `GET /api/tasks/{taskId}/description-versions/{versionId}`, and put one back with `restoredFrom`.
- **A change says what it was before.** The Activity tab reads "set Status from Todo to In
  Progress" and "renamed it from … to …", and a label line says what was added and what was taken
  away. Lines written before this release read as they did.
- **The Activity tab shows who, and goes further back.** Every line wears the face of who did it,
  an agent's as an agent's. **Everyone**, **People** and **Agents** narrow the lines, and **Show
  older** reads past the newest sixty. Agents read the same lines at
  `GET /api/tasks/{taskId}/activity?before=`.

### Fixed

- **A busy board no longer piles reads on a slow server.** An open tab now has one board read out
  at a time. Changes that arrive meanwhile are read once, after it.
- **Text reads back as it was written.** A text value such as 2.0, 1e3, true or null used to come
  back as a number or as nothing. A board also reads faster.
- **A board stops downloading its archive on every change.** The archived tasks travel only
  when one of them changed, so a board with a long archive reads in a fraction of the time. An
  agent that sends no stamp gets the board as before.

## 0.52.0 — 2026-11-19

### Added

- **A link in a Links field is edited in place.** A pencil beside its ✕ turns the link into a
  box holding its whole address: Enter or leaving the box saves it where it sits, Escape puts it
  back. A click on the link still opens it.
- **A link in the Markdown box opens with a click.** In the description, the comment box and a
  comment's edit, a plain click on a link drawn as a link opens it, and the caret stays where it
  was. A task key opens its task in the panel; a web address and a file open in a new tab, because
  the box may hold words nobody has saved. On the caret's line a link is its source and a click
  edits, as before.

### Changed

- **The description is always its editor.** There is no Click to edit any more: a click goes
  straight into the words, the caret lands where you clicked, and nothing on the panel jumps.
  Out of the box every line reads rendered, the caret's line too. Leaving the box or Mod + Enter
  saves, and Escape puts the saved words back.

## 0.51.1 — 2026-11-16

### Changed

- **Newer dependencies.** Next.js 16.4.6, marked 18.2.0, Nodemailer 10.5.0, PGlite 0.5.16,
  Playwright 1.65.0, Lucide and the AWS S3 client, with ten patch and minor updates in all.
  Nothing about how the board works changes.

## 0.51.0 — 2026-11-16

### Added

- **Drag a bar on the Timeline.** Drag a bar to move both of its dates, or one end to move one
  date; an end stops one day short of the other. While you hold it, the old place stays dashed,
  its days light up on the axis and it says the new span. Left and Right move a focused bar a
  day, Shift with them only its end, Enter saves and Escape puts it back. Drag across the days of
  a Not scheduled row to give it a start and an end.
- **Timeline view.** A new kind of view puts each task on a line of weeks, as a bar from its start
  date to its end date. Pick the two date properties when you make it. A bar fills with its
  checklist, a task with no start is a diamond, a start after the end is flagged and never
  corrected, an end that passed says how many days over, and tasks with no end wait under **Not
  scheduled**.

## 0.50.0 — 2026-11-14

### Added

- **Copy the look of another project.** Settings → Card has **Copy from…** under the default
  card. Pick one of your other projects, and this project takes its card layout, and the icon and
  colour of each option and checkbox, matched by name. Each half has its own tick, the line of each
  project says how much matches, and nothing is made, removed or linked.
- **Apply a look to other projects.** Settings → Card has **Apply to…** under **Copy from…**. Tick
  any of your other projects, and each takes this project's card layout, icons and colours in one
  step, all or none. Each line says what matches there and what is missing.

## 0.49.0 — 2026-11-13

### Added

- **An agent reads the board's rules without a claim.** `GET /api/projects/{id}/agent-rules`
  answers the rules and their hash to any member and to the project's agents, and
  `node board.mjs rules` prints them, so a session that files or refines tasks follows them too.

### Changed

- **A personal token of the owner or an admin writes the agent rules.** A script can send one
  text to many boards with no browser. Whoever holds the token can change what every agent of
  the board is told. A member's token and an agent token are still refused.

## 0.48.0 — 2026-11-11

### Changed

- **Home stays quick however many projects you are in.** Each project card and the charts read
  what they count for every project at once, in the same few queries, instead of a whole board per
  project. Only a project a list on Home draws tasks from is still read as a board.
- **Adding or moving a task stays quick however much a project has archived.** The rank order
  comes straight from an index, and a new or moved task reads only the one or two tasks beside it.
- **A project with a long history opens its board as fast as a new one.** A board read no
  longer sorts every run the project ever had, counts a task's checklist and comments one task at
  a time, or works out the release of every archived task; only the Archived page asks for that.
- **Widening a list's column redraws no row while the edge moves.** The widths follow the
  pointer and the rows stay as they are. A board also measures its columns only while a card is
  carried, and no longer on every move of the cursor.
- **Typing a new task's title redraws only the box.** The column, or the list, around the composer
  no longer draws again on every key.
- **A value written on one card no longer redraws the rest of the board.** A card and a list row
  draw again only when their own task, or how cards are drawn, changes; a read that changed
  nothing draws no card at all.
- **A board with the Created or Updated day on its cards redraws quickly again.** Every date on a
  card and in a filter used to build a new date formatter; one is now kept per time zone, so a
  thousand cards lay out in a few milliseconds instead of seventy.
- **A busy agent no longer makes every open tab read the board on every step.** A board in a
  hidden tab reads nothing until it is shown, a steady run of changes still reads within two
  seconds, the sidebar reads the projects only when another project changes, and an open task
  reloads only for a change to itself or a task it links to.

## 0.47.0 — 2026-11-10

### Security

- **A webhook reaches only a public address.** The check now runs as the socket connects, so a name
  that answers public to the check and private to the call is refused. Carrier-grade NAT (also
  Tailscale), 198.18.0.0/15, 192.0.0.0/24, multicast, and private addresses carried inside NAT64,
  6to4 and Teredo count as private. A redirect is never followed.
- **Text in a task cannot restyle the app.** A description, a comment or a release note drops
  `<style>`, a `style` attribute and any form control, so a pasted line cannot cover the page or draw
  a fake sign-in on it. A task box still draws. The app also refuses to be framed, and a write sent
  from another site with your cookie answers 403; a script with a token is unaffected.
- **A reset link reaches only the person it is for.** With mail on, **Reset password** on the
  People page emails the link to the member and no longer shows it. With mail off, the link is shown
  only to somebody who outranks the member in every project they are in; anybody else is told why.
  Before, an account could add anybody by email to a project of its own and take their account.
- **A spent reset link, a password change and Sign out everywhere revoke every personal token** of
  the account, so a token somebody else made does not outlive them. Make new tokens after.
- **Adding somebody who already has an account sends them an invite.** They join when they open the
  link signed in as that email, or sign in from it. Nobody is put in a project without saying yes,
  and adding an email no longer tells whether it has an account. A link opened by another account
  says whom it is for and joins nothing.

### Fixed

- **The upgrade steps say to back up first.** The README now takes a `pg_dump` before an upgrade,
  says that a release with a migration has no rollback but a restore, and pins `USHABTI_VERSION`.
- **A sprint shipped before its end stops being current at once.** "Is current" boards, the
  composer and Home move to the next sprint as soon as you press Ship, not on the shipped sprint's
  last day.
- **Releases with only a target take turns being current.** A release with no start begins the day
  after the one before it ends, as its roadmap bar does, so "Release is current", the composer and
  Home name one release instead of none.
- **An agent's run holds against races.** A report that crosses Take over or the lease now gets a 409
  and leaves the run closed, instead of reopening it. Two agents claiming one task at once get a 409,
  not a 500. Pause, Resume and Stop no longer renew a quiet agent's lease, and a report no longer
  erases a Stop written after it read the run.
- **Open tabs come back live by themselves after a deploy.** A board, the sidebar and Home open a new
  stream a few seconds after theirs is closed, and read again. A board read that fails is asked
  again, and a write that gets no answer fails after 30 seconds instead of holding the board still.
  The server ends its streams on a stop and leaves within a few seconds.
- **Live updates come back by themselves after the database drops.** The server connects again and
  every open board and agent reads once, so nobody misses work until a page is reloaded. A stream
  also closes within half a minute once its person leaves the project, signs out, or its token is
  revoked. `/api/health` now says whether the server hears changes, and which version it runs.
- **A burst of writes no longer freezes the server.** Creating or moving a task checks its values
  before it takes the project lock, so concurrent writes can no longer wait on each other for ever.
  Every wait on the database has a limit now: ten seconds for a connection, fifteen for a lock,
  thirty for a statement and sixty for a silent transaction. A wait that runs out answers 503,
  "The server is busy. Try again in a moment."
- **A process holds one database pool and one sign-in limiter.** The production build held two of
  each, so a pool of 5 opened up to 11 connections and ten sign-in tries were twenty. If you raised
  the database's connection limit, or lowered `DATABASE_POOL_MAX`, to make room for this, you can
  set it back.
- **A move whose value is refused changes nothing.** The rank and the value are written together, so
  the card no longer jumps inside its old column.
- **A value that names an option or a person by something that is not an id, and a date the calendar
  does not have, such as 2026-02-31, answer 400.** They were a 500, and the date was stored and
  drawn as the third of March.

## 0.46.0 — 2026-11-09

### Added

- **An agent can wait for a view.** `board.mjs watch --view "Agent queue"` takes only the tasks that
  view shows. A task given to the agent outside the view waits, with one comment that names the view,
  and starts by itself once the view shows it, such as when its blocker is done. A mention still
  wakes the agent on any task.
- **An agent can read a view as its queue.** `GET /api/views/{viewId}/tasks` answers the tasks a view
  shows, in the view's order, with "me" in a rule read as the caller. It is the same list a person
  sees when they open the view.
- **A property can point at other tasks.** A new property type, **Tasks**, makes a link of your own
  between tasks, such as Duplicate of or Relates to. In the task panel you pick a task by typing its
  key or words of its title; archived tasks are offered too. A picked task shows as its key and opens
  on a click. A task deleted later drops out of the field and comes back if it is restored. Sorting
  does not read it yet.
- **Cards and lists show the tasks a property points at.** Put a Tasks property on the card and the
  chip shows the first key and `+N`, Plain or Boxed; a list column shows every key. A deleted task is
  left out and an archived one keeps its key. **Set…** on a selection picks tasks with the same
  search as the field, and **Clear** empties the property on every selected card.
- **A task shows what points at it.** The task a Tasks value names lists the tasks that point at it,
  among its links, archived ones too. They sit under the property's reverse name, such as Duplicated
  by, set in Settings → Properties beside the name; with none they sit under the property's own name.
- **Agents read and set a Tasks property by key.** `board.mjs set USH-12 "Duplicate of" "USH-3, USH-7"`
  writes those tasks, `--add` keeps the ones there, and an empty value clears it. `task` prints the
  value as keys, an archived one marked, and the other side under its reverse name.
  The ✕ there takes the link off the other task, and an open panel follows a link added in another
  tab.
- **A board filters by the tasks a property points at.** A Tasks property asks is, is not, is empty
  and is not empty, so `Duplicate of is empty` hides the duplicates. The tasks of a rule are picked
  from the same search as the field and the chip names them by key; a task deleted since reads "a
  deleted task". A task added under `is` with one task points at it.

## 0.45.0 — 2026-11-08

### Fixed

- **Selecting words in a description never opens its editor.** A drag that ended in the box's
  margin or past it, or a double click on a word, still opened the editor once the words were
  selected. A plain click on the words opens it a moment later, so a double click can select.

## 0.44.0 — 2026-11-07

### Fixed

- **A press on the board keeps what the task panel was typing.** A title, a description, a
  checklist item or a value typed in the open panel used to be lost when a press outside put the
  panel away; it is saved first, as leaving the box saves it. Escape in a number or text value now
  puts the old value back instead of saving.
- **Reading a description no longer opens its editor.** Selecting words to copy, following a link,
  pressing Enter on a link, playing a video or opening a details block used to open the editor too.
  A plain click on the words still opens it.

## 0.43.0 — 2026-11-07

### Security

- **Next.js 16.4.5**, with its seven security fixes. Next now drops the Content-Encoding of
  an API answer, so Ushabti no longer packs its JSON answers itself: they go out plain until
  the server in front packs them. Behind a reverse proxy that compresses, nothing changes.
  Next's own server packs them from its next release with
  [vercel/next.js#101220](https://github.com/vercel/next.js/pull/101220).

## 0.42.0 — 2026-11-07

### Changed

- **Newer dependencies.** marked 18.1.3, Nodemailer 10.3.1, PGlite 0.5.15 and the AWS S3
  client, with six patch and minor updates in all. Next.js stays at 16.4.3: 16.4.5 keeps
  redrawing the open task panel, so nothing in it can be clicked. Nothing about how the board
  works changes.

## 0.41.0 — 2026-11-03

### Added

- A list's columns can be made wider or narrower by dragging the right edge
  of a heading. A column that grows takes the empty space at the end first,
  then room from the columns to its right, down to their narrowest, so the
  table never runs off the window. A double-click gives the column its own
  width back, and the arrow keys and Delete do the same from a focused edge.
  The widths are yours, kept as shares of the list with your order on that
  view, so they fit a narrower window too, and nobody else's list changes.
- A property's heading in a list can be dragged to another place. It moves
  the property in the one order Settings keeps, so the cards and the task
  panel follow. The key, the title and the parts every task has stay where
  they are.
- A list has a **Columns** drawer where a board has its **Card** drawer. Tick
  a column to show or hide it, drag a property to move it, and pick how each
  one reads from a menu that draws every look. A row at the top shows the
  column you are changing, and a look under the pointer before you pick it.
  What a list shows is the same for everyone on it; the widths stay yours,
  and the drawer can give them back.

### Changed

- A list always opens with the task's key, even when its card leaves the key
  off.
- The task, Card and Columns drawers, and a roadmap's release drawer, lie
  over the page instead of squeezing the board, so no column moves when one
  opens. A press outside a drawer puts it away; a press on another card, row
  or bar opens that one instead. A board gains room past its last column, so
  a card can still be scrolled out from under a drawer.

### Fixed

- A long column name fits its head again beside the option's icon. The head
  gave the name back the room an invisible spacer took, and the icon sits as
  close to the name as the dot's ring does.

## 0.40.0 — 2026-11-01

### Added

- A checkbox property can carry an icon, picked in Settings → Properties. In
  the card's new **Icon** mode a ticked box shows that icon instead of its
  name, and a list shows it in the cell. With no icon picked it shows a
  ticked square.
- The checkbox's icon can wear a colour from the palette, picked in the same
  popover. With none it keeps the grey of the words.

## 0.39.0 — 2026-11-01

### Added

- A chip on a card with no words — a colour, an icon or a face — names its
  property and value the moment it is pointed at.

### Changed

- The card has its own page in Settings again, **Card**, between Properties
  and Views. A row of pills picks whose card it is: the default, or one view's.
  A view that follows the default shows its cards and offers **Give it its own
  card**; a view with its own card opens its editor, with **Use the default**
  above it. A row on Views says whose card it draws and links there, and old
  links to a view's card land on the page with that view picked.

### Fixed

- The colour and icon popover of an option shows whole in Properties, also on
  the last property, where the card used to cut off the icon grid.

## 0.38.0 — 2026-11-01

### Added

- An option of a select can carry an icon from a fixed list, as it carries a colour. The API reads and writes it, an export carries it, and a new project's Status and Priority options start with one.
- An option's icon shows in its colour on a card, in a list row, in a column head and in the value picker, in place of the dot. An option without one draws as before.
- In Settings → Properties, the button that picks an option's colour also picks its icon. A pick saves at once, and **No icon** takes it away. A box above the icons finds one by a word, so `bug` finds the bug. The dot rings in its colour under the pointer, so it reads as a button, and the icons stay grey until the pointer is on one.

## 0.37.1 — 2026-10-30

### Fixed

- The name of an option drawn as a filled chip reads in white or black on its colour, as the swatches do, instead of in grey that was hard to read on red.

## 0.37.0 — 2026-10-30

### Changed

- The sidebar's fold button sits at the top left, folded or open, in the same spot, so it folds and unfolds without moving the pointer. Folded, Home is a house at the top of the rail.
- A project's mark is a light wash of its colour inside a ring of its full colour, with the key in a light tint of it, in place of the solid pastel square, so it sits in the dark page instead of glowing on it. The colour picker in settings shows the mark as it will look.

## 0.36.0 — 2026-10-30

### Added

- On the roadmap, the shipped releases sit under a **Shipped · N** label, so it is clear why they come after the open ones. A bar's panel ends its head with **Dates are set in Settings →**, which opens that property's row, and the way back returns to the roadmap.
- An archived task that left in a release says which one: its row on the Archived page reads "✓ Shipped in 0.1" before when it was archived. A task archived by hand, a closed sprint and a release that was unshipped show nothing extra.

### Changed

- Every page was redesigned so the app reads as one product. Words are set in sans and codes in mono, a label has one voice, a colour means one thing wherever it shows, a day is written one way, and no text people read drops below the contrast floor. Buttons, boxes, tags and cards come from one set of shared pieces, at the same heights everywhere.
- Home names the brand once and has a Home row of its own. The rail shows up to four letters of a key, so USH and USHA read apart, and a project card's bar wears its columns' colours.
- On the board, a card with an agent at work is calmer, a strip that waits for a person stands out and can wrap its question to two lines, and a paused run reads grey rather than as a fault. Card, Sort and Filter have icons, and a dragged card leaves a dashed slot.
- A list no longer cuts its titles: each column is as wide as what it holds, a cell has no box, and picked, open and cursor rows look different.
- On the roadmap, a shipped release is quiet history and says how late it shipped, "ended, not shipped" is the loudest state, and the timeline fills the screen.
- A task's panel fits its comment box on screen when it opens, and every value you can change has one resting look.
- Settings reads as navigation, webhook kinds are one choice of **Every change** or **Only these…**, an add button checks its box instead of turning grey, option chips are as wide as their words, and the types grid shows only the exceptions.
- The account page has a Profile that saves as you go and a Sign in half with buttons, and a new token says how to use it.
- Sign in and the other outside pages are a little larger, say which server and version answer, and put an error above the boxes. An invite says **Join**.
- The changelog sits on a date rail, the archive groups its rows by day, and a public changelog a stranger cannot read has a not-found of its own.
- With releases off, the changelog says what it is for and how to turn them on. An owner or an admin gets **Turn on releases in Settings**, which opens Settings → Properties; a member reads that an admin turns them on.
- A list view's card editor opens on the **List** shape, the columns the list draws, in Settings → Views and in the board's Card panel. A board view and the default card still open on **Card**, and the other shape is one press away.
- A role in Settings — Done when, the releases, the sprints and the types — now says who plays it and ends that line with a **Turn off** word, in place of a box that was always ticked.
- A task an agent is working on says so at the top of its panel: the card's own line, with who, what and how long. Pressing it opens the Agent tab and scrolls to it.
- A view nobody has arranged a card for reads the project's card for what it is: a second board no longer repeats its own column on every card, and a list shows the main board's columns, such as Status. The first change to such a view copies what it drew.
- Changing the project key asks first when the project has tasks: leaving the box turns the row into "Rename N tasks from USH- to USHX-?" with **Yes, rename** and **Put it back**, and the focus waits on **Put it back**. A closed tab no longer renames anything. A long confirm question keeps its two answers together on one line.

## 0.35.0 — 2026-10-27

### Added

- A card whose agent stopped answering says so, in one quiet line where the agent strip was: "Reis stopped answering · 15:38". It shows when the board closed the run for silence, and goes away when a new run starts on the task or a person changes any of its values. A run the agent ended itself leaves no line.

## 0.34.0 — 2026-10-26

### Added

- A new setting, `DATABASE_DIRECT_URL`, names a direct connection to the database. Set it when `DATABASE_URL` points at a pooler in transaction mode, such as PgBouncer: live updates and the migrations use it, and the queries stay on the pooler. Without it, live updates through such a pooler go quiet with no error.

### Changed

- The board's **Card** panel shows a real card, as wide as the cards on the board, above the drawing. It changes as you arrange, and the part under the pointer lights up. The drawing's chips are the board's size, and the top line has room for an assignee and two labels.

## 0.33.0 — 2026-10-21

### Added

- A board view can start with columns folded. Open a board on Settings → Views and press the columns under **Starts folded**. Anybody who never folded a column on that board sees them folded, on the board and on Home; a fold of their own wins. A new project's Board starts with Later folded.

### Changed

- A new project's Status starts with Later, a parking place in front of Backlog, and the project has no Phase property. It opens with two views: Board and List. Existing projects stay as they are.

## 0.32.2 — 2026-10-21

### Added

- Views opens with the default card: one card drawn from it, and which views follow it and which have their own. **Edit the default card** opens its editor in place. The separate Card view pages are gone, and their old links land on Views.
- Each row on Views says whether the view has its own card or the default one, and how many filters it keeps for everyone. Click a row to open it: its filters as chips, a link to change them on the board, and its card editor.
- The open view's pill has a **⋯** menu: rename the view in place, pick what its columns or rows come from, open its card, copy its link, and, for an admin, make it main or delete it. The keyboard walks it with the arrows.
- A **Card** button beside Sort opens the card editor beside a board or a list, and the cards on the board change as you click. It says whether the view follows the default card or has its own, and offers the other one.
- On the card editor a property chip dragged along its place moves the property, in Properties and in the task panel too. The task ID, checklist, children, comments and the two days keep their spots.
- On the card editor a chip drags to another place, onto the edge or off the card, by mouse or by keyboard: Space lifts it, the arrows move it and Space drops it. The edge shows as closed for a chip that has no colours.
- Properties opens with a strip that says which property plays each board role: the types, done when, the releases and the sprints. A set tile takes you to its property, and that property carries the role as a tag.
- An owner or an admin turns an off role on from its tile on Properties: **Pick** the select that says done or holds the types, or **Use releases** and **Use sprints**, which asks for the sprint length and first day.
- People invites somebody as an admin as well as a member: pick the role beside the email. A pending invite shows its role, and the person joins with it.
- Card view opens on a big drawing of the card. Each chip sits in its place; click one to pick how it reads from sample chips, colour the edge with it or take it off. The rows not on the card wait below it, and a click puts one in any of the five places. **List** brings back the table of rows.

### Changed

- Settings → Project holds General, Sharing and the danger zone. The owner hands the project to an admin from the danger zone, after a question in place, and the role select on People no longer offers Owner.
- The rules every agent reads sit on People, under the agents, as **Rules for every agent**. Project no longer holds them.
- People shows each agent folded to one line: its face, its name, what it may do, how many tokens it has, and **Listening** or **Silent**. Click the line to open the switches, the tokens and the name, with **Remove** at the foot. An agent just added opens at once.
- The property that holds the types shows a grid on Properties: every property down the side, every type across the top, and a tick where it shows. Unticking asks first with the count, a ticked cell says what a new task starts as, and its switch turns types off.
- The Types page is gone from Settings: types are set in the grid on their property. An old link to it lands there, and **See the types** on a when row goes there too.
- Sprints are turned off on the sprint property, on Properties, beside how many days a sprint lasts. Project no longer holds the Sprints switch or its two boxes.
- Releases are turned off on the releases property, on Properties, and no longer on Project. Its switch asks first and says what stays.
- Done when and Progress by moved from Project to the property that says done, on Properties. A switch turns it off, and one pill per option says which count as done. The ship question with no Done when now points to Properties.
- The way back from Settings names the view you opened it from, as "Back to Phases", and lands on it. It stays while you move between settings pages.
- People lists the members as a table under Person and Role, with larger faces and a "you" tag on your own row. Add member is a quieter button.
- The options of a dated select or a sprint read as plain rows split by a faint line, not a stack of boxes. Plain options keep their pills.
- Export moved from Project to Integrations, onto one Import and export page, above the Trello import. Project's last section is now Sharing, shown only while releases are on. The settings group for Properties and Views is called Shape.

## 0.32.1 — 2026-10-19

### Changed

- A project's top bar starts at the project's own mark and name, on the board and on Settings, Archived and Changelog. The sidebar leads Home; with one project and no list, where no sidebar is drawn, the Ushabti mark stays in the bar.

## 0.32.0 — 2026-10-19

### Added

- **A sidebar of projects on every signed-in page.** It shows a pulsing dot
  where an agent works and an amber count where something waits for you, live,
  and switches with one press. It starts folded; the button or `[` opens it,
  and the device remembers. It replaces the project-name menu. With one
  project and no list it is not drawn, and on a phone the project mark opens it.

## 0.31.0 — 2026-10-19

### Fixed

- **A list row names a working agent in the card's teal.** The name used to
  sit in a brighter teal of its own.
- **The project switcher's find box is the small box every menu uses.** It
  reads "Find a project", as the same box on Home does.
- **The sort chip asks "Remove for everyone?" as a filter chip does.** The
  question used to come out in the order's mono teal.
- **Keys, dates, counts and idle icons stay readable on a hovered row.**
  The two quiet greys are a little lighter, so they hold their contrast on a
  hovered card, a lit menu row and a tag, not only on a plain card.
- **Small words read on a dark card.** "Saved", "Somebody is editing",
  the comment box's hint, the picker's search, the word current and a dozen
  more were set in greys meant for lines and dots. The clear cross of a
  selection and a chart's delete cross are easier to find.
- **The Agent tab shows a waiting run in amber, with its head on one line.**
  It was the one place that showed waiting in teal, and its state and start
  time broke over four lines.
- **The checklist bar on a card fills as items are ticked.** It used to stay
  empty beside the count.
- **The label over a selection's property picker fits its panel.** It reads
  "Set a property" and no longer runs past the right edge.
- **The top bar draws the same teal U as the browser tab.** The bar, the
  sign-in pages and the status pages typed a letter U beside a tab that drew
  a stroke.

## 0.30.0 — 2026-10-19

### Added

- **A roadmap bar's end drags to move its target date.** Grab the right end of
  a release that has not shipped and move it by whole days; the date shows
  while you drag, and letting go saves it. Escape puts it back. From a focused
  bar the arrow keys do the same, Shift for a week, and Enter saves. An agent
  with Change structure off sees a bar that does not drag.
- **The comment boxes show Markdown as you type, as the description does.**
  The composer and the edit of a comment draw every line but the one you are
  on as the comment will read. Mod + Enter still posts and updates, and the
  @ list still names a member.

### Fixed

- **Tapping the description on a phone no longer zooms the page.** The
  description and the box that edits a comment draw their words at 16px on a
  touch screen, so Safari stays where it was.

### Changed

- **The docs, the site and a link to them wear the teal U.** The docs logo,
  the favicon and the picture a pasted link shows used to draw an older mark;
  they now draw the U the app has. The app also has an icon for a phone's home
  screen.

## 0.29.0 — 2026-10-18

### Changed

- **A colour swatch says its colour.** A screen reader names each swatch, as
  "Red" or "Teal", where it used to read out a code like "#e0574d". Ship
  wears the same ✓ and word in a column header and on the roadmap, a token
  reads the same in Account and in Settings, and the box for a new task starts
  one line tall.
- **Settings reads as grouped pages with fields that line up.** The menu sorts
  its pages under General, Board and Integrations. Project is a set of named
  cards, and deleting it asks you to type the key. Member rows fit a phone,
  each agent switch says what it does, and every property says what uses it.
  Pointing at a card view row rings its part of the preview card.
- **The whole roadmap fits on one screen and says where each release stands.**
  A day's width follows the screen, so every release shows on open; a longer
  plan scrolls, and a chip at the edge brings an off-screen bar into view. A
  release that passed reads "ended", one due within a week says how many days
  are left, and Ship waits until a release is ready.
- **Every page shares one top bar, one label style and a focus ring you can see.**
  Home, Account, the lists, Settings, Archived and Changelog open under the same
  bar, and each project wears its own colour and key. Field labels are easier to
  read, a label puts the cursor in its box, and every control shows an accent ring
  under the keyboard.
- **The sign-in pages say what Ushabti is, and Account reads as named sections.**
  Every sign-in page has the mark and one line under it, at the same height, and
  each error shows under the box it is about. A spent invite or reset link offers
  **Back to sign in**. Account has Profile with a live preview, Email, Password,
  Sessions and Personal tokens; a save that worked shows no toast, and **Sign out
  the others** asks first.
- **Home says what waits for you, and the list pages wear project colours.** One
  amber line under the Home title counts the questions and hand-overs waiting
  for you, per project. Empty lists and charts no longer look like they are
  loading, and faces on a card wear their own colour. Each Changelog release is
  a card, task keys read one way on Archived, Changelog and lists, and a member
  who opens the changelog with releases off sees "Releases are off".
- **The board and the list read cleanly, with a look for each run state.**
  Column names show in full, and the header buttons appear on hover or focus.
  Keys, dates and counts are easier to read. A waiting run is warm, a paused
  one grey and a silent one faded. The board's top bar matches the other pages,
  and **Yes, ship** confirms in the accent. A new project shows labels as dot
  and word. In a list the ring runs the whole row, a heading that sorts shows
  an arrow, and Assignee shows the face and the name.
- **In the task panel, a picked value looks the same in every control.** A
  picked option is one chip in its own colour, whether the field shows buttons
  or a menu, and menus, the assignee and the date end in a chevron. Clicking the
  description no longer moves the text. The checklist and comment actions show
  on keyboard focus and on touch screens, and a phone gets larger buttons and
  rows. In the task menu only Delete is red.

## 0.28.0 — 2026-10-17

### Added

- **An admin can switch acts off for one agent on one board.** The agent's row
  in Settings → People has a **May** line: Create tasks, Delete tasks, Archive
  tasks, Edit checklists, Change structure and Ship releases. The server
  refuses an act that is off, whatever the agent was told, and `board.mjs me`
  prints the ones that are off. A switch only takes away.

- **An agent may add a property, as a member may.** It could already add an
  option and a view. `node board.mjs prop add "<name>" <type> [--option
"<name>"]...` does it. Deleting one, and a property's dates, cadence,
  conditions and defaults, stay a person admin's.

- **Personal tokens.** The account page makes a token that acts as you, on every project you
  are in and with your role in each, for a script or an agent of your own. It starts with
  `ushp_`, is shown once, and expires after 30 days, 90 days, a year or never. It cannot add
  people, agents, tokens or webhooks, and cannot do the owner's acts. What it does is signed
  with your name and shows "via" the token's name in the feed and under a comment.
- **`board.mjs` takes a personal token.** It works on every project of the token's person: a
  task key names its project, and `list`, `new` and `props` take `--project KEY` or
  `USHABTI_PROJECT`. The run commands say at once that a run needs an agent token.

### Fixed

- **Removing an agent as a member keeps the agent's checks.** The member route
  now refuses while the agent holds a task, and takes its tokens for the
  project with it, as the agent route always did.

### Changed

- **An agent that deletes tasks now needs the switch turned on.** Delete tasks
  starts off for every agent, the ones there are and every new one. An admin
  turns it on in Settings → People.

## 0.27.1 — 2026-10-17

### Changed

- **Newer dependencies.** Next.js 16.4.0, CodeMirror, Lezer Markdown 1.8.0, marked 18.1.0,
  DOMPurify 3.4.17, Drizzle 0.45.4, Nodemailer 10.1.0 and the AWS S3 client, with nineteen patch
  and minor updates in all. Nothing about how the board works changes.

## 0.27.0 — 2026-10-16

### Changed

- **The production compose file pulls the newest release.** `docker-compose.prod.yml` used to
  pull `:edge`, which is `main` rebuilt each night. It now pulls `:latest` unless
  `USHABTI_VERSION` names another tag. A server that wants the nightly build sets
  `USHABTI_VERSION=edge`.
- **A changelog opens on the newest ten releases.** **Older** at the bottom adds the next ten
  below, where you are reading, on the members' page and on the public one. Only the releases
  on the page are read. The public page is kept between visits and read again after the project
  changes, so a ship shows on the next visit.

### Fixed

- **The example agent says it is running again after Resume.** `examples/agent.mjs` used to work on
  with its card still reading paused and the resume word left on the run. It now reports
  `running` as soon as it sees Resume, as `board.mjs pause` does.

## 0.26.0 — 2026-10-15

### Added

- **A chart on Home can count several projects.** **Add project** in the chart picker adds another
  project, each with its own select and column. The chart draws one bar a day, the sum of them all,
  and hovering a day shows each project's count by its key. Charts made before read as they did.
- **Home follows every project live.** A task that moves, or an agent that starts, reports, falls
  silent or finishes, shows on Home's cards and lists within seconds, without a reload. Home holds
  one connection for all your projects, reads once for a burst of changes, and reads nothing while
  its tab is hidden.
- **A self-hosted board answers at `/api/health`.** It answers 200 while the app can reach the
  database and 503 when it cannot, with no sign-in and nothing about the board in the answer. The
  app service in `docker-compose.prod.yml` has a healthcheck that uses it.

### Changed

- **The README opens with a clip of an agent at work.** In 25 seconds an agent takes a card, walks
  its plan, pauses when a person asks, and gives the card back on Take over. The board screenshot
  is the seeded board of today, and `scripts/record-demo.mjs` records both again.
- **The README and the site lead with agents.** The first lines say that agents work as members,
  a short section shows the commands that connect Claude Code, and "What it does" lists what ships
  today. Hosting names the version to pin, what to back up and what the image needs.
- **The site opens on a new landing page.** It is dark, leads with the 41-second promo film, and
  says in its first line that the board is for humans and agents. The film plays muted and
  looping, and a still stands in for it when the system asks for less motion.

### Fixed

- **Home's project cards and list rows agree about an agent nobody has heard from.** A card used to
  drop a silent agent while a list row still showed it at work. Now the card says "Reis working ·
  Crackerjack silent", and the row names the agent without the green dot.
- **The API and configuration docs match the code.** The configuration page lists the `S3_*`,
  `ATTACHMENT_*` and development variables. The counts of property types and avatar colours, the
  view kinds and the activity kinds are right. Files, ship, search, settings, the changelog and older
  runs have pages, and the API overview says why the rest have none.

- **An invite lets in only the person who received it.** An invite is now a link that works once,
  for 7 days; the email carries it, and People shows it to copy. Signing up with an invited email
  but without the link joins no project, and on a closed board is refused. An invite made before
  this release opens nothing: People marks it "link expired", and adding the email again sends a
  new link.
- **The docs say only what Ushabti does today.** The backup recipe now copies the bucket the
  attachments live in, since a dump alone loses them. No page says a delete cannot be undone, that
  there are no sprints or no rate limit, or that webhooks are the owner's alone. The roadmap has a
  real Next, and a conduct problem is reported by email.

## 0.25.0 — 2026-10-15

### Added

- **A new project knows what done means.** Its Status ends in Done, and Done when names it from
  the start, so Ship archives, a blocker frees and a parent counts its parts without a visit to
  Settings. Existing projects keep their columns and their Done when.
- **An agent may ship a release.** Ship is a member's now, on the column, on the roadmap row and
  through `POST /api/options/{id}/ship` with a token, so the agent that deployed ships the release
  and the changelog has its day. `board.mjs ship "<release>" --rest next|leave|clear [--strays]`
  ships one by name, and `board.mjs release "<name>" --target <day>` makes or dates one. Unship
  stays an admin's.
- **Ship takes the finished tasks that are in no release.** The ship question counts the tasks
  that are over and carry no release, and offers to take them with a tick that starts on. Taken,
  they get the release, are archived with the rest, and the changelog lists them. The route takes
  `strays: true`. A sprint close offers nothing, since a sprint archives nothing.
- **A release is made on the roadmap.** A roadmap with no release says so and asks for a
  name and a target date; Enter makes it. A roadmap with releases ends with an Add a release
  row. The note under Use releases links to the roadmap. A sprint roadmap offers none, since
  its sprints come from the cadence. A first release with no start and no task now starts
  today, so it draws the moment it is made.
- **Ship sits on the roadmap row too.** An open release with a target offers Ship on its
  row, to the same people and with the same question as the column header. When the
  project has no Done when, both say that nothing counts as over yet and point to
  Settings → Project, instead of offering to archive nothing.

### Changed

- **The board read no longer carries the descriptions of archived tasks.** A project with
  hundreds of them sent every one on every load and every change. Search still finds an archived
  task by a word in its description: the server looks, and the hit joins the bottom of the list
  a moment later, with the line it was found on.

## 0.24.2 — 2026-10-12

### Fixed

- **A board reads itself once when its live connection opens, not twice.** Every connect and
  reconnect downloaded the whole board two times and threw one copy away, which on a phone was
  slow at the moment the connection was busiest.
- **The API's answers are compressed.** The board read went over the wire as raw JSON, over half
  a megabyte on a working project, on every load and every change. It now goes gzip or Brotli
  when the browser or the agent accepts it, about a tenth of the size.

## 0.24.1 — 2026-10-12

### Fixed

- **Uploads on the Docker dev stack survive a crash of the dev server.** A crash stopped the app
  container, and RustFS stayed on the old container's network, so every upload failed until
  somebody recreated it. The dev server now starts again inside the same container.

## 0.24.0 — 2026-10-11

### Changed

- **Home shows three projects to a row, as lists and charts do.** The three
  sections share one column, so their cards line up, and a project card has
  more room.
- **A new list is picked, previewed and made on one page.** Its projects are
  tiles; each picked one shows its rules and how many tasks it gives, and
  nothing is written until **Create list**. A list left unnamed is named after
  its projects.
- **A new chart shows labelled fields and a live preview.** Its columns are
  pills, it starts on one you do not chart yet, and it draws the chart it will
  add before you add it. The same chart cannot be added twice.

### Fixed

- **A chart's bars fill the width of its panel again.** Since the project
  cards gained their own strip of days, a chart's thirty bars stopped at
  140px and left the right of the panel empty.

## 0.23.0 — 2026-10-09

### Added

- **A task key on Home takes its project's colour on hover.** A key on a
  row of a list is grey at rest, and while the row is hovered or focused it
  takes the colour of the task's project, so you see where a task lives as
  you reach for it.
- **A project card shows how busy it has been.** A card on Home draws a
  small bar for each of the last fourteen days, cut in the project's zone,
  with today in the accent and the number of changes beside them. A project
  with nothing in those days says how long it has been quiet.
- **A project card says where it is heading.** Under the name, a card on
  Home shows the current release with its ship day and how many of its tasks
  are done, or the current sprint and the days it has left. A project with
  neither shows its newest change instead: who did what to which task, and
  the column it moved to.
- **A project has a colour.** Each project gets one of ten colours, picked
  from its key, and every existing project gets one too. The owner or an
  admin changes it in Settings → Project, where each swatch shows the key on
  the colour. Home will draw projects by it next.
- **An empty Home says what to make first.** With no projects, Home shows one
  panel that explains a project and makes one, while lists and charts say
  they wait for it. With a project and no lists or charts, each shows a wide
  panel that makes the first. Once a section holds one thing, its panel goes
  and the small button in the heading takes over.
- **Drag your projects into your own order.** On Home, take a project card by
  the grip in its corner and drop it where you want it, or lift it with Space
  and move it with the arrow keys. The switcher and every list of projects
  follow. The order is yours: nobody else's list moves. A project you make or
  join goes to the top. This release carries a migration, which keeps the
  order everybody sees today.
- **Read one day of a chart exactly.** Point at a bar of a chart on Home and
  that day lights up, with a tooltip that names the day and its count. Tab to
  the chart and walk the days with the arrow keys, Home and End; a screen
  reader says each one.

### Changed

- **A project card reads in rows that line up.** Each card on Home opens with
  the project's colour square and its key, then the name and your role. Its
  board is a bar of greys with every column named and counted, and its foot
  shows who is on it and which agent is working, or when it last changed.
  Cards side by side keep their rows level, the gear fades in on hover, and
  a project quiet for three weeks reads dimmed.
- **Home leads with your projects.** Projects come first, then your lists and
  charts, in quiet outlined panels. Each heading has a small "+ New" button
  in place of the dashed card. Colour is kept for what needs you or is
  happening now: a chart's bars are grey and only today is lit.
- **A list on Home shows its first tasks.** Each list card names its first
  five tasks, in the list page's order, and a click opens one on its board.
  "+N more" opens the whole list. The rules and the counts per project left
  the card; they are on the list page. Home is wider, so three lists sit
  across, and every list card is the same height.
- **A list always has a project.** New list opens an editor that saves
  nothing until you pick a project; the list is made with it. Leave before
  that and no empty list is left on Home. The last project of a list cannot be
  removed: delete the list instead. `POST /api/lists` now needs a
  `projectId`.

### Fixed

- **A chart's bars stay inside their panel.** On Home the thirty bars ran out
  of the chart and over the next card, and an empty day drew as a full block.
  They now fill the panel's width, and an empty day is a hairline.
- **Home fits a phone again.** The fourteen day bars on a project card were
  each 32 pixels wide, so on a phone the card ran past the screen and the
  page scrolled sideways. They now share the width of the card.

## 0.22.0 — 2026-10-09

### Added

- **A chart on Home counts the tasks that entered a column each day.** Under
  Charts, pick a project, a select and one of its options in place. The chart
  draws the last 30 days in the project's zone, with today's number and the
  average a day. A task made in the column counts too. The feed now names a
  select's option by id, and older lines get theirs once, by today's name.
- **A search says how many tasks it found.** When the list under the top-bar
  box shows fewer than it found, a line under it reads `12 of 60`.
- **`board.mjs update` brings a copy up to date from its board.** It fetches
  `board.mjs` and `SKILL.md` from `/skill/` and says which version it had and
  which it has now; a failed download changes nothing. The skill also takes
  `rename`, `check-add` and `check-set`, and `describe --replace` writes over
  a description a person approved a rewrite of, after posting the old one as
  a comment.
- **The time zone is picked from a list.** The box in Settings → Project
  offers the zone names as you type, so "Berlin" offers `Europe/Berlin`. A
  name off the list is still sent, and the server still decides.

- **Home holds your own lists of tasks from several projects.** The project
  list is now called Home, and My lists sits above the projects. A list takes
  one or more projects, each with the board's own filter chips, and shows the
  tasks that pass any of them, grouped by project. A row opens the task on its
  own board. Only you see your lists, and the switcher lists them under the
  projects.
- **An agent can remove or reword a checklist item, and the feed says so.**
  `board.mjs check --remove` and `--rename`, or `check-rm` and `check-edit`
  by the number `task` now prints. A removed item leaves its words in the
  activity log, and a reworded one its old and new words, whoever did it.

### Changed

- **The project list shows how every project is going.** Each card draws its
  main board as a thin bar with a line of counts under it, as you would see it,
  filters and your own filters included. A column you folded on that board
  steps aside to the end of the line. The card says how many tasks wait for
  you, how many agents work and how many of them are silent, and what changed
  last. The waiting number there and in the switcher counts hand-overs too.
- **The changelog is there only while releases are on.** With **Use releases**
  off, the top bar and Settings → Project offer no Changelog link, and the
  member and public pages are not found. Turn releases on again and the same
  entries are back.

### Fixed

- **The arrow keys keep the highlighted row in sight in a long list.** The
  lists of the filter panel, the sort panel, **Set…**, the link picker and the
  top-bar search scroll with the highlight, so Enter never picks a row you
  cannot see.

## 0.21.1 — 2026-10-09

### Fixed

- **The 0.21.0 image did not build.** A test read a file the image leaves out. 0.21.1 is 0.21.0
  with that mended; nothing else changed.

## 0.21.0 — 2026-10-09

### Added

- **A view has its own link.** The open view's pill carries a small Copy link
  button, shown on hover and focus, and the address bar names the open view
  with `?view=`. A link opens on that view, over the one this browser
  remembers, and does not change what it remembers.

- **A run's whole log and every past run can be read.** The Agent tab shows **Show earlier
  lines** on a run's log until its first line, and the lines you opened stay while the agent
  writes new ones. **Earlier runs** says how many there are and shows twenty more at a press.
  Agents read the same through `GET /api/runs/{id}?before=` and `GET /api/tasks/{id}/runs?before=`.
- **An admin can delete any comment.** The owner and admins see ✕ on every comment, not only
  their own, so a comment by the project or by somebody who left can be taken down too. Every
  delete now asks first, and names whose comment it is. The Activity tab says who deleted whose
  comment, never what it said.
- **The person picker has a Find box.** Type a few letters of a name to narrow the list, and
  press Enter to pick. Your own name comes first, and the menu opens on it when the field is
  empty. The task panel, **Set** on picked cards and a type's **Starts as** all work this way.
- **An admin can rename an agent.** Open **Face** on the agent in Settings → People and change
  its name. Its comments, runs and activity show the new name; text already written, such as an
  old `@mention` or a log line, keeps the old one. Two agents of a project cannot share a name, in
  any case, because a mention finds an agent by it. A running `board.mjs watch` answers to the
  new name without a restart.
- **A view can show, filter and sort by when a task was made and last changed.** Turn on
  **Created** or **Updated** in the card settings to put the day on every card and a column in a
  list; both stay off until somebody does. A filter asks is on, before, after or within today,
  this week, the last 7 or the last 30 days, read in the project's time zone, so "Updated is
  before" a day a month ago finds the work nobody touched. A list or a board sorts by either,
  newest or oldest first.

### Changed

- **A long title is cut to three lines on a card.** One card no longer towers over its column.
  The whole title shows when you hover a card or a list row.
- **A watcher knows from the feed whether a change is for it.** A value line now carries the
  property's `type`, and a person line the `personId` it names; a `created` line carries
  `assigneeIds`. `board.mjs watch` decides from those, so a card dragged across a column no
  longer makes every agent read the whole board. A line from an older board still reads it. The
  panel's activity names the person who was assigned, not their id.
- **The Iteration type reads Sprint.** The type picker, the property row, the card settings, the
  errors and the docs say Sprint. The sprint length note names **Close**, the button a sprint has.
  The API still names the type `iteration`.
- **A task shows when it was made and when somebody last changed it.** The panel reads
  "Made 3 Oct by Ana · changed 2 hours ago" under the title, with the full time in the
  project's zone on hover. A comment, a checklist item, a link, a file, an archive and a put
  back now count as a change. A drag inside one column, a run report, a beat and a value a
  deleted option took away do not, so the top-bar search ranks by real work.
- **Done when can name more than one option.** In **Settings → Project**, tick every option
  that means over, such as Done and Won't do. A blocker in any of them frees what waits on it,
  and Ship, progress and parts count it as done. The API now answers `doneWhen` as
  `{ propertyId, optionIds }`; a write may still send `optionId`.
- **An agent's tokens can be told apart.** **Connect** asks for a name for the token, filled in
  with today's date. Each token row shows its name, its prefix and the day it was made. Revoking
  a token names it, and says the agent keeps working when it has other tokens.
- **A member adds a type as they add a property, and an agent adds no property.** The Types
  page shows **Add type** to every person on the project, not only the owner and the admins.
  Deleting a property, an option or a type stays an admin's. An agent token that tries to create
  a property gets `403 Only a person can do this.`
- **Tasks of a person who left keep their name, marked as gone.** A card, a list row and the panel
  show "Ada (left)" with a faded face, where they used to show nobody. A board grouped by a person
  gives them a column of their own until their tasks are handed on, so Unassigned on the board and
  in the filter mean the same thing. The filter lists them under **Left the project**; the picker
  shows them as the value but never offers them. Somebody who rejoins is a member again.
- **Releases and sprints are switches in Settings.** Settings → Project has **Use releases** and
  **Use sprints** in place of **Set up sprints**. Use releases adds a dated property Release and a
  Roadmap on it; Use sprints asks for the length and the first day and makes what Set up sprints
  made. Off asks first, says what stays in numbers, and deletes nothing; on again makes nothing
  twice. The **Options carry dates** switch is gone from Properties, and a select dated before keeps
  its dates. A project that dated a select or had an iteration has its switches on after the
  upgrade.
- **Closing a sprint archives nothing; only shipping a release does.** A sprint's button is now
  **Close**: it ends the sprint and moves its unfinished tasks to the next one or leaves them, and
  the finished tasks stay on the board. A task in a closed sprint and an open release stays until
  the release ships. The changelog lists releases only, and a closed sprint's line in the feed says
  `closed` where a release's says `shipped`.

### Fixed

- **Shift-click picks from the open task.** Click a card, then Shift-click another in the same
  column, and both are picked with every card between them. The same works in a list.
- **A sprint made by a late Ship starts today.** It used to start the day after the last
  sprint's end date, so a Ship three weeks late made a sprint that had already ended.
- **A roadmap bar with no start date begins after the previous one ends.** It used to start at the
  oldest task under the option, so one old task moved into a release dragged its bar years back.
  Only the first dated option still starts at its oldest task.
- **A new property with more than 40 options is refused, never cut short.** It used to keep the
  first 40 and drop the rest without a word. The box now takes one option per line, so a name may
  hold a comma, and says the limit before it sends.
- **The link box offers every task it can.** Tasks already linked used to fill its twelve rows and
  hide one that could still be picked, so the box said "No task by that name" when there was one.
  An empty box no longer says that either.
- **Set and Archive work on any number of picked tasks.** Past 200 they used to refuse the whole
  pick. They now go in batches of 200, one after another. If one is refused, the toast says how
  many went and how many did not, and after an archive only the tasks that did not go stay picked.
- **Settings opens without reading every task.** It reads the project, its properties, views and
  people, and only the few tasks the card view preview draws. A change somebody else makes reloads
  only that, so Settings stays quick on a project of thousands of tasks.

## 0.20.0 — 2026-10-07

### Added

- **A project tells its agents how to work on its board.** An admin writes the agent rules in
  Settings → Project, in Markdown: which option means review, when to ask a person, what done
  means. An agent gets them when it claims a task, `board.mjs claim` prints them, and the watcher
  puts them into the prompt. Each change writes a line in the activity feed, and a webhook can ring for it
  with the new kind **Agent rules** (`rules`). The project carries a migration.

### Changed

- **A sprint ends when somebody presses Ship.** The board no longer closes a sprint by itself on
  its end date, and no longer archives or moves work on a timer. A sprint past its end stays open,
  and its column says "Ended 2 days ago" on a line below its name. Ship makes the next sprint when
  none is open after it. The cadence is only the sprint length now; "Sprints kept ahead" is gone.
  The project carries a migration that drops the two columns the roll kept, so 0.19.0 cannot run
  on a database 0.20.0 has opened.

### Fixed

- **Set… on a multi-select adds or takes off one option and keeps the rest.** Setting Labels to
  bug on 30 selected tasks used to replace every task's labels with bug alone, and said nothing.
  The bar now asks Add or Take off, shows how many of the selection carry each option, and says
  what a press will do before it does it. The bulk route takes `"change": "add"` or `"remove"`.
- **A watcher keeps hearing new work after a write of more than 200 lines.** Archiving a column of
  300 cards, or an import of 500, left every listening agent deaf: the watcher read the same first
  page again and stopped. The activity feed now goes on from a page's last line with `afterId`
  beside `after`, and the watcher pages through a burst of any length, even from an old `--state`
  file.
- **Removing an agent keeps what it did.** Its past runs, with their plans and logs, stay on the
  Agent tab of every task it worked on, and its comments and activity keep its name. Only its
  tokens and its place in the project go, and the question in Settings now says so.

## 0.19.0 — 2026-10-06

### Fixed

- **Settings on a phone shows that there is more.** The menu fades at its right edge while more
  pages are off screen, and the page you open scrolls its own item into view. A webhook's URL
  takes a line of its own, so the address is not cut. Field labels, menu items and member emails
  are easier to read.
- **The Project settings page has headings.** Its cards sit under "Name and key", "Dates and
  progress", "Sprints", "Sharing and export" and, last, "Danger zone". A label such as "Count
  progress by" stays on one line, and "Make it public" is as wide as its words.
- **A property row reads cleanly in Settings.** The "Shown when" line and a sprint's length start
  under the property's name and no longer touch the edge of the card. "Options carry dates" and
  "Shown when…" sit beside the delete ✕, and "Shown when…" is a real button. An option's ✕ is
  bigger and easier to see.
- **A button in Views and Types looks like a button.** "Make main", "Card view…" and the actions
  of a type are quiet text buttons in sentence case, with a ring for the keyboard. They no longer
  read as the small grey capitals of a label. The groups "Every type" and "This type" read as the
  head of the card.
- **Settings draws its controls dark.** The page now tells the browser it is dark, so a date box,
  a dropdown list and the file button no longer draw white. Settings has one checkbox, in the
  page's own colours, with a ring for the keyboard and the words as a part of it. An empty date
  reads muted, so it no longer looks like a date.
- **A dropdown in Settings is the board's own menu.** It replaces the browser's native list. It
  opens with Enter, Space or Down, walks with the arrows, jumps by the first letter, and closes
  with Esc. A card's edge or the bottom of the window no longer cuts it, and two dropdowns in one
  card line up.

## 0.18.0 — 2026-10-06

### Added

- **A type can say what a new task starts with.** On the Types page, **Starts as** under a
  property sets a value for that type: _a Bug starts with Severity Minor_. The server writes it on
  every create, from the board, a list or an agent, and a value the create sends always wins. The
  composer says it first: _starts with Severity Minor_. A person never has a default.
- **A parent shows how many of its children are done.** The card and the list row draw **3/5**,
  as a bar or as a count, and the panel heading reads _Children · 3 of 5 done_. Done is the
  project's **Done when**, and an archived child counts as done. **Children** is a row of the card
  view, so it can be moved or taken off.
- **Settings has a Types page.** Name the select whose options are your task types, then press a
  type to see the properties it shows: those on every type, those on this type, and those on
  other types. **Add to**, **Only on** and **Take off** change a property's **Shown when** rule,
  and a change that drops values asks first with the count. Agents read `project.typeBy`.
- **A task can have a parent, one level deep.** Pick **Part of…** or **Add a part…** in the task
  menu. The panel shows a **Parent** row and a **Children** list, and each row opens its task.
  A part is never a blocker. Agents use `PUT` and `DELETE /api/tasks/{id}/parent`, or
  `board.mjs parent` and `unparent`, and the export carries each task's parent.
- **A property can say when it shows.** In Settings → Properties, **Shown when…** picks a select
  and its options: "Severity, shown when Type is Bug". A task then draws that property — in the
  panel, on the card and in the list — only while its value of the select is one of them. The
  ✕ clears the rule.
- **A task that changes type drops the values its new type does not show.** A hidden value no
  longer closes a blocker, passes a filter or leaves in the export. The panel, **Set…** and a
  rule written in Settings ask first and name what goes; a drag, an agent, an option delete and
  a ship drop at once. The task's history says what went. The value, bulk and move routes
  answer with `dropped`, and `board.mjs set` prints it.

### Changed

- **A heading in the description is bigger than its text.** A `#` heading was the same size as
  body text and read as bold words. Now `#`, `##` and `###` step up in size, and the box and the
  page draw the same sizes.
- **The description box reads as the description does.** Inline code wears the same box, a
  blank line takes the page's gap between paragraphs, and a heading has the same space above
  and below. Put the cursor on a blank line and it is a full line again.

### Fixed

- **Running the dev server leaves the checkout clean.** `next-env.d.ts` is no longer tracked.
  Next.js writes it on every dev start, build and typecheck, each a little differently, so a
  restart of the dev server for a new route left a change that nobody made.
- **Two headings with blank lines between them sit as far apart in the box as on the page.** With
  two or more blank lines between them, they used to sit closer together in the box.
- **The description opens at once.** A click on it used to wait about 300 ms for the editor,
  however short the text. Now the editor shows in the same frame once the panel has loaded it.
- **The task panel shows the activity of its own changes at once.** A value set in the panel,
  and the values it dropped, used to reach **Activity** only after the panel was opened again.
- **Two "Shown when" rules written at once can no longer close a circle.** The server now checks
  for a circle under the project lock, so one of the two writes is refused. After a rule is
  written, Settings reads the board again, so a rule that the write frees from a circle shows
  at once, and so do the values it drops.
- **The Docker dev server serves a route folder added while it runs.** It answered 404 until a
  restart, because Docker Desktop does not pass the event for a new file into the container. A
  small watcher of `src/app` now restarts the dev server when a route file comes or goes.

## 0.17.0 — 2026-10-05

### Added

- **A Blocked by or Blocks row opens its task.** Press the key or the title, or reach it with
  Tab and press Enter, and the panel shows that task — an archived one too. The ✕ still only
  unlinks.
- **A task can hold files.** Images and video go to an S3-compatible bucket — DigitalOcean
  Spaces, AWS S3 or RustFS — set with `S3_BUCKET` and its keys. A file is read only through the
  board, which checks that you are on the project. SVG and anything that is not an image or a
  video always downloads. An agent uploads with `board.mjs attach USH-14 shot.png`, which prints
  the Markdown line to paste. With no bucket set, **Settings → Project** says what to set.
- **Drop or paste a file into the description or a comment.** The upload starts at once, a line
  says how far it got, and the line becomes the file's Markdown when it is ready. An image shows
  in place, a video plays, and any other file is a link with its size. A comment waits to send
  until its files are in. The task panel lists the files under the description, newest first, and
  the uploader or an admin can remove one.
- **The description reads as it will look while you write it.** Every line shows rendered
  Markdown but the line under the cursor, which shows its marks: headings, bold and italic,
  strikethrough with one tilde or two, code, links, task keys, images and video of the task, and
  task items whose box ticks. Tables stay as written. What is saved is still plain Markdown, so an
  agent reads exactly what you typed. Comments keep their plain box for now.

### Changed

- **A search shows the most recent task first when two hits match equally well.** A key match
  still comes first, then the title, then the description. Inside each, a live task comes
  before an archived one, and the task changed last comes first, so an old task no longer
  pushes this week's work out of the twelve hits.
- **A search puts open work before done work that matches as well.** Inside one match, an open
  task comes first, then a task that is done by **Settings → Project → Done when**, then an
  archived one. A key typed in full still opens its task, done or not.

### Fixed

- **`docker compose up` works again.** The local object store is now RustFS, because the MinIO
  images can no longer be pulled. The server makes its bucket itself as it starts, so no helper
  container runs. Production is unchanged: any S3-compatible store still works.
- **A card of a shipped sprint keeps its sprint when you drag it inside "No open sprint".** The
  drag used to clear the sprint. Under a filter that a task with no sprint fails, that column now
  shows its cards but takes no card from another column and offers no "Add a task", because the
  new card would vanish where it landed.

## 0.16.0 — 2026-10-04

### Added

- **An edited comment is saved with an Update button.** Under the edit box of your comment, **Update**
  saves the new words and **Cancel** puts the old ones back. A click away from the box no longer
  saves the comment, and leaves the box open with your words in it. Ctrl + Enter (⌘ + Enter on a
  Mac) still saves, and Esc still cancels.

- **The sprint picker opens on the current sprint.** In the task panel and in the bulk edit, the
  menu of an iteration marks the sprint that holds today with the word "current" and opens with
  it highlighted. A board you group by an iteration starts with the filter "Sprint is current"
  when a sprint holds today, and you can remove that chip as any other. With no sprint on today,
  no filter is added, so the board keeps its columns.

- **Iteration, a property type for sprints.** Its options always carry dates, so it has no
  switch, and it works everywhere a dated select does: board columns with the date, Ship, the
  filter "is current", the roadmap and the changelog. **Set up sprints** now makes an iteration,
  and an existing Sprint select that carries dates becomes one.

- **A shipped sprint steps out of the way.** A board grouped by an iteration draws no column for
  a shipped sprint, and the panel and the bulk edit offer only the open ones, plus the one a task
  already holds. The filter keeps the shipped ones behind one **Shipped** row, and Settings folds
  them behind one row that says how many, where Unship still works. A shipped version of a dated
  select stays where it is.

- **An iteration has a cadence that makes the next sprint.** **Set up sprints** asks for the
  length in days and the first day, and makes Sprint 1 and Sprint 2. When a sprint ships, the next
  one is made, named and dated after the last, so **Move to the next option** always has
  somewhere to go. Settings shows the length and how many sprints wait ahead. You can still make,
  rename, date and delete a sprint by hand.

- **A sprint whose end has passed rolls by itself.** Nobody has to press Ship on Monday. The next
  time somebody opens the board after a sprint's target day, the tasks that are over are archived
  and the rest move to the next sprint. Each moved task gets a comment from the project: "Moved
  from Sprint 14 to Sprint 15 when Sprint 14 ended." The changelog says **Ended** for that sprint
  and **Shipped** for one somebody shipped. A version or any other dated select still waits for a
  press.

- **A roadmap bar opens its tasks.** Press a bar, or focus it and press Enter or Space, and the
  panel shows the option's name, its dates, its note and its tasks in board order, through the
  view's filters. A shipped option lists its archived tasks too, marked **Archived**. Each row opens
  its task; Escape or ✕ closes the panel and puts the focus back on the bar.
- **A select says whether its options carry dates.** Settings → Properties has a checkbox **Options
  carry dates** beside the name of each select, off by default. Only then do its options show Start,
  Target, Note and Unship, and only then does a filter on it offer **current**. Turning it off hides
  the boxes and keeps the dates. **Set up sprints** turns it on for Sprint. Only the owner or an
  admin can turn it.

- **Sprints are set up in one step.** Settings → Project has a row, **Set up sprints**. One press
  adds a select property **Sprint**, a board **Sprint** on `Sprint is current`, grouped as the main
  board is, and a list **Backlog** on `Sprint is nothing yet`. Each one is an ordinary property or
  view afterwards. The row says **Sprints are set up** once a property named Sprint exists. Only the
  owner or an admin can press it.
- **A roadmap view draws one bar per dated option.** Make it from **+** in the view strip, pick
  **Roadmap** and a select property. Each option with a target date gets a row: its name, its
  colour, and a bar on a line of weeks from its start date, or its oldest task, to its target. The
  bar fills by the same progress the column header shows, under the view's filters. A shipped
  option's bar is full, ends on its shipped day and sits below the open ones. A line marks today,
  and the roadmap opens with today in view. The view's `kind` is `roadmap`.
- **A changelog page lists the shipped options and their tasks.** **Changelog** in the top bar,
  beside **Archived**, opens `/p/{id}/changelog`; on a phone the link is in Settings → Project. It lists every shipped option of every select property,
  newest first, with its shipped date, its note as markdown and the tasks that carry it in board
  order, archived ones included. **Public changelog** in Settings → Project is off by default; when
  an owner or an admin turns it on, `/changelog/{key in lower case}` answers without a session, with
  no keys, no people and no links into the board. Only one project per key can be public; a second
  one gets 409. `GET /api/projects/{id}/changelog` answers the same data to a token.
- **A dated column can ship.** On a board grouped by a select property, an owner or an admin sees
  **✓ Ship** in the header of a column whose option has a target date. The header asks the question
  in numbers: how many tasks are over and how many are not. It offers **Move to the next option**,
  **Leave them** or **Clear the value** for the ones that are not over. One press archives the tasks
  that are over, does what was picked with the rest, writes today as the option's shipped date and
  folds the column. `POST /api/options/{id}/ship` takes `{ "rest": "next" | "leave" | "clear" }`; a
  token gets 403. **Unship** in Settings clears the date and leaves the archived tasks archived.
- **A column header shows the target date and the progress of its option.** On a board grouped by
  a select property, a column whose option has a target date shows it beside the count, and a thin
  bar under the header shows how much of the column is done by the project's **Done when** rule.
  The view's filters narrow the bar as they narrow the cards. A shipped date takes the target's
  place. In Settings → Project, **Count progress by** picks one number property, such as Points;
  then the bar sums it and the header reads `21 of 34`.
- **A filter can say that a sprint is current.** A rule on a select property whose options carry
  dates offers **Current**, beside **Nothing yet**. It means the option whose start and target hold
  today, so a sprint board rolls over by itself on the day. A task added under the rule goes into
  the current sprint.
- **A view can carry a card view of its own.** In Settings → Views, **Card view…** opens the card
  view editor for that one view. The first change gives the view a copy; until then it draws the
  project's card view and follows it. **Use the default** throws the copy away. A list's columns
  are its card view, so a list can now show the property a board groups by without putting it on
  every card.
- **A task can hold links, such as its pull requests.** A new property type, **Link**, holds up to
  20 web addresses. A pull request, an issue or a merge request reads as `owner/repo#N` on any
  host. In the panel each link opens in a new tab; paste one into the box to add it. A filter finds
  a link by its words, a sort orders by the first link, and a new Link property starts off the
  card. An agent writes them with `board.mjs set` and adds one with `--add`.
- **An option of a select can carry a start, a target, a shipped date and a note.** A Version, a
  Sprint or a Quarter is an option with dates. Settings → Properties shows the start, the target and
  the note on each option of a single select, and the shipped date with an **Unship** when it is
  set. The option routes take `startAt`, `targetAt`, `shippedAt` and `note`, the board answer and
  the export carry them, and the skill's `props` prints them. **This carries a migration**
  (`0019_option_dates`: four nullable columns on `property_options`).
- **A pull request puts its link on its task, from GitHub Actions.** Copy
  `examples/github/ushabti-links.yml` into `.github/workflows/`. It finds the task keys in the
  title and the branch name of a pull request, never in the body, and adds the link to the task's
  **Pull requests** property with an agent token. A key with no task writes a line in the job log
  and does not fail the job. The docs page **Pull requests from GitHub** says how to set it up.

### Removed

- **A comment has no "Use as description" press.** A comment is a comment, and the description
  is edited in its own box. The author of a comment still has Edit and Delete on it.

### Fixed

- **Only an admin, and only a person, can ship or unship an option.** A write of an option's
  shipped date from a member or from an agent token is now refused with 403. A member and an agent
  still write the name, the colour, the start, the target and the note.

## 0.15.0 — 2026-10-01

### Added

- **The top bar shows how many tasks wait on a person.** When an agent asks a question, `N waiting`
  appears beside the search box on every view, whatever filter is on. Press it for the list, the
  oldest ask first, with the agent, the question and how long it has waited. Pick a row and the task
  opens with the cursor in the answer box. The browser tab title starts with `(N)` too.
- **The project switcher says where an agent waits.** Beside each project with a question open, the
  switcher and the All projects page show "N waiting", by the rule of the top bar. The number also
  comes with `GET /api/projects` and with the project of `GET /api/agent/me`.
- **A question nobody answered is emailed once.** When an agent has waited 15 minutes on a question
  and nobody has answered, the board sends one email with the project, the task, the agent, the
  question and a link that opens the task. It goes to the person the task is assigned to — the
  first person property in the Settings order — else the last person who changed the task, else
  the owners and admins. It never sends a second one. It needs mail and `USHABTI_URL`, as
  **Forgot password?** does, and anybody can turn it off on `/account`. The task carries a
  migration.

## 0.14.0 — 2026-10-01

### Added

- **Any emoji can be a face.** After the grid on `/account` and on an agent in **Settings →
  People**, a small box takes any one emoji, from the keyboard or the system picker. It saves as
  soon as it holds exactly one emoji. Other text saves nothing and says "One emoji only."

### Fixed

- **A face and a chip read on every colour.** Initials, the ◆ and the words on a filled chip now
  take the ink that APCA says reads better, which is light ink on most of the palette. Dark initials
  on pink are gone. An emoji face sits on a dark tint of its colour with a thin ring of the full
  colour, so a frog on green or fire on red reads. The swatches on `/account` and in **Settings →
  People** show the face as the board will draw it.

## 0.13.0 — 2026-09-30

### Added

- **A person wears an emoji instead of their initials.** `/account` has a **Face** row below
  **Colour**: **Initials** and a grid of about thirty emoji, saved on click. The emoji is drawn on the
  person's colour everywhere their face shows. `PATCH /api/auth/me` takes `emoji`, which is exactly
  one emoji or `null`, and every member, comment author, activity actor and run agent carries it.
  The release adds one nullable column, `users.avatar_emoji`.
- **An admin changes the colour and the emoji of an agent.** In **Settings → People**, **Face** on
  an agent's row opens the same colour swatches and emoji grid as `/account`, saved on click. An
  agent with an emoji keeps a small ◆ badge, and a card or the assignee picker now draws an agent
  with ◆ rather than initials. `PATCH /api/projects/{id}/agents/{agentId}` takes `color` and
  `emoji`, for the owner and admins only.

## 0.12.0 — 2026-09-30

### Added

- **A person who forgot their password gets a reset link by email.** With mail on and
  `USHABTI_URL` set to the board's public address, the sign-in page shows **Forgot password?**.
  `/forgot` asks for an email and always answers the same sentence, whether or not an account uses
  it; the link works once, for 24 hours. The link is built from `USHABTI_URL`, never from the
  request. `POST /api/auth/forgot` is limited per address and per typed email. With mail on and no
  `USHABTI_URL`, the server logs at start that the forgot page is off.

- **An admin downloads the whole project as one JSON file.** Settings → Project has an **Export**
  row for the owner and the admins. **Download** saves `ushabti-{KEY}-{YYYY-MM-DD}.json` with the
  properties, views, members, invites and every live and archived task with its values, checklist,
  comments and blockers. No password, token, session, reset link or webhook is in it, and the
  activity feed is not. `GET /api/projects/{id}/export` answers it; a token gets `403`.

- **The server emails the invite and the reset link.** Set `SMTP_URL` and `MAIL_FROM`, and an
  invite to an email with no account, or a reset link made for a member, goes to that email as plain
  text. The page says "Emailed to …" or "Could not email …", and the link stays on it either way.
  Both routes answer `emailed: true | false`. With neither variable set, nothing changes.

- **The author of a comment can edit it.** **Edit** opens the comment as a box in place, and it
  saves as the description does. The comment keeps its place in the thread and reads _edited_
  beside its time. Only the author may: an owner or an admin can still delete another person's
  comment, but not put words in it. `PATCH /api/comments/{id}` takes `body` and an optional
  `baseBody`, and the feed line is `comment` with `action: "edited"`.

- **A task key in a description or a comment opens that task.** `USH-12`, in any letter case, is a
  link when it names a task on the board or in the archive. A click opens the task in the panel,
  and the link is the task's own address, so ⌘-click and a copied link work too. A key in code, in
  a link, of another project or of no task stays plain text. The saved text does not change.

- **An agent that refines a task gives it a new title.** `board.mjs retitle <key> "<title>"`
  writes the whole title and never puts the agent's own @Name in it. The skill makes a new title
  the first step of refining, with no exception for a title that looks clear enough, and the
  watcher's default goal and its mention prompt say so too. Until now the skill said nothing
  about the title, so an agent kept a hurried title whenever its own name was not in it.
- **Options can be reordered in Settings.** Drag an option by the grip on its chip, or lift it with
  `Space` and move it with the arrows. The order is the order of the columns and of a sort, so
  Priority can be put in order although no board is grouped by it.
- **The project name switches between projects.** Press it in the top bar of the board, Settings
  or the Archive for a menu of your projects, the current one marked ✓, then **New project** and
  **All projects**. The arrow keys, `Enter` and `Escape` work, and past eight projects a box
  narrows the list. **All projects** left the user menu, and the name in the Settings and Archive
  bar is no longer a link to the board: **Back to board** is. On a phone the letter beside the
  name is the button.
- **The task panel and the view strip work with a keyboard and a screen reader.** A task opens
  with the focus on its title, and closing the panel puts the focus back on its card. Each field is
  read with its property's name, the menus say when they are open, the tabs are real tabs that the
  arrows walk, and an error toast is an alert. The view you are on is marked as the current one, and
  its pill no longer offers a keyboard drag that the strip cannot do.
- **A filter finds the tasks where an agent waits.** **Agent waiting** sits beside **Blocked** in
  the filter list and keeps only the tasks whose open run asked a person something. A hand-over
  does not count. The card leaves when the agent takes the answer and goes back to work. A rule
  stores it as `_agent_waiting`.
- **A deleted task can be undone from its toast.** The line after **Delete task** has an **Undo**
  button that puts the task back in its column and its place. It stays while the pointer or the
  focus is on it, and `Tab` reaches it without the toast taking the focus. The line still
  names the Archive, which keeps the task for thirty days.
- **A person filter can say Me.** Me sits at the top of a person rule's
  values and means whoever is reading, so one shared "Assignee is Me" view
  shows each person their own tasks. A task added under it is assigned to the
  person who added it. The rule stores `"__me__"`, and an agent reads it as
  itself.
- **Deleting an option asks first, and names the cost.** The ✕ on an option
  turns the row into a question with the number of tasks that lose it:
  "Delete Doing? 14 tasks lose it." **Reset to default** in Card view asks
  first too, and says how many rows go back. `GET /api/options/{id}/count`
  gives the number.
- **An owner can make a person an admin.** An admin adds and removes people
  and agents, issues and revokes tokens, sets up webhooks and imports, deletes
  properties, options and views, and changes the project's settings. Three
  things stay the owner's: deleting the project, handing it to somebody else,
  and changing an admin's role. Pick a role from the select on a person's row
  in Settings → People; "owner" asks first, because you become an admin. An
  agent is always a member.
- **A field says who is editing it.** When somebody has the title, the
  description or a checklist item open, the others see one line under it:
  "Anna is editing the title". It goes within a second or two of them leaving
  the field. It blocks nothing; you can still type and save.
- **The task panel shows who else has the task open.** Their faces sit at the
  top of the panel, one for each person however many tabs they use, with the
  name on hover and on focus. A face comes within a second or two and goes
  when they close the task, or within a minute if their tab dies. Nothing is
  stored, and the other boards do not reload for it.
- **A listening agent says its name.** Every agent in the top bar draws the
  same ◆, so pointing at one, or reaching it with Tab, now shows its name at
  once, under the face and inside the window, on a phone as well. A screen
  reader reads "Refiner is listening". The slow browser title is gone from it.

### Changed

- **You pick your colour from the whole palette.** The Account page offers the eleven colours
  that options use, not eight, so each person on a team of six or more can have a colour of their
  own. Only the grey is left out, because it reads as "nobody". The initials on an avatar, and an
  agent's mark, now take a dark or a light ink, whichever reads on the colour. A colour you saved
  before still works.
- **A shared filter chip says that a change is for everyone.** Open one of the view's chips and
  its panel reads _Changes this for everyone_ above the question, as its `✕` already asks
  _Remove for everyone?_. A chip of your own says nothing extra.
- **A sort names its two ways by what the column holds.** A→Z and Z→A for a title, Earliest first
  and Latest first for a date, Option order and Reverse order for a select. Smallest first is left
  to numbers, and a checkbox runs Ticked first or Not ticked first. The Sort button, the list
  headings and the chip read one table, so they agree.
- **One word for each idea.** An empty field in the task panel says what its column and a filter
  chip say — _No due_, _Unassigned_ — and not _Empty_. Selecting cards says "select" throughout:
  the check reads **Select** and **Deselect**, and the ✕ reads **Clear selection**. The top bar
  link to the archive, the page it opens and the toast after a delete all say **Archived**, so the
  link no longer sits beside an **Archive** button that does something else, and an archived task
  comes back with **Put back** everywhere. The hint
  under the description and the comment box says ⌘ on a Mac and Ctrl everywhere else. The card
  view no longer tags the task rows "built in"; the Type column already says **Task**.
- **Settings has one place that says what a card shows.** The **On card ◉ / ○** switch left each
  row of **Settings → Properties**. Use **Settings → Card view**: it shows and hides every property,
  and it keeps the place a property had. `showOnCard` on `PATCH /api/properties/{id}` still works.
- **A view is made only from the `+` in the view strip.** The "Add view" form at the foot of
  **Settings → Views** is gone; that page renames, regroups, reorders and deletes, and its note
  says where a new view comes from.
- **Properties have one order, set in Settings.** Drag a property in **Settings → Properties** and
  it moves in the task panel, among the chips that share its place on a card, and among the columns
  of a list. **Card view** keeps only where a row sits and how it reads, so its ↑ and ↓ buttons are
  gone. The key, the title and the description stay before the properties, and the checklist and
  the comments after. A chip that is only a colour or a face still opens its place, so the
  priority square stays in front of the key. A card view saved with an order of its own now shows the Properties order,
  and the API ignores `order` in a card view.
- **A sort belongs to the person who picked it.** **Sort** and a list heading now change only your
  screen, the way a filter you add does, and the strip says _Only you see this_. A sorted board
  holds still, so one person's order no longer stops everybody else dragging inside a column.
  **Save for everyone** puts your order on the view with your filters. The lens `PUT` takes `sort`
  beside `filters`, and a view carries `lensSort`.
- **A task opens on the Agent tab while an agent works on it.** A running or
  paused run shows first. A run that waits for an answer opens on Comments,
  because the question is a comment. A tab you pick stays while the agent
  reports.
- **The button that shares your filters now reads "Save for everyone".** It
  used to read "Put on the view". On a phone it reads "Save for all". It does
  the same thing: your filters become the view's, and everybody sees them.
- **The box you type a new task into grows with the title.** A long title
  shows in full, in a board column and at the end of a list, where it used to
  scroll inside a box two lines high.
- **The account page shows a password with the same eye as the sign-in
  page.** Each password box has its own eye, where one worded button used to
  show both.

### Fixed

- **An invited person never gets an account without their projects.** Sign-up
  writes the account, the memberships and the spent invites in one transaction.
  A failure used to leave an account with no project, and a second try then
  said the email already had an account. An invite sent during the sign-up is
  no longer lost.

- **`USHABTI_SIGNUP`, `USHABTI_WEBHOOK_PRIVATE` and `DATABASE_POOL_MAX` in `.env` now reach the
  server with `docker-compose.prod.yml`.** Before, the file did not name them, so the server never
  saw them: sign-up stayed open with `USHABTI_SIGNUP=closed`, a private webhook stayed refused and
  the pool stayed at 12. If you closed sign-up this way, check it now: pull, run
  `docker compose -f docker-compose.prod.yml up -d`, and look for accounts you did not expect.

- **A value picked while a task is being archived stays on the panel.** A read
  of the task that crossed the value's save used to put the old value back
  until the panel was opened again. Now a read that crosses any of your own
  saves is thrown away and made again once the save is done.

- **A board read no longer fails with "terminated".** `board.mjs` sends a read once more when
  the connection drops halfway through the answer. It never sends a write twice.

- **A property never gets two options with the same name.** The server refuses
  a second option, or a rename, whose name is already there in any letter
  case, and says which one: "Priority already has an option named High."
  Two people, a quick double Enter or an agent can no longer make two
  "Blocked" columns.
- **Enter in a select picks an option and never makes one by mistake.** When
  two options matched what you typed, Enter made a new option of the typed
  words, and on a board grouped by it a new column. Now the arrow keys move a
  highlight, Enter picks the highlighted row, and a new option comes only from
  its own **Add** row, which a name that is already there never shows.
- **A long line in a description or a comment wraps.** Inline code, a long
  link and a code block used to make the text scroll sideways, which hid the
  end of the line. They now wrap as they do in the editor, on a phone too.

- **A text save no longer overwrites a change it did not see.** When two
  people edit the same title, description or checklist item, the second save
  is refused instead of silently winning. The field asks in place: it shows
  the saved text above your words, with **Keep mine** and **Take theirs**.
  An agent may send the text it started from and gets a `409` the same way.

- **A password a password manager fills is no longer lost.** A manager that
  writes the box without telling the page left it looking full, then emptied
  it on the next keystroke anywhere, and sign-in sent no password. Sign in,
  sign up, a reset link and the account page now read the box itself. The
  **Change password** button no longer greys out while a box looks empty; it
  says what is missing instead.

## 0.11.0 — 2026-09-22

### Added

- **Typing `@` shows who you can mention.** A short list opens beside the box,
  under it or above it when the box is near the foot of the screen —
  in a comment, in the title and the description of the panel, and in the box
  that adds a task to a column or a list. The agents come first, with a word
  beside any that is listening at that moment, then the people. The letters
  after the `@` narrow the list, the arrow keys move, Enter or Tab picks and
  Esc closes it. Picking writes the whole name, spaces and all, which is what
  an agent watching for its name reads.

### Fixed

- **The dev server can be reached by another name.** It used to block its own
  live-reload resources for any host but `localhost`, so the page never came
  alive and the login form posted as plain HTML with no error. Set
  `ALLOWED_DEV_ORIGINS` to the names, comma separated, and those hosts work.
- **The Show button beside a password is an eye.** It sits on sign-in, sign-up
  and the page a reset link opens, it is square and the height of the box, and
  it still answers to "Show the password" for a screen reader. The button
  itself was sound; a test now presses it on both forms and reads the field
  back, so a reveal that stops working is caught here and not in a browser.
- **A note you have not sent survives a closed tab.** The comment box writes
  nothing until you send it, so there was nothing for the hook that saves a
  field on leave to send, and a long note typed into a tab that then closed was
  gone. The words now wait in your browser, under one key per task of one
  project, and the box has them again when you open the task in the same
  browser. Sending the note throws the draft away, and so does emptying the
  box; so does the board, once the task the note sits on is gone, which means
  a task you delete and put back comes back without it. Nothing about it
  reaches the server. The comment box is the only composer that keeps a draft:
  the ones that add a task or an option write what they hold the moment you
  click away, so words put back in one of them would make a task or an option
  by themselves.
- **A long board keeps its order.** Adding tasks to the end of one board over
  and over used to lengthen the rank each task carries — one character every
  sixth task — until at about the 1,537th the search behind it gave up and
  stopped answering above the task before. From there the board read back in no
  order at all. The search now runs as far as the ranks it is given, and the
  end of a list is rewritten when a rank would reach 32 characters: one
  statement, about 256 rows, nothing that moves on screen. An old board with
  ranks already past the cap mends itself on the next task added to the end.
- **An edit is no longer lost when the tab is closed on it.** A field saves on
  blur, and a tab closed while the field still has the focus sends no blur, so
  the words went nowhere. One hook, `useSaveOnLeave`, sends what the blur would
  have sent on `pagehide`, with `keepalive` so the browser finishes it after
  the page is gone. It is not an autosave: it sends only what you typed in
  that tab, so a tab left open on a page somebody else changed puts nothing
  back. The task title, the description, a checklist item,
  the project name, key and time zone, a property name, an option name, a view
  name, a webhook address, the answer you type into the filter panel and your
  own name all use it. The value boxes of the task panel are the exception:
  one of them still loses what you typed if the tab goes while it has the
  focus.

- **A dying heartbeat no longer closes a hand-over.** `board.mjs beat` reports
  the run `lost` when it is killed with the session, so a card comes back the
  moment an agent dies. A worker that ended with `finish --to "review"`, or
  with `ask`, left its run waiting on purpose — and the beat, killed half a
  second later, wrote _"the agent was stopped"_ over it. Both doors are shut
  now: the beat and the watcher read the run once and say nothing when it is
  no longer running, and `PATCH /api/runs/{id}` refuses `lost` on a run that
  waits with `409 That run waits on purpose, so a lost report cannot end it.`
  The feed line also names the author of `lost` at last —
  _"shut down, and the run ended with it"_ where an agent said goodbye, and
  _"stopped answering, so the board closed the run"_ where the lease acted.

### Added

- **Write an agent's name where a task is born and it wakes.** The watcher's
  `mention` used to hear only a comment. It now also hears `@Name` in the
  title of a task a person creates, and in a title or a description a person
  changes, so a task can be handed to an agent as it is written. The
  prompt says where the name is, and an agent may take its own name out again
  with `board.mjs unmention <key>` once it has done what was asked. Only a
  person's words wake it: an agent's own task, edit or tidy-up wakes nobody.
- **A board comes in from Trello.** **Settings → Import**, owner only, takes a
  Trello JSON export: lists become the columns, cards become tasks in the order
  they had, with their labels, due dates, first member as assignee, checklists
  and comments. The page is the flow — pick a file, read the preview with its
  counts and its mapping, change where any list or label lands, then press
  **Import**. A name that matches an option the board already has is proposed
  against it; a property the file needs and the project has not got is made.
  Archived cards stay behind unless you say otherwise, and what will not come —
  attachments, custom fields, start dates, an archived list, everything in the
  history that is not a comment — is counted in a sentence before you press
  anything. Up to 5 MB and 2000 cards, written under one project lock in
  batches of 500. The same file twice makes nothing twice, and a webhook rings
  once for the whole import. Trello only; Jira is its own job.

- **A date rule in a filter can name a window of days, and stays true
  tomorrow.** `is within` sits among the date operators and swaps the date box
  for a list of words: **Today**, **Tomorrow**, **This week**, **Next week**,
  **The last 7 days**, **The last 30 days**, **The next 7 days**, **The next 30
  days** and **Overdue**. A week runs Monday to Sunday. The chip reads the way
  a person would — _Due this week_, _Due in the next 7 days_, and _Overdue_ on
  its own. **Overdue is before today and nothing else**: nothing on a task is a
  fixed field, so the board cannot know what done means; say "late and still
  open" with a second rule. A task added under a relative rule is written with
  no date, because which day inside the window you meant is a guess.
  Which "today" is the **project's**, not the reader's: a new **Time zone** row
  in **Settings → Project** (owner only, saving on blur, refusing a name the
  server does not know) says where the day comes from, and it is `UTC` until
  somebody changes it. The server works the day out when it reads the board and
  sends it with the answer, so no browser and no agent ever reads its own clock
  and everybody on one view sees one week. **This carries a migration**
  (`time_zone` on `projects`): run `npm run db:migrate`, which the image does on
  every start.

- **A task can say what it waits on.** It used to live in a comment, where
  nothing could read it. A task now names the tasks that block it, and the card
  wears one small grey chain beside its key — nothing more, because a board
  where half the cards are waiting still has to be readable. The panel holds
  the two short lists, **Blocked by** and **Blocks**, adding by the same box
  the filter uses and removing with a ✕ that asks nothing; on a task with no
  links yet the way in is **⋯ → Blocked by…**, so a task without them looks
  exactly as it did. **Blocked** joins the filter as a fixed word rather than a
  property. A circle is refused with one sentence — _USH-12 already waits on
  USH-71, so this would be a circle._ — worked out under the project lock.
  `POST /api/tasks/{id}/blockers` and `DELETE /api/tasks/{id}/blockers/{id}`
  both take an agent token, and `board.mjs link USH-71 --blocked-by USH-12`,
  `unlink` and `task` are the short way. A blocker stops blocking when it is
  over: archived, and also the one option the owner names under **Done when**
  in **Settings → Project**, which falls back to archived by itself when that
  property or that option is deleted. **This carries a migration** (the
  `task_links` table and `done_when` on `projects`): run `npm run db:migrate`,
  which the image does on every start.

- **A board reads on a phone.** Below 560 px the board draws one column the
  width of the screen and stops scrolling sideways, with a strip of column
  pills above it: a dot, the name and the count, the one on screen filled. A
  pill, a 60 px sideways swipe and the left and right arrow keys all reach
  another column, and all three move the same one thing. A board opens on the
  first column every time. There is no drag down here — a card moves by the
  grouping property in its panel, or by **Set…** on several at once — no column
  drag and no folding, and a fold made on a wider window is ignored rather than
  cleared. The check that picks a card is drawn without waiting for a hover
  wherever there is no hover to wait for. Above 560 px nothing changes.

- **A deleted task can come back for thirty days.** A delete now marks the task
  instead of taking it away: it leaves every board, list, search and count at
  once, and every route about it answers `404`. The delete says so in one line
  — _USH-14 deleted. Put it back from the Archive within 30 days._ — with no
  button on it, because the way back must not live in something that goes in
  five seconds. The archive page gained a
  second list, **Deleted, gone in 30 days**, newest first, with the days left
  and one **Put back** that returns the task whole, with the key it had. A task
  deleted while it was archived comes back archived. After thirty days a sweep
  takes the row for good, and it runs on a delete and on a read of that list,
  because there is no timer. `DELETE /api/tasks/{id}` answers
  `{"ok": true, "goesAt": "…"}`, and there are two new routes,
  `POST /api/tasks/{id}/restore` and `GET /api/projects/{id}/deleted`, both of
  which take an agent token. **This carries a migration** (`deleted_at` on
  `tasks` and its index): run `npm run db:migrate`, which the image does on
  every start.

### Changed

- **A big board mends its ranks in a moment.** The rewrite used to try one
  reach after another and write out every one of them in full, only to measure
  it and throw it away — 3.4 s of that on a board of 40,000 tasks, all of it
  while the project was locked and nobody else could add a task. It now works
  out how long a reach would be without building it, and builds once: 9 ms for
  the same board.
- **The end to end suite refuses a `BASE_URL` on a bare IP.** A production
  build sets the session cookie `Secure`, and Playwright's request context will
  not send a `Secure` cookie to an IP address, so the specs that read the API
  that way used to fail one by one with nothing that named the cause.
  `playwright.config.ts` now stops at once and says to use `localhost`.
- **The top bar stays inside itself while cards are picked.** With a long
  project name and a long person's name the bar ran up to 174 px off its own
  side between 560 px and 900 px, and the box that finds a task was squeezed
  to a border and its padding. Below 900 px the box and the two links to other
  pages now give their room to what is picked, as the project name already
  did; above it the person's name shortens like every other name on the bar.
  The box keeps a floor of 88 px at every width it is drawn at, instead of
  losing 23 px of it on one pixel of window at 561 px.

- **A small tablet keeps the names in the top bar.** The project name and your
  own name used to go at 560 px, where the bar still had 118 px of room. They
  go at 520 px now, which is where the room runs out, and between 520 px and
  560 px the box that finds a task shortens first rather than the names.

- **The `deleted` activity line says which way round it went.** `kind` stays
  `deleted` for a delete and for a put back, and `data` now carries `action` —
  `deleted` or `restored` — beside `key`, `title` and `goesAt`, which is null
  on a put back. A webhook receiver watching `deleted` now hears a task coming
  back as well and has to read the action.

- **Pick several cards and set one property on all of them.** Hover a card and
  a check appears in its corner; `x` picks the one the cursor is on, and
  Shift-click picks a run inside one column. A bar in the top bar says how many
  are picked and offers **Set…**, which asks which property and then what about
  it, and writes every picked card in one call —
  `POST /api/projects/{projectId}/tasks/values`, which an agent may make too.
  Escape, the ✕ or a change of view ends it.

- **Archive the tasks you picked, and pick on a list.** The bar gained
  **Archive**, which asks in the bar itself — _Archive 3 tasks?_ — and then
  takes them off the board in one call and ends the pick. A list picks the same
  way: the check sits in the gutter before the key rather than as a column of
  its own, `x` picks the row the cursor is on, and Shift-click picks a real
  range down the whole list, because a list is one column of rows.
  `POST /api/projects/{projectId}/archive` now takes `taskIds` beside the
  property and value it already swept a column by. It stays a person's route,
  and the count it answers is how many tasks really went, so archiving a task
  that is already archived costs nothing.

- **A page lists the archived tasks.** **Archive**, in the top bar beside
  **Settings**, opens every archived task of the project, newest first, with
  the key, the title and when it went. **Put back** on a row returns one to the
  rank it never lost. The key and the title open the task, and a box narrows
  the list by key and title. A search and the task's own link were the two ways
  back to one before this, which is enough to find a task you can name and
  nothing for one you cannot. To make room for the link, a screen 520 px wide
  or narrower now leaves out the project name in the board's top bar — the
  mark beside it says the same thing — and your own name beside your avatar,
  on every page that draws the user menu.

- **A run can end by handing over.** A worker whose pull request is open has
  finished its session, but not the task, and the card used to go quiet while
  a reviewer worked. `board.mjs finish USH-14 --to "review"` ends the session
  and leaves the run waiting instead: the card reads **Waiting for review** and
  says how long it has waited, the board leaves it alone exactly as it leaves a
  run that asked a person a question, and the Agent tab says who has it. The
  next agent that claims the task closes the hand-over as done and opens its
  own run, so one task still holds one open run. Take over ends it as it ends
  any other. Nobody is told and nothing is reserved: `<who>` is a word on the
  card, not a member of the project. No migration.

- **A long step no longer reads as a dead agent.** An agent can say how long
  its next word will take — `step USH-14 --say "Running the suite" --for 45` —
  and the board waits that long, up to an hour, before it closes the run as
  lost. Its next report puts the ordinary thirty minutes back. A heartbeat
  still cannot hold a card open. This release adds a column to `agent_runs`,
  so run `npm run db:migrate` before you start it.

- **A webhook rings when something changes.** An agent waits on the stream,
  but a serverless function, a CI job or a chat bot has nowhere to wait from,
  so it had to poll. **Settings → Webhooks** is a new page, the owner's alone:
  give a URL, copy the secret it shows you once, and press **Send a test** to
  watch the row say _delivered 2s ago_. Pick which kinds ring it — the words
  the activity feed already uses — or leave it at **Everything**. What arrives
  is the doorbell the stream rings, written down: the kind, the task key and
  the moment, and never the change itself, so the receiver reads the board for
  the rest. Each body carries `X-Ushabti-Signature: sha256=…`, an HMAC-SHA256
  over the timestamp and the body, and `docs/webhooks.md` has a receiver's
  check in ten lines of Node with a known answer to test it against. A failed
  try is made again after a minute, five minutes and half an hour, and then
  dropped — the feed is the way to catch up. Nothing waits for the network: a
  change writes one row per webhook and returns, so a receiver that is down
  costs one INSERT and slows nobody's board. **Roll the secret** makes another
  one, once. The last twenty deliveries of each webhook are kept. A webhook
  cannot be pointed at a **loopback, private or link-local** address, or at a
  URL carrying a name and password: a board that called those would tell its
  owner what else is on the network it runs in. The address is checked when it
  is saved and again before every try, resolving the name each time, and the
  refusal is a plain sentence in the row. Set `USHABTI_WEBHOOK_PRIVATE=1` on
  the server when the receiver really is on that network.
- **Archiving a whole column now writes its lines through the one funnel.**
  It wrote them straight to the table, which was invisible until there was
  something hanging on the funnel: a swept column rang no webhook. The rows
  are the same; the road is the one every other change takes.

- **A run that is over can still be read.** The Agent tab of a task used to
  exist only while an agent was working, and a run took its plan and its log
  away with it when it closed. The tab now stays for as long as the task has
  ever had a run. Under the open one — or alone, with nothing pulsing — it
  lists the runs that are over, newest first: who, when it started, how long it
  ran, how it ended and what it set out to do. Press a row and that run's plan
  and log open in place, as they were left. Nothing changed on the card. An
  agent reads the same list in `pastRuns` on `GET /api/tasks/{taskId}`, and one
  of those runs in full at `GET /api/runs/{runId}`.
- **A board can be sorted, as a list can.** A **Sort** button beside **Filter**
  opens a list of everything a card carries: press one and every column draws
  its cards in that order, press it again to turn the order around, and a third
  time for the order the board itself keeps. The chip the list already drew is
  now drawn on a board too, and its ✕ is the other way back. A sort writes
  nothing, so while one is on a card cannot be dragged to another place inside
  its column — it can still be carried to another column, which writes that
  column's value and leaves every rank alone.
- **An agent can tick a checklist item.** `board.mjs check USH-14 "the item"`
  added one and nothing ticked it, so an agent that met an acceptance criterion
  had to call the API by hand. `--done` now ticks the item those words name —
  the whole text, or one part of it that fits only that item — and `--undone`
  puts it back. Words that fit nothing, or that fit two items, tick nothing and
  print the checklist instead, because a tick on the wrong criterion says work
  is finished that nobody has done.
- **A filter you add is yours; one press puts it on the view.** A rule you add
  through the Filter pill narrows your screen and nobody else's. It is saved
  against you and that view, so it survives a reload and follows you to another
  browser. A view may still carry rules of its own, which everybody sees; the
  board shows those plus yours, and yours only ever narrow further. The chip row
  says which is which: the view's chips, a thin divider, then yours, **Clear**,
  and a muted tail — _Only you see this — Put on the view_. **Put on the view**
  copies your rules onto the view for the whole team in one write, and any
  member may press it. Removing one of the view's chips asks in the chip itself
  first: _Remove for everyone?_ On a phone the row scrolls sideways and the tail
  shortens. An agent has no rules of its own and reads only the view's, which is
  what the team shares. This answers the fault where a member who filtered to
  their own name re-filtered the board for everybody, live.
- **There is a way back into an account with a forgotten password.** There is
  no email in Ushabti, so the way back is a person who can vouch for you: the
  owner of a project you are in. **Settings → People** now carries _Reset
  password_ on a member's row. It asks first — "Make a reset link for Ada? It
  signs them out everywhere once used." — and then shows one link, with a copy
  button, readable there and never again. The owner sends it by whatever
  channel the team already has. The person opens it, types one new password,
  and is signed in; every other session of that account ends in the same
  breath. A link works once, lasts 24 hours, and is put out of use by a newer
  one for the same person. Used, old, replaced or invented, it says one
  sentence — "This link does not work any more. Ask the owner of your project
  for a new one." — and never whether an account exists. The token is stored as
  a digest, exactly as an agent token is, and carries its own prefix, `ushr_`,
  so a leaked link and an agent token are told apart at a glance. Ten dead
  links from one address in ten minutes are answered `429`, counted on the page
  as well as on the route. Only a person, and only the owner, can make one: an
  agent can neither make a link nor use one.
- **A task can be archived, and put back.** _Archive task_ in the task panel
  takes a card off every board and every list and keeps everything on it: the
  values, the checklist, the comments, the history and the link. The panel then
  carries one row — "Archived 3 days ago · Put it back" — and putting it back
  returns it to the rank it never lost. A search still finds an archived task
  and says _archived_ on the row, which with its link is the way back to one.
  **↓** on a column header archives everything in that column at once, after a
  question in the header that names the count, and the board says how many
  went. Archive is now the everyday way
  to make a task go away; delete stays for a mistake. An agent may archive the
  task it finished — `board.mjs archive USH-14` — but only a person can sweep a
  column.
- **A guessing attack is slowed.** Ten failures inside ten minutes are answered
  `429` with a `Retry-After` header and one sentence the sign-in and sign-up
  forms show inline: "Too many tries. Wait 8 minutes and try again." Sign-in is
  counted per address and per email, sign-up per address, and a bad agent token
  per address, which covers every JSON route at once. Only failures count: a
  sign-in that works counts nothing and clears the count for that email, and a
  token that works is never counted and never slowed. The count lives in the
  memory of one process, which is enough for the one server the image is built
  for; the self-host page says so.
- **A column can be folded to a strip.** The **«** in a column header turns it
  into a narrow strip that still shows its name and its count; pressing the
  strip opens it again. A card dragged onto a strip lands at the end of that
  column, and the arrow keys step over it as they step over an empty one. The
  fold is kept in your browser, per view, so it survives a reload and changes
  nothing for anybody else.
- **The owner can invite a person who has no account yet.** Adding an unknown
  email in Settings → People remembers it as an invite; the person joins the
  project the moment they sign up with it, through a closed board too. The row
  shows _invited_ until then, and the owner can withdraw it. Before, a closed
  board told the owner "ask them to register" and the person "ask the owner".
- **`n` makes a new task.** On a board it opens the composer at the top of the
  column the cursor is in, or the first column; on a list, at the end. It stays
  out of a field you are typing in and out of the task panel.
- **An agent can wait for work.** `board.mjs watch` holds the board's stream
  open and starts a harness session — Claude Code, Codex, pi, OpenCode, any
  command that takes a prompt and exits — when a task is assigned to the agent,
  when a person mentions it in a comment, or, if you ask for it, when a person
  creates a task. It claims the task first, so the card shows life within a
  second, and it stops the session when somebody takes the card over.
- **The board says which agents are listening.** An agent holding the stream
  open wears a ringed avatar in the top bar, and its token reads "listening
  now" in Settings → People. An agent that is away draws nothing.
- **An agent can ask a question and wait.** Its run turns to _waiting_: the card
  shows the question and how long it has waited, the Agent tab says to answer
  in a comment, and the comment box says whom you answer. The board never
  closes a waiting run for silence. The answer wakes the agent again.
- **A comment can become the description.** An agent that refines a task a
  person already described posts its draft as a comment; "Use as description"
  makes it the description, and asks first when that replaces words.
- **An activity feed for agents.** `GET /api/projects/{id}/activity?after=…`
  returns what happened after a moment, so an agent that was away catches up.
- **`board.mjs` can `check`, `describe` and `ask`.** `describe` refuses to write
  over a description a person wrote.

### Changed

- **`npm run start` now serves the build the image serves.** It was
  `next start`, which printed "next start does not work with output:
  standalone" and then served a slightly different server. It now runs
  `node .next/standalone/server.js`, the one the image runs, after copying the
  static files where that server looks for them. `PORT` picks the port and
  `HOST` the address, which is every interface unless you say otherwise. One thing to know: that server carries the
  copy of `.env` the build made, not the file on disk, so edit `.env` and you
  must build again or pass the setting on the command line.
- **A row of a task's run history is lighter, and the list is ordered by when
  each run started.** `pastRuns` on `GET /api/tasks/{taskId}` no longer carries
  `stepsTotal`, `stepsDone` or `lastLog`: nothing drew them, and filling them
  read the plan and a log line of twenty runs on every task read. A whole run,
  counts and plan and log, is still `GET /api/runs/{runId}`.
- **A property is dragged into place in Settings → Properties.** Each row has a
  grip on its left, as a view's row does. Space lifts the row, the arrows move
  it, Space puts it down. The ↑ and ↓ buttons are gone: the grip is the same
  route by keyboard, and two ways to do one thing is one too many.

### Fixed

- **A run history row no longer says the board closed a run it did not.**
  `lost` is written by two different things: the lease, when a run has said
  nothing for thirty minutes, and an agent itself, as its last message when it
  is being shut down. The row read both as the first, so a run whose agent was
  killed six minutes in read as one that had stopped answering for half an
  hour. A row whose run ended inside its lease now reads **shut down**; one the
  lease really closed still reads **lost**. It is worked out from the two
  moments the row already carries, so old runs read right too and nothing has
  to be written again.

- **`/` reaches the search box while cards are picked.** Below 900 px the pick
  bar takes the box off the top bar, and the key went on asking for a box
  nobody could see, so it did nothing at all. It now leaves every picked card
  out and puts the cursor in the box, on one press: a search hides nothing and
  ends by opening one task. The check in a list gutter also holds the 24 px
  square a finger needs where there is no hover, as the check on a card does;
  the check itself is the 14 px it was.

- **An id that is not a UUID answers `400`, not `500`.** Every id column is a
  UUID, so Postgres refused to cast a word like `not-a-uuid` and the refusal
  reached the caller as `500 Something went wrong on the server.` — our fault,
  for a request that was merely wrong. One helper now reads the shape before
  the database sees it, and every route that takes an id goes through it, in
  the path and in a body alike: `400 That is not a task id.`, with `run`,
  `view`, `project`, `property` and the rest in place of `task`. Upper case
  passes, because Postgres reads a UUID either way. `404` still means a real id
  that names nothing.

- **Escape in the task title throws the edit away.** Escape was meant to drop
  what you had typed, but it blurred the box, and a blur is what saves a field.
  The old title came back on screen while the new one went to the server, so
  the words returned on the next read. Escape now writes nothing and the title
  stays as it was. The description editor already behaved, and a test now holds
  both to it.

- **Settings → Views fits a phone.** On a narrow screen a view row put
  everything on one line, so a name box fell to 18 px and the word in it was
  cut. The row now uses two lines, as a property row does: the grip, the name
  and the row's buttons on the first, **Shows as** and **Columns by** on the
  second. The colour swatch and the ✕ of an option, 11 and 15 px, now hold a
  24 px square for a finger; the colour and the mark stay about the size they were.

- **The grips in Settings are easy to catch on a phone.** The grip on a
  property row and on a view row was 13x20 px, under the 24 px a finger needs,
  so a miss landed in the name box. The button is now a 24x24 px square. The
  six dots did not change.

- **`board.mjs check` reads the flag in either place, and refuses an empty
  item.** `check USH-14 --done "the item"` gave the item to the flag and then
  said there was no item at all, so an agent had to know that flags come last.
  A switch — `--done`, `--undone`, `--held`, `--free`, `--once` — no longer
  takes the next word. And a term of only spaces matched every item, so on a
  one-item checklist it ticked that item without being asked; it is now refused
  like a missing one.
- **A reset link now leaves a record.** The row that holds a link is swept away
  as soon as the link is spent or replaced, so afterwards nothing said that the
  owner had ever handed out a way into somebody's account. Making a link now
  writes a line on the project's activity — who made it, and who it was for. No
  screen draws it yet; an agent, or anything that reads the API, gets it from
  `GET /api/projects/{id}/activity`. The link itself is never in it.
- **A property you change on an archived task stays changed.** An archived task
  has no card, so its panel draws its values from its own read of the task. The
  change was saved, and the screen then went back to the old value, which read
  as a click that did nothing. The panel now keeps that answer up to date, as
  the board does for a card.
- **A value the server refuses goes off the screen again.** The panel draws a
  value the moment you pick it, and the board puts itself right when the write
  is refused. The panel did not, so on an archived task — where the panel is
  the only place a value is drawn — the message said the change had not saved
  while the new value sat there. The panel now reads the task again when a
  write is refused, so the value you see is the value that is kept.
- **An open task panel follows what somebody else does to it.** A task another
  person archived, or put back, while your panel was open left the panel as it
  was: no archived row, and _Archive task_ still in its menu until you loaded
  the page again. The panel now reads the archived word from the board, which
  the stream keeps fresh, so it arrives with every other change. A link to an
  archived task also drew nothing until its own read landed; the key, the title
  and the archived row are now there at once, with _Loading_ under them.
- **Archiving a task twice keeps the moment it first went.** A second _Archive_
  on an archived task used to write the moment again and add a second line to
  its history, so a retry lost the day it really left the board. Putting a live
  task back wrote a line for nothing in the same way. Both now say what the
  task should be rather than what to do to it: a call that changes nothing
  answers the same and writes nothing at all.
- **The board no longer counts every value on every read.** The number the
  question before a property delete names — "5 options and 42 values go with
  it." — rode on every board load, for every property, for a number that is
  read once a month. The question now asks for it when you press the row, and
  says _Counting what goes with it…_ for the moment it takes.
- **A handful of smaller ones.** A board read makes one round trip fewer; a
  used or expired password reset link is swept away when the next one is made,
  instead of sitting in the table for ever; and two end-to-end tests that could
  fail a correct build no longer can.
- **A rule of yours can no longer contradict the view's.** Picking a property
  the view already filters used to start a second, blank rule beside it:
  answering it emptied the board with two chips that fought each other and
  nothing that said why, and **Put on the view** then handed both to the team.
  The panel now says it where you pick the property — _The view already filters
  Priority. Remove it for everyone first_ — and writes nothing. **Put on the
  view** says the same and keeps your rules where they are. The way out is the
  ✕ on the view's own chip, which asks for everybody first.
- **The filters you add hold still when one is refused.** Writing a rule
  through the API about a property the view already filters is now refused
  there too, with the same sentence, so no screen can be narrowed past the way
  back. A refused **Put on the view** no longer shows the contradicting board
  for a moment before it snaps back: the board waits for the answer, and says
  what the answer was. Escape out of _Remove for everyone?_ puts the focus back
  on the chip you pressed, so the next Tab carries on from the row instead of
  the top of the page.
- **A pause completes.** `board.mjs pause` reports that the agent stopped,
  waits, and reports that it runs again when a person presses Resume. The
  shipped client could not send the status that clears a pause, so the panel
  said "It answers on its next report" for ever.
- **The stream says ready only once it is listening.** It used to send `ready`
  before it subscribed, so a change in that gap was never announced to a client
  that read the board on `ready`.

## 0.10.0 — 2026-09-16

### Changed

- **A comment reads like a description.** It is markdown too, drawn by the same
  renderer: a list is a list, `code` is code, and a long note has paragraphs.
  Nothing changes about what is stored, so every comment already written reads
  better the moment the panel opens. The composer says so under the box.

### Fixed

- **No env file reaches the image.** Next copies `.env` and `.env.production`
  into the standalone output, and only `.env` was ignored. A `.env.production`
  sitting beside the Dockerfile shipped in the public image. Every `.env*` is
  now out of the build context and out of the repository, except the example.
- **A missing `DATABASE_URL` says so at the start.** In production the server
  fell back to the development URL and died later on a refused connection,
  which named the port and never the cause. It now stops with
  `DATABASE_URL is not set.` The build still passes with no database at all.

## 0.9.0 — 2026-09-04

### Added

- **Find a task from the top bar.** A box beside the project name answers as you
  type: by the key a person reads on a card — `DP-4`, or just `4` — by words in
  the title, and by words in the description. Press `/` from anywhere on the
  board to reach it, the arrows to move down the hits, Enter to open one. A hit
  found only in a description carries the line it was found on, so a row always
  says why it is a hit.
- **A search reaches past the filter.** It looks at every task in the project,
  because it hides nothing and ends by opening one task. A hit the view is not
  drawing says **not in this view** on its own row, so a key somebody sent you
  still opens on a filtered board instead of quietly finding nothing.
- **The views can be put in order.** Drag a pill along the strip at the top of
  the board, or a row by its grip on the settings page: it is one order, so
  moving a view in either place moves it in both. The settings page answers the
  keyboard as well — Space lifts a row, the arrows move it, Space puts it down.
- **Any view can be made the main one.** The settings page gives the word to
  another view in one click. The main view is the one a board opens on when
  nobody has picked one, and the one view that cannot be deleted, so the word
  is given rather than taken away: naming a new main view takes it off the old
  one. Only the owner can, as with deleting a view.

## 0.8.0 — 2026-09-02

### Added

- **A view can be a list.** A view was always a board grouped by one property.
  It now has a kind: a **board**, which is what every view was, or a **list**,
  which draws one row for each task in the one order every view shares. Choose
  it when you make a view — the `+` in the view strip asks "Shows as" before it
  asks what the columns are — or change it later in **Settings → Views**. A list
  pill carries three lines where a board pill carries a dot.
- **The list is where the card order lives.** Every view in a project shares one
  order, and until now no screen showed it: a board only ever draws part of it,
  so nobody could see the order they were all sharing. Drag a row, or lift it
  with Space and move it with the arrows, and the boards move with it.
- **The columns of a list are what a card carries.** They come from
  **Settings → Card view** — the same rows, in the same order, drawn by the same
  chips. Take a property off the card and it leaves the list in the same breath.
  The key and the title open every row and stay put while a wide list scrolls
  sideways; a row that has no value for a column draws nothing, exactly as a
  card does.
- **A list can be made on a project with nothing to group by.** A board is its
  columns and cannot be, which used to make the `+` a dead end on such a project.
- **Press a heading to order a list by it.** Once for smallest first, again for
  largest first, a third time for the order the board itself keeps. A select
  orders by its own option order — Urgent above Low, not alphabetically between
  High and Medium — a multi-select by its highest option, a checklist by how far
  along it is, and a number by its size rather than its digits. A task holding
  nothing for that column goes last whichever way the order runs, and two that
  compare the same keep the rank they had.
- The order is the view's, so everybody looking at that view sees it, and it
  survives a reload. It **writes nothing**: the rank each task carries is
  untouched, so every board goes on showing what it showed before.
- **A sorted list cannot be dragged, and says so.** A chip above the list names
  the column, and its `✕` gives back the order — and the drag — in one click.

### Changed

- Changing a view between a board and a list asks nothing and loses nothing. A
  board keeps the property it grouped by, unread, so turning it back restores
  the same columns.
- A property can be deleted while a _list_ remembers it. Only a board is counted
  now, because only a board reads one.
- A colour-only chip carries its name in a list. On a card the title above it
  says what it belongs to and room is scarce; a column's heading names the
  property, never the value, so a row of bare squares says only that the task
  has one.
- Adding a task to a filtered list fills in what the filter asks for, including
  the property a board would have left to its columns.

### Note for anyone upgrading

This release adds a column to `views`, so run `npm run db:migrate` before you
start the new image — the published image runs its migrations itself. Every
view you already have reads as a **board**, so nothing on your screen changes
until you make a list or turn one of them into a list.

## 0.7.0 — 2026-08-27

### Added

- **A card view page in settings.** `…/settings/card` says what a card on the
  board carries. Every row is one thing a card could hold — your properties,
  plus the five parts a task has of its own: its ID, its title, its
  description, its checklist and its comment count. Open a row and say where it
  sits — the edge stripe, either end of the header, the body, either end of the
  footer, or nowhere — and how it reads: a colour, a name, both, a face, a
  boxed word, one line or two. It saves as you click, and the card beside the
  rows is the board's own card drawing your own tasks, so the preview cannot
  drift from the board.
- **An edge stripe.** A band of colour down the left of a card, one property at
  a time, and only a property that has colours of its own.
- **The description can sit on a card**, one line or two. It never could before.
- `PATCH /api/projects/{projectId}/card-view` writes the whole card view, or
  `null` to go back to the default. People only: an agent that lost its token
  would otherwise rearrange every card on the board.
- **The task panel is as wide as you drag it.** Its left edge is the handle —
  the arrow keys move it too — and the width it is left at is the width every
  task opens at, on this browser. A strip of the board always stays, whatever
  the window.

### Changed

- **A task's link carries the key on its card.** `?task=DP-4`, in place of a
  uuid nobody can read or say out loud. A link written before this still opens
  its task.
- **The task panel wears the colour of the card it opens**: the edge stripe, or
  the first colour the card leads with, asked of the card view rather than
  chosen by the panel. Move the edge and the panel moves with it. The priority
  is no longer said again in a pill at the top of the panel — it is a property
  row there, like every other field.
- **"On card" on the Properties page now writes the card view.** It is the
  short answer to the same question: off the card, or back where its type
  belongs. `showOnCard` on `PATCH /api/properties/{propertyId}` still works and
  means exactly that. Nothing writes `config.showOnCard` any more; an older
  project's value seeds the card it starts with.
- **A card no longer decides anything for itself.** It used to pick a lead
  select, draw multi-select values as dots and drop the grouping property.
  Those are now rows in the card view, and a new project starts with exactly
  the card the board drew before. One change is visible: the grouping property
  of a view no longer appears on the card when you switch to another view. It
  is off the card until somebody puts it on.

### Fixed

- **A click made in the first moment after a board loaded could be undone.**
  The event stream asks for the board the instant it connects, and that answer
  was still in flight when the click wrote. It landed afterwards and put the
  board back as it was, with nothing on screen to say so. A read that started
  before a write of this tab's own is now thrown away.

## 0.6.1 — 2026-08-27

### Fixed

- **Every count on a card read zero until the card was opened.** The board
  counts comments and checklist items in a subquery, and the task it counted
  for was written without naming its table. Inside the subquery that bare name
  belongs to the other table, so the count asked whether a comment is its own
  task and answered zero, every time. Opening a task then handed the real
  numbers to the card behind the panel, which is why the number looked like it
  only arrived on open. The project list counted its tasks and its people the
  same way and showed zero for both. The end to end test that covered this
  passed all along: it read the card the panel had already corrected. It now
  reads the board the server draws.

### Changed

- **The comment count on a card is drawn, not typed.** The emoji is gone. The
  count carries a hairline speech bubble, eleven pixels of inline SVG in the
  same muted mono as the checklist ratio beside it.
- **The development server listens on 3050.** 3000 is a busy port on a working
  machine. `npm run dev`, the compose file, the dev image and the Playwright
  default moved together, so development holds one number. Nothing changed for
  a running instance: the shipped image, `npm run start` and the production
  compose still listen on 3000, and so does CI.
- **The README points at the documentation site** from the top, next to what
  Ushabti is, instead of only from a badge and the last section.

## 0.6.0 — 2026-08-26

### Fixed

- **A column full of tasks scrolls instead of squashing its cards.** Past about
  a dozen cards every card in that column was pressed flat until the titles
  were unreadable. The column body always could scroll; a card clips its own
  content, which let the layout shrink it to nothing first and never reach the
  scroll.

### Added

- **A documentation site**, at
  [jaklimoff.github.io/ushabti](https://jaklimoff.github.io/ushabti/). The
  guides, the whole JSON API and the agent protocol, in one place and
  searchable. It covers what the README has never had room for: every property
  type and what it holds, the whole keyboard model, what a filter does to the
  columns, every route with its fields and its real error messages, and the run
  protocol an agent has to speak — claim, report, beat, close.

  It lives in `website/` and is built by GitHub Actions on every push to `main`.
  This file, the roadmap, the contributing guide and the security policy are
  read from the repository at build time, so a release note is written once and
  never drifts.

## 0.5.0 — 2026-08-25

### Added

- **Filters inside a view.** A view can now show only some of its tasks. The
  **Filter** button in the view strip asks which property, and the rule it makes
  appears as a chip on a line of its own under the strip — a line that exists
  only while the view is filtered, so an unfiltered board looks exactly as it
  did. Click the chip to change the rule, press its ✕ to remove it, or **Clear**
  to remove them all. Every property type can be asked about, because no field
  on a task is hardcoded: an option, a member, a word in some text, a number
  over or under, a date before or after, and "empty" for anything that can hold
  nothing. Every rule has to pass; a filter narrows, it never widens.

  The rules belong to the view and save the moment you make them, the same way
  the grouping property already does. The strip counts what you are looking at —
  `12 of 40 tasks` — so a board can never quietly be a part of itself.

  Adding one is two answers in a panel that does not move: which property, then
  what about it. Picking the property writes nothing — the board cannot know
  which priority you meant, so it does not guess one and hide half the cards
  while you decide. The panel stays open after the first value, because a rule
  usually names more than one; `‹` goes back, and Escape puts the panel away and
  keeps what you typed, because nothing in this product has a Cancel.

  Five things a filter is usually allowed to get wrong, and does not here:

  - **"is not" keeps the empties.** "Priority is not High" shows a task with no
    priority, because a task with no priority is not High. Jira drops those and
    hands people an incomplete board they believe is complete.
  - **A card added under a filter is not hidden by it.** The composer fills in
    what the filter asks for and says so before you press Enter — `Enter to add
· sets Priority Urgent`.
  - **A column you cannot drop into is not drawn.** A rule about the grouping
    property takes its columns with it, so a card can never vanish where it
    landed. A new column made under such a rule joins the rule instead of
    disappearing the moment it is named.
  - **A rule whose property or option was deleted goes with it.** Nothing tidies
    a view up when a property goes, so the rules are read afresh every time.
    A filter nobody can see never keeps hiding cards.
  - **A question with no answer is not a rule.** It lives in the panel until it
    means something, so nobody else on the board sees a half-made filter, and
    taking the answer back takes the rule with it.

### Changed

- **A column cannot be dragged while a rule hides its neighbours.** The order of
  the columns belongs to the property and everybody shares it, and a drop can
  only name the column it landed after. Through a filter that would rank the
  option after a column somebody else cannot see, and move it on their board
  too. You cannot reorder a list you are only shown part of.

## 0.4.0 — 2026-08-23

### Added

- **The board, with the keyboard alone.** One card carries the cursor and is
  the board's only tab stop, so `Tab` reaches the board in one press instead of
  one press for every card. The arrow keys move the cursor from card to card and
  across columns, holding its place in the column and stepping over a column
  with no cards; `Home` and `End` reach the ends of a column; `Enter` opens the
  card. `Space` still lifts it, and while a card is lifted the arrow keys belong
  to the drag, as before. The card you are on now says so: it wore no ring at
  all, and on a board of forty cards the keyboard drag was a promise nobody
  could find.
- **A link to a task, in one click.** The key at the top of the panel — `USH-14`
  — copies the link to that task, and the ⋯ menu says **Copy link** for anyone
  who does not think to click a label. The link opens the board with the task
  open, which the address bar already did; nothing told a person that, and
  nobody copies an address bar with a drag on a task board.

### Fixed

- **A lifted card no longer jumps over an empty column.** 0.2.1 fixed this for
  the pointer and said the keyboard was fixed with it. Only half of it was. The
  drop target is one decision and where the arrow key puts the card is another,
  and the second one still asked dnd-kit, which scores by the distance between
  corners: an empty column is as tall as the board, so its two bottom corners
  sit far below and a small card one column further over won the sum. Sideways
  the board now works the columns out for itself — the nearest one that clears
  the card, cards or no cards — and keeps the height the card was at.

## 0.3.0 — 2026-08-23

### Added

- **A run that stops answering closes itself.** A killed agent used to leave a
  card reading "active" for ever, because the server cannot see another
  machine and nothing ever wrote that run again. Now the board counts the
  agent's reports: after six minutes of silence the card says how long ago the
  agent last spoke instead of how long it has worked, and after thirty it
  closes the run as **lost** and gives the task back. Only **Take over** could
  clear a dead run before.
- **A heartbeat, so that a long build is not a dead agent.** Run
  `board.mjs beat USH-14 &` beside the work and it sends `{ "beat": true }`
  every two minutes. A beat says the process is alive and writes nothing else —
  no step, no log, and not the clock the thirty minutes counts, so a heartbeat
  left running by a killed session can never hold a card open. An agent that
  beats without reporting reads as **quiet**; one that does neither reads as
  **silent**. Killed with its session, the heartbeat closes the run on the way
  out.
- **An account page**, at `/account`, reached from the menu behind your avatar.
  Change your name, pick your colour from the palette, and change your
  password. It also counts your other live sessions and can end them all,
  which — with no password reset in the product — is the only lever a person
  has after a password they no longer trust. Nothing about a person could be
  changed before: a name typed once at registration was permanent.
- **Settings is four pages behind a rail** — Properties, Views, People,
  Project — each with its own address. `docs/agents.md` and the shipped skill
  both told people to open "Settings → Agents", which was not a place: it was
  a section two and a half screens down a single scroll.
- **Settings → People → Connect** replaces "Issue token". It hands over the
  token with a copy button and the three commands that put it to work, each
  already carrying this board's own address, and then says **Waiting for the
  first call…** until the token is used. The skill is served from the board
  itself at `/skill/SKILL.md` and `/skill/board.mjs`, so the instruction is
  true for anybody running the image rather than the repository.
- **Settings → Views can create a view.** The section named Views could rename,
  regroup and delete one, but not make one.
- **A new board says where its columns come from**, and stops saying it as soon
  as there is a task.
- **Loading states** for the board, the project list, settings and the account
  page. There were none; a slow query looked like a click that had not landed.
- **`USHABTI_SIGNUP=closed`** stops an instance taking new accounts.
- **`components/ui/`** — Button, Input, Field, Card, Row, Tag, Toasts,
  EmptyState, ConfirmRow, CopyField, Skeleton, StatusPage — behind a token
  scale for control height, radius, type and space. The same button used to be
  declared three times at three geometries, and the same input at 28, 30 and
  34 px.
- **Agents.** A project can now have machine members. An agent is a member like
  any other: it holds a person property, writes comments and appears in the
  activity log. Two things are its own — it signs in with a token instead of a
  password, and while it works it opens a _run_ on a task.
  - **Settings → Agents.** The owner creates an agent, issues a token and
    revokes it. The plain text of a token is shown once and stored as a digest.
  - **The whole JSON API accepts a token.** `Authorization: Bearer ush_…` works
    on every route the browser uses, so an agent reads and writes exactly what
    a person can, in the project the token belongs to and no other.
  - **A run makes the work visible.** While a run is open the card carries a
    strip along its bottom: the agent's name, the line it last reported, the
    time it has been going, and a bar that scans while it lives. The task panel
    grows an **Agent** tab beside Comments and Activity — its dot pulses while
    the run is live — holding the plan with its steps, the run log and the
    buttons.
  - **Pause, Stop and Take over.** Pause and Stop are requests: the agent reads
    them in the answer to its next report and obeys. Take over is not a
    request — it ends the run at once and gives the card back. Dragging a card
    an agent holds takes it over as well.
  - `docs/agents.md` has every call, and `examples/agent.mjs` is a working
    agent in about a hundred lines.
  - **A skill**, in `examples/skill/ushabti/`. Copy it into `.claude/skills/`
    and Claude Code can work on the board: `list`, `claim`, `step`, `set`,
    `comment`, `finish`. It takes property and option **names**, not ids, and
    refuses an unknown one with the real choices, so an agent cannot bake a
    board's ids into itself.
- A cleanup workflow. It drops the caches of a pull request when the pull
  request closes, drops caches that nothing has read for a fortnight, and drops
  container versions that no tag can reach. Nothing that carries a tag is
  touched.

### Changed

- The image is 308 MB, down from 775 MB, and the two architectures build side
  by side on runners of their own architecture instead of one runner emulating
  the other. The tag build took 9m42s, of which 8m58s was the emulator.
- The end to end tests now run against the production build, not `next dev`.
  CI already made that build and then threw it away, so the tests never touched
  what the image ships, and every route paid for its first compile inside a
  test. The step is 24s where it was 86s, and `e2e/global-setup.ts`, whose only
  job was warming those compiles, is gone.
- Playwright's browser is cached between runs, keyed on the Playwright version.
- CodeQL runs on `main` and weekly, not on every pull request. It takes about
  seventy seconds and has never held a change back.
- The image build writes `mode=min` build cache, scoped per architecture, where
  it wrote `mode=max` for both. `max` stored every layer of every build stage
  and filled the whole 10 GB repository cache in a day, which evicted the npm
  cache and then evicted itself.

### Fixed

- **The settings page showed no errors at all.** It called `notify()` on eight
  failure paths and never rendered the toasts, so adding a member by an email
  nobody had registered — which is how it always goes the first time, because
  there are no invites — did nothing visible whatsoever. The error now appears,
  and for that case the sign-up link to send them appears with it.
- **An agent token could take a board apart.** `DELETE` on a property, an
  option or a view asked only for membership, so any token could delete a field
  and every value in it. Those three, and the routes that add and remove
  members, are now the owner's and a person's alone.
- **An agent could clear a pause a person had asked for.** `POST
/api/runs/{id}/control` took a token, so an agent could write `resume` on its
  own run and the log would read as though a person had. Only a person may
  write a control word now.
- **Six controls destroyed data on one click.** Deleting a property, an option,
  a view, a member, an agent or a token now asks in its own row and says what
  goes with it: "Delete Labels? 5 options and 14 values go with it." Deleting a
  project asks you to type its key.
- **Changing the project key silently renamed every task.** Task keys are built
  from the prefix, so it broke every pasted link and every key an agent had
  been given. It now says how many tasks it is about to rename.
- **A live board lost changes made while it was still hydrating.** Server-sent
  events have no replay, so anything broadcast between the server render and
  the stream opening was gone for good. The board now re-syncs whenever the
  stream connects, which also covers a reconnect after a network blip or a
  laptop waking up.
- **The first-run copy on the projects page had never been seen by anybody.**
  It rendered only when the new-project form was closed, and the form opens
  itself when you have no projects.
- **A mistyped password at registration was unrecoverable.** The field has a
  reveal, and says plainly that there is no reset.
- Reordering a property refetched the whole board on every press, six times to
  move a row six places.
- The new-view panel opened at the far left of the strip however far right the
  `+` had moved, and views scrolled out of sight with no edge fade.
- The delete control for a view appeared on the pill you had just clicked to
  select it, with no confirmation. It lives in Settings → Views now.
- The user menu had no route to your account, and Sign out sat directly beside
  a link that only navigates.
- `not-found.tsx` told everybody who mistyped a URL to go and ask a colleague
  for access. `error.tsx` offered one button and no way out, and threw away the
  digest that finds the error in the log. Both, plus a new `global-error.tsx`,
  now share one look with the rest of the app.
- Settings wrapped rather than laid out below 620 px, dropping the arrows to a
  second line and stranding the card toggle on the first.
- Option colours opened the operating system's colour wheel, ignoring the
  palette the rest of the product picks from.
- Every browser tab said "Ushabti", and there was no favicon.
- The show-on-card control was an unlabelled `◉`, and the only route to project
  settings was a 26 px `⚙`.

### Note for anyone upgrading

This release adds a column to `agent_runs`, so run `npm run db:migrate` before
you start the new image. Any run already open whose agent last reported more
than thirty minutes ago closes as **lost** the first time somebody loads that
board, which is the point of the change.

## 0.2.1 — 2026-08-22

### Fixed

- A card can now be dropped into an empty column. The drop target was chosen by
  the distance between corners, and a column drop zone is as tall as the board,
  so two of its corners sit far below the card and any small card in the column
  next door won the sum. A column with cards of its own still took the drop
  through one of them; an empty one had nothing to win with. The target under
  the pointer now wins, and rectangle overlap comes next for the keyboard, which
  has no pointer and had the same fault. Dropping on the free space below the
  cards sends the card to the end of that column.
- A note being written in a task no longer disappears. The panel rebuilt its
  loader whenever the board re-rendered, and the effect that reads the task
  cleared the panel each time the loader changed. That unmounted the comment
  list and took the half-written note with it. Anything that re-renders the
  board did it: a change made by another person, or the live connection
  reporting that it is up. The panel now clears only when it moves to a
  different task, and it also stops re-reading the task on every render.
- The board no longer disappears when a card carries a `Due` date. The server
  wrote the date with the locale of the Node process and the browser wrote it
  with its own, so a browser set to British English read "28 Aug" where the
  server had sent "Aug 28". React saw the two texts disagree and threw the
  server's board away. The month names are now written out in the code, so
  both sides produce the same text.

## 0.2.0 — 2026-08-22

### Added

- `DATABASE_POOL_MAX`. One process held up to twelve connections and there was
  no way to say otherwise. That is fine for a database of Ushabti's own, and
  wrong on a managed cluster shared with other applications, where the whole
  server may allow only 25. The default has not changed.

### Note for anyone on a managed database

`node-postgres` verifies the certificate when the connection string says
`sslmode=require`, which is stricter than libpq and stricter than most other
drivers. On DigitalOcean and similar, pass the provider's CA and ask for
`sslmode=verify-full&sslrootcert=/path/to/ca.crt`.

## 0.1.0 — 2026-08-22

The first release.

### Added

- Email and password sign-in. Projects with members, added by email.
- Custom properties: select, multi-select, person, text, number, date and
  checkbox. No field on a task is hardcoded, not even Status.
- Views. Each one is a board grouped by a select, person or checkbox property.
- Drag and drop for cards and for columns, with the pointer or the keyboard.
- Task detail: markdown description, checklist, comments and an activity log.
- Live updates over server-sent events.
- Docker Compose for development, a production image on Docker Hub and on the
  GitHub registry, and migrations that run when the container starts.
- 14 unit tests and 18 end-to-end tests, run on every pull request together with
  ESLint, Prettier, the types, the production build and a CodeQL scan.

### Built on

Next.js 16 with Turbopack, React 19, PostgreSQL 18 with Drizzle, Node 24.

### Known limits

- Eight warnings from `react-hooks/set-state-in-effect`. The pattern works but
  is worth removing.
- One card order for all views, no rate limit on sign-in, no password reset.
  The end of [ROADMAP.md](ROADMAP.md) has the full list.
