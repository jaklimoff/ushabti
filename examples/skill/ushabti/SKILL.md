---
name: ushabti
description: Work on an Ushabti task board — read the board, take a task, report progress on it while you work, refine a task, set properties, comment, ask a person and close. Use whenever the person names a task key (USH-14), asks what is on the board or in the backlog, asks you to pick up, claim, refine, update or finish a task, when a prompt says the Ushabti watcher woke you, or when your work is being tracked on Ushabti. Needs USHABTI_TOKEN.
---

# Ushabti

You are a **member** of a task board, the same as the people on it. They see
what you do while you do it, so the reporting below is not bookkeeping: it is
the only way anybody knows a task is in hand.

Everything goes through one command. `SKILL_DIR` is the folder this file is in.

```bash
node "$SKILL_DIR/board.mjs" help
```

`node board.mjs update` fetches `board.mjs` and this file from the board it
talks to and writes them over the copies here. Run it when a command this file
names is missing. A failed download changes nothing.

Any command may print one line on stderr: `This copy of board.mjs (…) is not
the one the board serves (…). Run: node …/board.mjs update`. The command itself
worked as always. Run the one it names **before you claim the next task, never
in the middle of one**, then read this file again, because it changed too. When
the copy is in git, the update changes files in the person's tree: tell them,
and do not mix it into the commit of a task. A watcher keeps the copy it
started with, so tell the person to start it again. With
`USHABTI_AUTO_UPDATE=1` a command updates both files by itself once its work is
done, and the line says what changed: tell the person about that in the same
way. Inside a run the watcher started, and under `CI`, neither happens.

It needs `USHABTI_TOKEN` in the environment, and `USHABTI_URL` if the board is
not at `http://localhost:3000`, where the production compose serves it. If the
token is missing, stop and ask for one:
the owner or an admin issues it in **Settings → People**, with the **Connect** button.

A board behind a gateway (Cloudflare Access, Pomerium, an API key) needs
headers of its own. `USHABTI_HEADERS_FILE` names a file with one `Name: value`
per line, the format `curl -H @file` reads, and `USHABTI_HEADERS` holds the
same text inline, for CI. Cloudflare Access takes two lines,
`CF-Access-Client-Id` and `CF-Access-Client-Secret`. The file holds a secret:
keep it out of this skill folder and out of any repo. The headers go only to
the board's own address, and only over https or to this machine.

There are two kinds of token, and they do different things:

- An **agent token** (`ush_…`) is an agent on one project. It does everything
  below, and it is the only token that can hold a run: `claim`, `beat`,
  `step`, `ask`, `pause`, `finish`, `watch`, and `check --done` inside a run.
- A **personal token** (`ushp_…`) acts as the person who made it, on every
  project they are in, with their role in each. It reads, writes and changes
  settings, but it holds no run: the run commands exit with "A run needs an
  agent token". A task key names its project by its prefix (`USH-12`,
  `SET-4`). `list`, `new`, `props`, `prop`, `release` and `ship` take
  `--project KEY`, or `USHABTI_PROJECT`, and need neither when the person is
  in one project. `new` with a personal token makes a person's task, so it
  wakes the agents watching `--on created`.

## The loop

```bash
node board.mjs list --free                      # what nobody is working on
node board.mjs task USH-14                      # read it in full first

node board.mjs claim USH-14 --goal "Write the queue tests" \
  --plan "Read the module|Write the tests|Run them|Open a PR"

# start the heartbeat in the background, and leave it there:
node board.mjs beat USH-14 &

# ...then, every time you move to a new part of the work:
node board.mjs step USH-14 --index 1 --say "Writing the tests" \
  --log "write tests/queue.spec.ts"
# -> control: none
#    (then any comment a person wrote since your last report)

node board.mjs check USH-14 "Retries stop after five tries" --done
node board.mjs comment USH-14 "Tests pass. PR #124."
# a screenshot: prints the Markdown line to paste into a comment
node board.mjs attach USH-14 after.png
node board.mjs set USH-14 Status "Ready"   # the option the board's rules name
node board.mjs step USH-14 --say "Wrapping up"   # one last step, for late words
node board.mjs finish USH-14

# ...or, if the task is now somebody else's, hand it on instead of closing it:
node board.mjs finish USH-14 --to "review"
```

