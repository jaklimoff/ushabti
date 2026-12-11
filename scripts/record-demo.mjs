// Records the clips of the README and the docs, and takes docs/board.png and
// docs/task.png, with the site's copies, again. Run it against a board that
// was just seeded:
//
//   docker compose exec app npm run db:seed
//   node scripts/record-demo.mjs
//
// Each clip is one short take, listed in SCENES below. A take is written twice:
// a gif for the README, which GitHub plays inline, and an mp4 for the site,
// which is a tenth of the size. The agent's take is docs/demo.gif, the clip at
// the top of the README; the others are docs/clips/<name>.gif. The mp4s are
// website/public/clips/<name>.mp4, which the docs pages play through
// website/src/components/Clip.astro.
//
//   node scripts/record-demo.mjs --only drag,search   only those takes
//   USHABTI_STILL_ONLY=1 node scripts/record-demo.mjs only the stills
//
// The takes run in order on one board, and some change it: the agent's take
// leaves its card in progress, the drag moves a card, the panel changes a
// priority. Every take is written to read well on the board the takes before
// it left, so seed again before a second run, not between takes.
//
// The agent's take plays both sides. The person is a Playwright browser; the
// agent is a few fetch calls with the seed's token, the same calls
// examples/agent.mjs makes.
//
// It is not a test and no test run or CI job calls it. Playwright records a
// webm, and ffmpeg, a tool of the recording machine, turns it into the gif
// and the mp4.
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const BASE = process.env.USHABTI_URL ?? "http://localhost:3050";
const TOKEN = process.env.USHABTI_TOKEN ?? "ush_demo_seed_token_not_for_real_use";
const PERSON = { email: "demo@ushabti.local", password: "ushabti-demo" };
const BOARD = "docs/board.png";
const SITE_BOARD = "website/src/assets/board.png";
const PANEL = "docs/task.png";
const SITE_PANEL = "website/src/assets/task.png";
/* The card the panel still opens: it has a description, a checklist and a comment. */
const PANEL_CARD = "Drag and drop that feels right";
/* The card the agent takes. */
const AGENT_CARD = "Filter and sort inside a view";
/* A second project of the person's own, so the still shows the sidebar. */
const SECOND = { name: "Ushabti site", key: "WEB" };
/* A short clip is framed tighter than the demo, so the words stay readable
   when the README draws two side by side. */
const WIDE = { width: 1280, height: 720 };
const TIGHT = { width: 1120, height: 640 };
const MB = 1024 * 1024;

/**
 * The takes, in the order they run. `play` starts on a board that is drawn
 * and the pointer at rest; the clip is cut from the moment `play` starts to
 * the moment it ends. A README that opens on heavy gifs opens slowly, so each
 * take has a ceiling for its length and both files.
 */
const SCENES = [
  {
    name: "agent",
    gif: "docs/demo.gif",
    view: WIDE,
    gifWidth: 960,
    most: { seconds: 30, gif: 8 * MB, mp4: 2 * MB },
    play: playAgent,
  },
  {
    name: "drag",
    view: TIGHT,
    most: { seconds: 12, gif: 2 * MB, mp4: MB },
    play: playDrag,
  },
  {
    name: "filter",
    view: TIGHT,
    most: { seconds: 15, gif: 2 * MB, mp4: MB },
    play: playFilter,
  },
  {
    name: "search",
    view: TIGHT,
    most: { seconds: 12, gif: 2 * MB, mp4: MB },
    play: playSearch,
  },
  {
    name: "list",
    view: TIGHT,
    most: { seconds: 12, gif: 2 * MB, mp4: MB },
    play: playList,
  },
  {
    name: "panel",
    view: TIGHT,
    most: { seconds: 15, gif: 2 * MB, mp4: MB },
    play: playPanel,
  },
];