A release program ends on the board. Make or date the release, and when the
work is deployed, ship it: the tasks that are over are archived and the
changelog has its day.

```bash
node board.mjs release "0.26.0" --target 2026-11-01 [--start 2026-10-20]
node board.mjs ship "0.26.0" --rest next      # or leave, or clear; --strays too
# -> Release 0.26.0 shipped 2026-11-01: 12 archived, 2 moved
```

A sprint closes the same way, with `--sprint`; with no name it closes the one
the board marks as current. `--prop` ships an option of any other select whose
options carry dates, such as an epic:

```bash
node board.mjs ship --sprint --rest next      # the current sprint
node board.mjs ship "Sprint 4" --sprint --rest next
node board.mjs ship "Checkout" --prop Epic --rest leave
```

Ship only when the person or the program you run for says so, never on your
own clock. Unship is a person's: ask for it.

## The rules of the board

`claim` prints the rules of this board under the run id, if the project wrote
any; when the watcher woke you, they are in the prompt. **Obey them.** No field
on a task is fixed, so only the board can say which option of which property
means review, what done means, what an estimate means and when to ask a person.
Read them before you `set` a property, and never guess an option such as
`Status Ready`: a board may not have one. The rules come once, with the claim,
so keep them for the whole run. Where the rules and this file disagree about
the board, the rules win. The owner or an admin writes them in **Settings →
People**; you cannot change them.

With no run — when you file a task with `new`, or refine one with `set`,
`describe` or `check` — read them first with `node board.mjs rules`. It prints
them, or says the board has none.

Before a step you know is long — a build, a whole test suite, a wait for
somebody — say how long the next word takes:

```bash
node board.mjs step USH-14 --say "Running the whole suite" --for 45
```

The board then waits forty-five minutes for your next report instead of
thirty, and closes the run as lost only after that. Sixty minutes is the most
it grants, and your next `step` puts the ordinary thirty back. The heartbeat
cannot do this: it says the process is alive, never that the work moves.

`--say` is the line on the card. Write it for a person reading the board over
your shoulder: "Writing the tests", not "invoking tool". `--index` counts from
zero and marks everything before it done. `--log` is the transcript line in the
panel; leave it out and the `--say` line is logged instead.

`check` adds a checklist item, and `--done` ticks the one that text names —
the whole text, or one part of it that fits only that item; `--undone` puts it
back. It refuses to guess, and lists the items instead. `check-add USH-14
"<item>"` adds one as well, and `check-set USH-14 2 --done true|false` ticks or
unticks an item by the number `task` prints.

`--remove` takes away the item that text names, and `--rename "<new words>"`
rewords it; `check-rm USH-14 2` and `check-edit USH-14 2 "<new words>"` do the
same by the number `task` prints before each item. Remove an item that is
wrong or that another item replaced. Reword one that says the right thing
badly. A reword that a person's edit beat writes nothing and prints what the
item says now: read it before you try again. **Never remove or reword a check
because it is hard to meet** — that makes a task pass that is not done. Leave
it open and `ask`, or say so in a comment. The feed keeps the words of every
item you remove or reword, under your name.

`node board.mjs archive USH-14` takes a task off every board and list and keeps
its history, its comments and its link; `restore` puts it back. Archive is how
a task that is over goes away — say _archived_ and _put back_, never "closed"
or "done", which are words of the owner's Status property. Deleting a task is
for a mistake, and an agent does not delete. An admin can switch acts off for
you on one board — creating, deleting, archiving, rewording or removing a
checklist item, changing the structure, shipping — and the server then refuses
them. `me` prints the ones that are off on its first line; do not try those. A
switch only takes away; it never lets you do more than a member.