const only = onlyArg();
const takes = SCENES.filter((s) => !only || only.includes(s.name));
if (only) {
  const unknown = only.filter((n) => !SCENES.some((s) => s.name === n));
  if (unknown.length) {
    console.error(
      `No take called ${unknown.join(", ")}. The takes: ${SCENES.map((s) => s.name).join(", ")}.`,
    );
    process.exit(1);
  }
}

try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  console.error("ffmpeg is not on this machine. Install it (brew install ffmpeg) and run again.");
  process.exit(1);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(method, path, payload) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const error = new Error(`${method} ${path} -> ${res.status}: ${data?.error ?? text}`);
    error.status = res.status;
    throw error;
  }
  return data;
}

let me;
try {
  me = await call("GET", "/api/agent/me");
} catch (err) {
  console.error(`No seeded board at ${BASE}: ${err.message}`);
  console.error("Run `npm run db:seed` first, or set USHABTI_URL.");
  process.exit(1);
}
const board = await call("GET", `/api/projects/${me.project.id}/board`);
const agentTask = board.tasks.find((t) => t.title === AGENT_CARD);
if (!agentTask) {
  console.error(`The board has no card "${AGENT_CARD}". Seed it again.`);
  process.exit(1);
}
if (takes.some((s) => s.name === "agent") && board.runs.some((r) => r.taskId === agentTask.id)) {
  console.error(`"${AGENT_CARD}" already has a run. Seed the board again before a new take.`);
  process.exit(1);
}
const status = board.properties.find((p) => p.name === "Status");
const inProgress = status.options.find((o) => o.name === "In Progress");

const browser = await chromium.launch();
const boardUrl = `${BASE}/p/${me.project.id}`;

/* ---- sign in once, outside the recording ------------------------------ */

const login = await browser.newContext({ viewport: WIDE, colorScheme: "dark" });
const signIn = await login.newPage();
await signIn.goto(`${BASE}/login`);
await signIn.getByPlaceholder("you@example.com").fill(PERSON.email);
await signIn.getByLabel("Your password").fill(PERSON.password);
await signIn.getByRole("button", { name: "Sign in" }).click();
await signIn.waitForURL("**/projects");
const { projects: mine } = await (await login.request.get(`${BASE}/api/projects`)).json();
if (!mine.some((p) => p.key === SECOND.key)) {
  const made = await login.request.post(`${BASE}/api/projects`, { data: SECOND });
  if (!made.ok()) throw new Error(`Could not make ${SECOND.name}: ${made.status()}`);
}
const session = await login.storageState();
await login.close();

/* ---- the stills: the board as the seed makes it, and one task open ----- */