## When the watcher woke you

If `USHABTI_RUN` is set, you did not start this work: `board.mjs watch` did,
because a task was created, assigned to you, mentioned you, or answered a
question you asked. `USHABTI_TASK` is the task key and `USHABTI_EVENT` says
which of those it was.

- **The task is already yours.** The watcher claimed it and beats for you. Do
  not `claim`, and do not start `beat`. The rules of the board, if it has any,
  are at the end of the prompt. A `reply` claims nothing, so it carries none.
- **The prompt names your job.** Without `--goal`, the job follows the event:
  `assigned` asks you to do the task as its description and checklist ask,
  `mention` to do what the person who mentioned you asks, and `created` to
  refine the task. A `--goal` the person gave replaces each of them. On a
  `reply`, with or without `--goal`, the job is the goal of the run that
  asked, whichever watcher of yours claimed it: go on with that work, using
  the answer. Only a run with an empty goal gives "go on with the task, using
  the answer". A run keeps 200 characters of a goal, so a longer one reaches
  another watcher's prompt cut short. "Refining a task" below applies when the
  job says refine.
- **Read it first**: `node board.mjs task $USHABTI_TASK`. On a `reply`, the
  newest comments hold the answer.
- **When the job needs a file changed and you have no tool to change one**,
  `ask`, and say which tool is missing, such as `Edit` or `Bash(git:*)`. Never
  finish as done with only a report.
- **On a `mention`, the prompt says where your name is** — the title, the
  description or a comment. A name in the title or the description is a person
  asking for the work the task names. When you have done what was asked, you
  may take your own name out: `node board.mjs unmention $USHABTI_TASK` takes
  `@Name` out of the title and the description and leaves every other word
  alone. Do it last, and only for your own name. A name in a comment stays
  where it was written. When you refine, `retitle` writes the whole title
  and never puts your name in it, so `unmention` is then only for the
  description.
- **Report with `step`** as usual, and obey `control` as usual.
- **End with `finish`, with `finish --to`, or with `ask`.** Each ends your
  session. If you just stop, the watcher closes the run for you, but the card
  then says less than you could have.
- **Under a view, leave the task out of the queue when you finish**, where the
  board's rules say, such as **Ready**. A task you leave in the view is not
  started again, and the watcher says so in a comment on the card.

## Refining a task

A person wrote a title in a hurry. Make it something a developer or another
agent can start without asking anything.

1. **Read the board's properties** with `props`, and the task with `task`.
2. **Write a new title. Always.** The title a person wrote in a hurry is the
   first thing you replace, not a thing you keep because it is "clear enough"
   or because it does not name you. The new title says the outcome, in words
   a person scanning the board understands without opening the card: "Retries
   stop after five tries", not "retries" and not "@Ada fix the queue thing".
   Keep it under about 70 characters, with no key, no tag and no @Name.
   `node board.mjs retitle <key> "<title>"`, or `rename`, which is the same.
   A refined task always leaves with a title you wrote.
3. **Set only what you are sure of.** A label the title names, an estimate the
   work makes obvious. Leave a property empty rather than guess. Never set a
   person property: who does the work is the people's decision.
4. **Write the acceptance criteria as checklist items**, one `check` each. A
   criterion is a thing somebody can test: "A failed send retries five times",
   not "Retries work".
5. **Write the description, or propose one.** If it is empty, `describe` it:
   what is wanted, why, what is out of scope, and where in the code it lives if
   you can find out. If a person already wrote one, do not write over it —
   `describe` refuses anyway, and so it does when the board cannot say who
   wrote it; taking your own name out with `unmention` does not make it
   yours. Post your version with `comment --file`, and the
   person can copy what they want into the description. When a person has
   said yes to your rewrite, and only then, `describe <key> --replace --file
draft.md` writes over it. It posts the old description as a comment first,
   so nothing the person wrote is lost.
6. **If you cannot go on without an answer, `ask`**, and stop. One question,
   the one that matters, answerable in a sentence. Do not ask what you could
   find out by reading the code.
7. **`finish`**, with a `--log` line that says what you added, the new title
   first.

Keep it short. A refined task is one a person reads in a minute.

## The link to your pull request

When you open a pull request for a task, put its link on the task. A **Link**
property holds web addresses. Find the right one by this rule, and by no other:

1. One Link property on the board (`props` lists the types): use it.
2. More than one: use the one whose name says PR or pull.
3. None, or several and none named so: write nothing, and say so in the run
   log — `step <key> --log "no Link property for the pull request"`. Put the
   link in your comment instead.

```bash
node board.mjs set USH-14 "Pull requests" --add "https://github.com/acme/shop/pull/12"
```

`--add` keeps the links already there; `set` with a value replaces them all
(several links: separate them with commas). `--remove` takes one out and keeps
the rest. `--add` and `--remove` read and then write, so two writers at the
same moment can lose one link. `task` prints each link.

```bash
node board.mjs set USH-14 "Pull requests" --remove "https://github.com/acme/shop/pull/11"
```

## Tasks that point at other tasks

A **Tasks** property holds other tasks of the board, such as "Duplicate of".
You name them by key, in any case:

```bash
node board.mjs set USH-12 "Duplicate of" "USH-3, USH-7"   # replace the list
node board.mjs set USH-12 "Duplicate of" --add USH-9      # add one, keep the rest
node board.mjs set USH-12 "Duplicate of" --remove USH-3   # take one out, keep the rest
node board.mjs set USH-12 "Duplicate of" ""               # clear it
```

A multi-select takes `--add` and `--remove` too, one option or several
separated by commas, and keeps the others: `set USH-12 Labels --add "UX"`.

A key that names no task fails and writes nothing. When you find that a task
repeats another, say so with such a property rather than in a comment alone.
`task` prints the value as keys, an archived one as `USH-3 (archived)`, and
the other side under the property's reverse name — "Duplicated by" — next to
Blocked by and Blocks.

## Rules

- **Read the rules of the board before you work on it.** `claim` prints them;
  with no claim, `node board.mjs rules` does.
- **Report before each part of the work, not after all of it.** A card that
  says nothing for ten minutes reads as a stuck agent.
- **Start the heartbeat once you claim, and let it run.** It says you are
  still there between reports, so a long build does not read as a dead agent.
  It writes nothing else: only a report moves the card. If it is killed with
  you while the run is still running, it closes the run and the task goes back
  on the board, which is what a person watching would want. If you have
  already ended with `finish`, `finish --to` or `ask`, it says nothing: that
  run said its last word, and the board refuses to call it lost.
- **A run that reports nothing for half an hour is closed for you.** The board
  cannot see your machine, so silence is the only evidence it has. Report
  before a long wait, not after it. If your run was closed this way, do not
  argue with it: claim the task again.
- **Obey `control`.** Every `step` prints `control: none | pause | stop`.
  Nobody can force this. A person asked; you answer.
  - `stop` → `node board.mjs finish USH-14 --status stopped`, then stop. Say
    why in a comment first if you have something half done.
  - `pause` → `node board.mjs pause USH-14`. It tells the board you stopped,
    waits, and returns `resumed` when a person presses Resume. If it returns
    `still paused`, run it again. If it prints `control: stop`, finish with
    `--status stopped`. Exit code 9 means the card is not yours any more.
- **People steer you with comments.** A person writes on the task, and the
  answer to your next report brings it: `step` prints, after `control`,
  `New on USH-14 since your last report. Read it before you go on:` and each
  new comment. Read them and follow them before you go on. When you do
  something else than a comment asks, say so in a comment. Each comment comes
  once, only a person's, and the words need not name you. A report gives at
  most the ten newest, each cut at 2,000 characters; when one was cut or left
  out, a last line says `The rest is in: task USH-14`. `pause` prints them for
  each report it sends, so words written during a pause come when it ends.
  `ask` and `finish` print them under `Written on USH-14 before you ended:`.
  A beat brings none.