// A partial run (--only) leaves the stills alone: the board is not fresh.
if (!only) {
  const still = await browser.newContext({
    viewport: { width: 1440, height: 720 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
    storageState: session,
  });
  await still.addInitScript(hideDevBadge);
  const stillPage = await still.newPage();
  await stillPage.goto(boardUrl);
  await stillPage.getByTestId("card-run").first().waitFor();
  await stillPage.waitForTimeout(1000);
  await stillPage.screenshot({ path: BOARD });
  copyFileSync(BOARD, SITE_BOARD);
  console.log(`Wrote ${BOARD} and ${SITE_BOARD}`);
  await stillPage.getByTestId("card").filter({ hasText: PANEL_CARD, visible: true }).click();
  await stillPage.getByTestId("task-panel").waitFor();
  // The panel loads its comments after it opens.
  await stillPage.getByText("Loading").first().waitFor({ state: "hidden" });
  await stillPage.mouse.move(0, 0);
  await stillPage.waitForTimeout(1000);
  await stillPage.screenshot({ path: PANEL });
  await still.close();
  copyFileSync(PANEL, SITE_PANEL);
  console.log(`Wrote ${PANEL} and ${SITE_PANEL}`);
}
if (process.env.USHABTI_STILL_ONLY) {
  await browser.close();
  process.exit(0);
}

/* ---- the takes ---------------------------------------------------------- */

let failed = false;
for (const scene of takes) {
  if (!(await take(scene))) failed = true;
}
await browser.close();
if (failed) {
  console.error("A clip came out too long or too heavy. Shorten its take and run it again.");
  process.exit(1);
}

/** Records one scene and writes its gif and its mp4. Says whether both fit. */
async function take(scene) {
  const work = mkdtempSync(join(tmpdir(), `ushabti-${scene.name}-`));
  const context = await browser.newContext({
    viewport: scene.view,
    colorScheme: "dark",
    storageState: session,
    recordVideo: { dir: work, size: scene.view },
  });
  await context.addInitScript(hideDevBadge);
  await context.addInitScript(drawPointer);
  const opened = Date.now();
  const page = await context.newPage();
  await page.goto(boardUrl);
  // While the board loads it can draw a hidden copy of a card for a moment.
  await page.getByTestId("card").filter({ visible: true }).first().waitFor();
  await page.mouse.move(scene.view.width / 2, scene.view.height - 120);
  await page.waitForTimeout(800);
  // The clip starts here: everything before is a blank page loading.
  const start = (Date.now() - opened) / 1000;
  await scene.play(page);
  const end = (Date.now() - opened) / 1000;
  const video = page.video();
  await context.close();
  const webm = await video.path();

  const gif = scene.gif ?? `docs/clips/${scene.name}.gif`;
  const mp4 = `website/public/clips/${scene.name}.mp4`;
  mkdirSync(dirname(gif), { recursive: true });
  mkdirSync(dirname(mp4), { recursive: true });
  const cut = [
    "-y",
    "-loglevel",
    "error",
    "-ss",
    start.toFixed(2),
    "-to",
    end.toFixed(2),
    "-i",
    webm,
  ];

  // Two passes with one palette made from the clip itself, so the dark board
  // keeps its greys and the gif stays small.
  const scale = `fps=12,scale=${scene.gifWidth ?? 800}:-1:flags=lanczos`;
  execFileSync(
    "ffmpeg",
    [
      ...cut,
      "-filter_complex",
      `${scale},split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
      gif,
    ],
    { stdio: "inherit" },
  );
  // No sound track, and the index up front, so the page starts playing at once.
  execFileSync(
    "ffmpeg",
    [
      ...cut,
      "-vf",
      `scale=${scene.view.width}:-2:flags=lanczos`,
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "slow",
      "-crf",
      "26",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      mp4,
    ],
    { stdio: "inherit" },
  );
  rmSync(work, { recursive: true, force: true });

  const seconds = end - start;
  const gifBytes = statSync(gif).size;
  const mp4Bytes = statSync(mp4).size;
  const size = (b) => `${(b / MB).toFixed(1)} MB`;
  console.log(
    `Wrote ${gif} (${size(gifBytes)}) and ${mp4} (${size(mp4Bytes)}): ${seconds.toFixed(1)} s`,
  );
  const { most } = scene;
  if (seconds >= most.seconds || gifBytes >= most.gif || mp4Bytes >= most.mp4) {
    console.error(
      `The ${scene.name} clip has to stay under ${most.seconds} s, a gif of ${size(most.gif)} and an mp4 of ${size(most.mp4)}.`,
    );
    return false;
  }
  return true;
}

/* ---- the scenes --------------------------------------------------------- */

/** A card on the board, the visible copy of it. */
function cardOf(page, title) {
  return page.getByTestId("card").filter({ hasText: title, visible: true });
}

/**
 * A person gives a card to the seeded agent, the agent opens a run and walks
 * its plan, the person presses Pause, the agent says it paused, and Take over
 * gives the card back.
 */
async function playAgent(page) {
  const held = cardOf(page, AGENT_CARD);
  await glide(page, held);
  await held.click();
  const panel = page.getByTestId("task-panel");
  await panel.waitFor();
  await page.waitForTimeout(900);

  const assignee = panel.getByRole("button", { name: /Demo Owner/ });
  await glide(page, assignee);
  await assignee.click();
  await page.waitForTimeout(500);
  const builder = page
    .getByRole("button", { name: me.agent.name, exact: true })
    .or(page.getByRole("option", { name: me.agent.name }));
  await glide(page, builder.first());
  await builder.first().click();
  await page.waitForTimeout(700);

  // The agent hears its name and takes the card.
  const agent = runAgent();
  await held.getByTestId("card-run").waitFor();
  await page.waitForTimeout(1200);

  const tab = page.getByTestId("agent-tab");
  await glide(page, tab);
  await tab.click();
  const run = page.getByTestId("panel-run");
  await run.waitFor();
  await page.waitForTimeout(5000);

  const pause = run.getByRole("button", { name: "Pause" });
  await glide(page, pause);
  await pause.click();
  await held.getByTestId("card-run-step").filter({ hasText: "Paused" }).waitFor();
  await page.waitForTimeout(2000);

  const takeOver = run.getByRole("button", { name: "Take over" });
  await glide(page, takeOver);
  await takeOver.click();
  await run.waitFor({ state: "hidden" });
  await held.getByTestId("card-run").waitFor({ state: "hidden" });
  await page.waitForTimeout(2000);
  await agent;
}

/** A card goes from Todo to the top of In Progress. */
async function playDrag(page) {
  const moved = cardOf(page, "Invite a friend by email");
  await glide(page, moved);
  await page.waitForTimeout(300);
  await page.mouse.down();
  const target = await cardOf(page, PANEL_CARD).boundingBox();
  await page.mouse.move(target.x + target.width / 2, target.y + 10, { steps: 45 });
  await page.waitForTimeout(500);
  await page.mouse.up();
  await page.waitForTimeout(600);
  await page.mouse.move(target.x + target.width / 2, target.y + target.height + 220, {
    steps: 20,
  });
  await page.waitForTimeout(1600);
}

/** A filter of my own narrows the board to the urgent work, and goes again. */
async function playFilter(page) {
  const button = page.getByTestId("filter-button");
  await glide(page, button);
  await button.click();
  await page.waitForTimeout(400);
  const search = page.getByTestId("filter-search");
  await search.pressSequentially("Prio", { delay: 110 });
  await page.waitForTimeout(400);
  await search.press("Enter");
  await page.waitForTimeout(400);
  const box = page.getByTestId("filter-box");
  await box.pressSequentially("Urg", { delay: 110 });
  await page.waitForTimeout(400);
  await box.press("Enter");
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  await page.getByTestId("filter-menu").waitFor({ state: "hidden" });
  await page.mouse.move(TIGHT.width / 2, TIGHT.height - 120, { steps: 15 });
  await page.waitForTimeout(2200);

  const remove = page.getByRole("button", { name: /^Remove the filter Priority/ });
  await glide(page, remove);
  await remove.click();
  await page.getByTestId("filter-chip").waitFor({ state: "hidden" });
  await page.mouse.move(TIGHT.width / 2, TIGHT.height - 120, { steps: 15 });
  await page.waitForTimeout(1500);
}

/** `/` opens the palette, a few letters find a task, Enter opens it. */
async function playSearch(page) {
  await page.keyboard.press("/");
  const box = page.getByTestId("search-box");
  await box.waitFor();
  await page.waitForTimeout(500);
  await box.pressSequentially("drag", { delay: 140 });
  await page.waitForTimeout(1600);
  await page.keyboard.press("Enter");
  await page.getByTestId("task-panel").waitFor();
  await page.waitForTimeout(2000);
  await page.keyboard.press("Escape");
}

/** The same tasks lying down, and back to the board. */
async function playList(page) {
  const list = page.getByTestId("view-pill").filter({ hasText: "List" });
  await glide(page, list);
  await list.click();
  await page.getByTestId("list-view").waitFor();
  await page.mouse.move(TIGHT.width / 2, TIGHT.height / 2, { steps: 20 });
  await page.waitForTimeout(2600);
  const back = page.getByTestId("view-pill").filter({ hasText: "Board" });
  await glide(page, back);
  await back.click();
  await page.getByTestId("card").filter({ visible: true }).first().waitFor();
  await page.waitForTimeout(1200);
}

/** A task opens, a value changes, a checklist item is ticked off. */
async function playPanel(page) {
  const card = cardOf(page, PANEL_CARD);
  await glide(page, card);
  await card.click();
  const panel = page.getByTestId("task-panel");
  await panel.waitFor();
  await page.waitForTimeout(1000);

  const high = panel.getByRole("button", { name: "High", exact: true });
  await glide(page, high);
  await high.click();
  await page.waitForTimeout(900);

  const tick = panel.getByRole("button", { name: "Mark as done" }).first();
  await tick.scrollIntoViewIfNeeded();
  await glide(page, tick);
  await tick.click();
  await page.waitForTimeout(1000);

  const close = panel.getByRole("button", { name: "Close task" });
  await glide(page, close);
  await close.click();
  await page.waitForTimeout(1400);
}

/* ---- the agent's side --------------------------------------------------- */

/**
 * Opens a run on the card, reports one step of its plan every two seconds,
 * answers Pause as examples/agent.mjs does, and stops when a person takes the
 * card over.
 */
async function runAgent() {
  const plan = [
    "Read the filter rules",
    "Draft the sort button",
    "Write the list tests",
    "Run the suite",
    "Open a pull request",
  ];
  const { run } = await call("POST", `/api/tasks/${agentTask.id}/run`, {
    goal: "Filter and sort inside a view",
    step: plan[0],
    steps: plan,
  });
  await call("PUT", `/api/tasks/${agentTask.id}/values/${status.id}`, { value: inProgress.id });

  // It walks to the step before the last and stays there, beating, so Pause
  // always finds it at work however slow the browser was. A beat reads the
  // control word and writes no step, so the log says each step once.
  for (let index = 1; index < plan.length - 1; index += 1) {
    await wait(2000);
    await call("PATCH", `/api/runs/${run.id}`, {
      step: plan[index],
      stepIndex: index,
      log: `step ${index + 1}: ${plan[index].toLowerCase()}`,
    });
  }
  for (let paused = false; ;) {
    await wait(500);
    let answer;
    try {
      answer = await call("PATCH", `/api/runs/${run.id}`, { beat: true });
    } catch (err) {
      // 409: a person took the card over and the run is closed.
      if (err.status === 409) return;
      throw err;
    }
    if (answer.control === "pause" && !paused) {
      await call("PATCH", `/api/runs/${run.id}`, {
        status: "paused",
        step: "Paused",
        log: "paused on request",
      });
      paused = true;
    }
  }
}

/* ---- what the browser is given ----------------------------------------- */

/** The names after --only, or null for every take. */
function onlyArg() {
  const at = process.argv.indexOf("--only");
  if (at === -1) return null;
  return (process.argv[at + 1] ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
}

/** Moves the pointer to a thing in steps, so the clip shows where it goes. */
async function glide(page, locator) {
  const box = await locator.boundingBox();
  if (!box) return;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 20 });
  await page.waitForTimeout(250);
}

/** `next dev` draws its badge in a corner; the clip is of the board. */
function hideDevBadge() {
  const style = document.createElement("style");
  style.textContent = "nextjs-portal { display: none !important; }";
  document.addEventListener("DOMContentLoaded", () => document.head.append(style));
}

/** A recorded browser draws no pointer, so the page draws one of its own. */
function drawPointer() {
  document.addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.style.cssText =
      "position:fixed;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;" +
      "background:rgba(255,255,255,.85);box-shadow:0 0 0 2px rgba(0,0,0,.5);pointer-events:none;" +
      "z-index:2147483647;transition:transform .12s;";
    document.body.append(dot);
    document.addEventListener("mousemove", (e) => {
      dot.style.left = `${e.clientX}px`;
      dot.style.top = `${e.clientY}px`;
    });
    document.addEventListener("mousedown", () => (dot.style.transform = "scale(.7)"));
    document.addEventListener("mouseup", () => (dot.style.transform = ""));
  });
}