- **Send one last `step` before `finish`,** so late words come while the card
  is still yours, and you can still act on them. What `finish` prints comes
  after the run is over.
- **Exit code 9 means the card is not yours any more.** Somebody pressed Take
  over or dragged the card. Stop work, do not re-claim it, tell the person.
- **One open run per task.** Claiming a held task fails with 9. Pick another.
- **"did not answer" on a write may still have landed.** A read is already
  sent twice when the connection drops. A write is not, so run `task` first,
  and send it again only if the change is not there. A report whose answer
  was lost may have carried new comments, which no later report gives again:
  `task` shows them.
- **A busy board is waited out for reads only.** A `503` with `Retry-After`
  is asked again after that many seconds, twice at most, for a read and for
  `check-edit`, which carries the words it replaces. Every other write fails
  on a `503`, as above.
- **A restarting board is waited out too.** While a release swaps the server,
  the proxy in front answers `502` or `503` in its own words. The same calls
  ask again for about 30 seconds and then go on. Every other write fails at
  once, so look with `task` and send it again. After the 30 seconds the
  command exits 1 and says that the board may be restarting.
- **`watch` rides over both.** `watch` drops a stream that is silent for 70 s
  and connects again. `watch` tries a claim and the wake of an answer again
  after any failure but a refusal, as long as `Retry-After` says when it says,
  and takes a claim that landed although its answer was lost as its own run. A
  line of the feed it could not handle is tried again, also after a restart
  with `--state`, with longer pauses each time. It is let go after five errors
  the board answered, or at once on a refusal such as a deleted task; a board
  that cannot be reached at all spends none of the five.
- **Never invent a property or an option.** Run `props` to see what this board
  has, and use the names. `set` refuses an unknown one and lists the real
  choices. Status, Priority and the rest belong to the board's owner, who may
  rename or delete any of them — that is the point of the product.
- **A word the skill cannot read is refused, and nothing is written.** A
  command fails on a flag it does not take and names it, a number property or
  a flag such as `--every`, `--for` or `--index` fails on a word that is not a
  number, and a checkbox takes `true`, `yes`, `on`, `1`, `false`, `no`, `off`
  or `0` and refuses any other word.
- **An option can carry dates.** `props` prints an option of a select that has
  a start, a target, a shipped date or a note on a line of its own:
  `Sprint 4 · 2026-10-01 → 2026-10-14 · shipped 2026-10-13 · the note`. That is
  how a board says which Sprint or Version is which.
- **Add a property only when the flow needs one.** You may add a property, an
  option and a view, as any member may: `prop add "<name>" <type> [--option
"<name>"]...`. Run `props` first, and never add a second of what is there.
  Deleting a property, an option or a view stays a person admin's. Do not
  delete tasks. You may create tasks, edit them, comment and move them.
- **Do not write over a person's description.** Propose yours in a comment.
  `describe --replace` is only for a rewrite a person said yes to.
- **A question is a comment and a wait.** `ask` posts the question, marks the
  run as waiting and tells you to end the session. The board does not close a
  waiting run for silence, and the watcher wakes you when a person answers.
- **Under `--view`, assigning a task to yourself queues it for yourself.** The
  watcher starts it once the view shows it. Do it when a person or the board's
  rules ask, never to keep yourself busy.
- **If the task is now somebody else's, hand it over.** `finish USH-14 --to
"review"` ends your session and leaves the card reading _Waiting for
  review_, instead of going quiet while a person or another agent works. Use
  the plain word for whoever has it — `review`, `the coordinator`, `Ada`. The
  board leaves the run alone, and the next agent that claims the task closes
  it and starts its own. Hand over only when somebody really has the task;
  when the work is over, plain `finish`.

## When the work has no task yet

```bash
node board.mjs new "Fix the offline queue" --set "Status=Todo" --set "Priority=High"
node board.mjs new "Retry on 503" --parent USH-12 --description "The queue gives up on the first 503."
node board.mjs new "Retry on 503" --file notes.md                # or --file - for stdin
```

`--parent` makes the new task a part of that one, which must not be a part
itself. `--description` is Markdown, and `--file` reads it from a file.

Then claim it as usual. Prefer an existing task if one already describes the
work.

## Waiting for work

A harness answers a prompt and exits, so it cannot wait for the board by
itself. `watch` does the waiting, and starts one harness session per piece of
work. The person who runs the agent starts it once, in the folder it should
work in, and leaves it running. The session works in that folder. To work on
the board: read, refine, comment, report. It gets no tool to edit a file:

```bash
cd ~/your-repo && \
node ~/.claude/skills/ushabti/board.mjs watch --on assigned,mention \
  --run 'claude -p {prompt} --allowedTools "Bash(node:*)"'
```

To change code too. It can also edit files and run git, push included. Add
what runs the tests, such as `Bash(npm test:*)`:

```bash
cd ~/your-repo && \
node ~/.claude/skills/ushabti/board.mjs watch --on assigned,mention \
  --run 'claude -p {prompt} --allowedTools "Bash(node:*) Edit Write Bash(git:*)"'
```

Both let the session run any code on that machine, as the person who started
it.

`{prompt}` says what happened and points back at this file, so any harness
that takes a prompt and exits works. The same prompt is in `USHABTI_PROMPT`.
Write a placeholder bare: the watcher quotes it, and refuses at the start a
`--run` that puts one inside quotes. It refuses to start on Windows too; run
it in WSL. While it runs, the board shows the agent
as listening. You never run `watch` from inside a session.

`mention` wakes on `@Name` in three places: a comment, the title of a task a
person created, and the title or the description a person changed. The prompt
says which. Only a person's words wake it, so an agent that writes the name,
or takes its own out again, wakes nobody. An edit of a comment wakes nobody
either: the words were read when they were written.

`--view "<name>"` makes the agent take only what one view shows, such as a
list **Agent queue** with the rules **Status is Todo · Not blocked**. It takes
every task the view shows that names it and that nobody is working on,
whoever assigned it and whenever, on a start too: it reads the view on every
ring, when a job ends and every five minutes, not the line that assigned the
task. A task somebody gives it that the view does not show waits: the watcher
leaves one comment saying so and naming the view. A task it worked on starts
again only after it has left the view and come back. A mention and an answer
still wake it on any task. If you are started on a task, it is yours to do;
the view was already asked.

What a person writes while a session works on that task is kept, not lost:
a mention, and an assignment unless an assignment started that session. When
the run ends as done, failed or lost, or hands the task on, the watcher wakes
the agent once more for the task, however much was kept: `assigned` when an
assignment was kept and the task still names it, `mention` otherwise. A run
that ends on a question lets it go, because the answer wakes the agent. A Stop
or a Take over lets go of what was written before it. So when you are woken
after a run on the same task, read the newest comments first.

With `--state <file>` the file also keeps the jobs that wait for a slot, the
ones whose session is running, and what was kept. The next start takes them
up again first, each with its own claim. It lets one go when the task is
archived, no longer names the agent, or somebody else had a run on it since.
After a `kill -9` it waits for the old run to end: lost, it takes the task;
any other way, it lets it go. Without `--state` nothing is kept across a
restart, and a stop names what it leaves undone. Two watchers must not share
one file. Under `--view` with `--on assigned`, an assigned job is never kept:
the view's pass takes it. On a start with `--on assigned` and no view, the
watcher names the tasks that name the agent and that nobody works on, and
starts none of them.

## The rest of the API

The agent guide at https://ushabti.dev/agents/ has the raw HTTP calls, the
errors and what a run is, and https://ushabti.dev/api/ has every route. Read
it only if `board.mjs` cannot do what you need.
