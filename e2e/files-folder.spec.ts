import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { connectAgent, createProject, expectBoxValue, register, test, unique } from "./helpers";
import { png } from "./images";

/*
 * A second server of the same production build, on the suite's database, that
 * keeps its files in a folder of its own and has no S3 setting. The suite's
 * own server keeps its bucket. The refusals of each route are
 * `storage-folder.test.ts`; here is what only a whole server shows: a person
 * who pastes a picture or drops a recording, the headers Next lets through, a
 * socket that breaks,
 * and the agent's client.
 */

// eslint-disable-next-line playwright/no-skipped-test -- next dev has no production build to start
test.skip(!process.env.CI, "it starts the production build, which only CI has");
test.describe.configure({ mode: "serial" });

const SITE_POLICY =
  "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
// A 320×180 test card in H.264, as a Mac records it.
const MOV = readFileSync("e2e/fixtures/screen.mov");
const MP4 = readFileSync("e2e/fixtures/clip.mp4");
const TYPE = { "Content-Type": "image/png" };

let server: ChildProcess;
let port: number;
let base: string;
let dir: string;

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

async function start() {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (/^(S3_|ATTACHMENT_)/.test(name)) delete env[name];
  // Its sweep would take the archived files of the other specs' projects.
  delete env.USHABTI_FILE_SWEEP_MS;
  server = spawn(process.execPath, [".next/standalone/server.js"], {
    env: { ...env, PORT: String(port), HOSTNAME: "0.0.0.0", FILES_DIR: dir },
    stdio: "ignore",
  });
  await expect
    .poll(
      () =>
        fetch(`${base}/api/health`).then(
          (r) => r.ok,
          () => false,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
}

async function stop() {
  const over = new Promise((done) => server.once("exit", done));
  server.kill();
  await over;
}

test.beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "ushabti-e2e-files-"));
  port = await freePort();
  base = `http://localhost:${port}`;
  await start();
});

test.afterAll(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

const halves = () => readdirSync(path.join(dir, "uploads"));

async function newTask(page: Page, projectId: string, title: string) {
  const made = await page.request.post(`${base}/api/projects/${projectId}/tasks`, {
    data: { title },
  });
  expect(made.status()).toBe(201);
  return ((await made.json()) as { task: { id: string; key: string } }).task;
}

async function ask(
  page: Page,
  taskId: string,
  size: number,
  { name, mime } = { name: "shot.png", mime: "image/png" },
): Promise<string> {
  const asked = await page.request.post(`${base}/api/tasks/${taskId}/attachments`, {
    data: { name, mime, size },
  });
  expect(asked.status()).toBe(201);
  const { id, uploadUrl } = (await asked.json()) as { id: string; uploadUrl: string };
  expect(uploadUrl).toBe(`/api/attachments/${id}/bytes`);
  return id;
}

/* A file that is up and ready, by its address. */
async function serve(page: Page, taskId: string, body: Buffer): Promise<string> {
  const id = await ask(page, taskId, body.length, { name: "clip.mp4", mime: "video/mp4" });
  const file = `${base}/api/attachments/${id}`;
  const headers = { "Content-Type": "video/mp4" };
  expect((await page.request.put(`${file}/bytes`, { data: body, headers })).status()).toBe(200);
  expect((await page.request.post(`${file}/ready`)).status()).toBe(200);
  return file;
}

test("a PNG pasted into a description is drawn, and still is after the server starts again", async ({
  page,
  browser,
}, testInfo) => {
  await register(page, "Fresh Team");
  const projectId = await createProject(page, unique("Folder"));
  const task = await newTask(page, projectId, "First bug report");
  const address = `${base}/p/${projectId}?task=${task.key}`;

  await page.goto(address);
  // The live editor and not the box that stands in for it while it loads.
  const box = page.getByTestId("live-editor");
  await expect(box).toBeVisible();
  await box.focus();
  await box.evaluate(
    (el, base64) => {
      const clipboardData = new DataTransfer();
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      clipboardData.items.add(new File([bytes], "shot.png", { type: "image/png" }));
      el.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    },
    png(320, 180, [70, 130, 180]).toString("base64"),
  );
  await expectBoxValue(box, /^!\[shot\.png\]\(\/api\/attachments\/[0-9a-f-]{36}\)\s*$/);
  await box.blur();
  // In the description itself, and not the thumbnail under Files.
  const shown = (on: Page) =>
    on.getByTestId("live-editor").locator('img[src^="/api/attachments/"]');
  const width = (on: Page) => shown(on).evaluate((img: HTMLImageElement) => img.naturalWidth);
  await expect.poll(() => width(page)).toBe(320);
  await expect
    .poll(async () => {
      const read = await page.request.get(`${base}/api/tasks/${task.id}`);
      return ((await read.json()) as { task: { description: string } }).task.description;
    })
    .toContain("/api/attachments/");

  await stop();
  await start();
  // A browser of its own: this one may keep the picture for five minutes.
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const again = await context.newPage();
  await again.goto(address);
  await expect.poll(() => width(again)).toBe(320);
  await again.screenshot({ path: testInfo.outputPath("seen-after-restart.png") });
  await context.close();
});

test("a .mov dropped on a description plays, and a press on the middle of its bar goes there", async ({
  page,
}, testInfo) => {
  await register(page, "Screen Recorder");
  const projectId = await createProject(page, unique("Recording"));
  const task = await newTask(page, projectId, "Shows the bug");
  await page.goto(`${base}/p/${projectId}?task=${task.key}`);
  const box = page.getByTestId("live-editor");
  await expect(box).toBeVisible();
  await box.focus();
  const dataTransfer = await page.evaluateHandle((base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "screen.mov", { type: "video/quicktime" }));
    return dt;
  }, MOV.toString("base64"));
  await box.dispatchEvent("drop", { dataTransfer });
  await expectBoxValue(box, /^!\[screen\.mov\]\(\/api\/attachments\/[0-9a-f-]{36}\)\s*$/);
  await box.blur();

  const player = page.getByTestId("task-panel").locator("video.cm-lp-video");
  await expect(player).toBeVisible();
  const read = <T>(what: (v: HTMLVideoElement) => T) => player.evaluate(what);
  await expect.poll(() => read((v) => v.videoWidth), { timeout: 15_000 }).toBe(320);
  await read((v) => v.play());
  await expect.poll(() => read((v) => v.ended)).toBe(true);
  const length = await read((v) => v.duration);
  expect(await read((v) => v.currentTime)).toBeCloseTo(length, 1);

  // The browser's own bar, along the bottom of the player.
  const { width, height } = (await player.boundingBox())!;
  await player.click({ position: { x: width / 2, y: height - 12 } });
  await expect.poll(() => read((v) => v.currentTime / v.duration)).toBeCloseTo(0.5, 1);
  await expect(page.getByTestId("video-unplayable")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("seen-mov-middle.png") });

  // A whole server lets the range through, with the headers of the 200.
  const src = (await player.getAttribute("src"))!;
  const whole = await page.request.get(`${base}${src}`);
  const part = await page.request.get(`${base}${src}`, { headers: { Range: "bytes=100-299" } });
  expect(part.status()).toBe(206);
  expect(part.headers()["content-range"]).toBe(`bytes 100-299/${MOV.length}`);
  expect(Buffer.compare(await part.body(), MOV.subarray(100, 300))).toBe(0);
  for (const name of [
    "accept-ranges",
    "cache-control",
    "content-disposition",
    "content-security-policy",
    "content-type",
    "x-content-type-options",
  ])
    expect(part.headers()[name], name).toBe(whole.headers()[name]);
});

test("a served file is sandboxed, and every other answer keeps the site's policy", async ({
  page,
}) => {
  await register(page, "Header Reader");
  const projectId = await createProject(page, unique("Policy"));
  const task = await newTask(page, projectId, "Has a file");
  const id = await ask(page, task.id, PNG.length);
  const file = `${base}/api/attachments/${id}`;

  const put = await page.request.put(`${file}/bytes`, { data: PNG, headers: TYPE });
  expect(put.status()).toBe(200);
  const ready = await page.request.post(`${file}/ready`);
  expect(ready.status()).toBe(200);
  for (const other of [
    put,
    ready,
    await page.request.get(`${base}/api/health`),
    await page.request.get(`${base}/api/tasks/${task.id}/attachments`),
    await page.request.get(`${base}/p/${projectId}`),
    await page.request.get(`${base}/login`),
  ])
    expect(other.headers()["content-security-policy"], other.url()).toBe(SITE_POLICY);

  const read = await page.request.get(file);
  expect(read.status()).toBe(200);
  expect(Buffer.compare(await read.body(), PNG)).toBe(0);
  expect(read.headers()["content-security-policy"]).toBe(
    `${SITE_POLICY}; default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; sandbox allow-same-origin`,
  );
  expect(read.headers()).toMatchObject({
    "x-content-type-options": "nosniff",
    "content-type": "image/png",
    "content-disposition": expect.stringMatching(/^inline;/),
    "cache-control": "private, max-age=300, no-transform",
  });
  expect(existsSync(path.join(dir, "projects", projectId, id))).toBe(true);

  // Opened in a tab of its own, the picture is still drawn.
  await page.goto(file);
  await expect.poll(() => page.evaluate(() => document.querySelector("img")?.naturalWidth)).toBe(1);
});

test("an MP4 opened at its own address plays", async ({ page }, testInfo) => {
  await register(page, "Opens A Tab");
  const projectId = await createProject(page, unique("Own tab"));
  const task = await newTask(page, projectId, "Has a recording");
  await page.goto(await serve(page, task.id, MP4));

  const player = page.locator("video");
  const read = <T>(what: (v: HTMLVideoElement) => T) => player.evaluate(what);
  await expect.poll(() => read((v) => v.videoWidth), { timeout: 15_000 }).toBe(320);
  await read((v) => v.play());
  await expect.poll(() => read((v) => v.ended)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("seen-own-tab.png") });
});

test("a script in a served file does not run", async ({ page }) => {
  await register(page, "Script Sender");
  const projectId = await createProject(page, unique("Script"));
  const task = await newTask(page, projectId, "Has a page for a file");
  const html =
    "<!doctype html><title>still</title><script>document.title = 'ran'</script><p>end</p>";
  const file = await serve(page, task.id, Buffer.from(html));

  /* The server says video, so no browser reads it as a page. The type is
     changed on the way, and the policy is all that stands before the script. */
  let policy: string | null = null;
  await page.route(`${file}*`, async (route) => {
    const response = await route.fetch();
    const headers = response.headers();
    headers["content-type"] = "text/html";
    if (policy) headers["content-security-policy"] = policy;
    await route.fulfill({ response, headers });
  });
  await page.goto(file);
  await expect(page.locator("p")).toHaveText("end");
  await expect(page).toHaveTitle("still");

  // Under the site's own policy it does run, so the title tells the two apart.
  policy = SITE_POLICY;
  await page.goto(`${file}?again`);
  await expect(page).toHaveTitle("ran");
});

test("a body that breaks, or says one byte too many, leaves nothing", async ({ page }) => {
  await register(page, "Bad Line");
  const projectId = await createProject(page, unique("Broken"));
  const task = await newTask(page, projectId, "Has no file");
  const size = 4 * 1024 * 1024;
  const id = await ask(page, task.id, size);
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const put = (headers: http.OutgoingHttpHeaders) =>
    http.request(`${base}/api/attachments/${id}/bytes`, {
      method: "PUT",
      headers: { ...TYPE, cookie, ...headers },
    });
  const final = path.join(dir, "projects", projectId, id);

  const broken = put({ "Content-Length": size });
  broken.on("error", () => {});
  broken.write(Buffer.alloc(size / 2));
  await expect.poll(halves).toHaveLength(1);
  broken.destroy();
  await expect.poll(halves).toEqual([]);
  expect(existsSync(final)).toBe(false);

  // With no length to check first, the server counts, and its answer arrives.
  const answer = await new Promise<{ status?: number; text: string }>((done, failed) => {
    const much = put({ "Transfer-Encoding": "chunked" });
    much.on("error", failed);
    much.on("response", (res) => {
      let text = "";
      res.on("data", (part) => (text += part));
      res.on("end", () => done({ status: res.statusCode, text }));
    });
    much.end(Buffer.alloc(size + 1));
  });
  expect(answer.status).toBe(413);
  expect(answer.text).toContain("larger than");
  await expect.poll(halves).toEqual([]);
  expect(existsSync(final)).toBe(false);
});

test("a reader who leaves in the middle leaves no open file behind", async ({ page }) => {
  await register(page, "Impatient");
  const projectId = await createProject(page, unique("Leaves"));
  const task = await newTask(page, projectId, "Has a large file");
  const body = Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024 - PNG.length)]);
  const id = await ask(page, task.id, body.length);
  const file = `${base}/api/attachments/${id}`;
  await page.request.put(`${file}/bytes`, { data: body, headers: TYPE });
  expect((await page.request.post(`${file}/ready`)).status()).toBe(200);
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");

  /* The files of the folder the server holds open, asked of the system. */
  const held = () => {
    const pid = String(server.pid);
    const list = existsSync(`/proc/${pid}/fd`)
      ? execFileSync("ls", ["-l", `/proc/${pid}/fd`], { encoding: "utf8" })
      : execFileSync("lsof", ["-p", pid], { encoding: "utf8" });
    return list.split("\n").filter((line) => line.includes(id)).length;
  };
  const readers = await Promise.all(
    Array.from(
      { length: 5 },
      () =>
        new Promise<http.IncomingMessage>((done, failed) => {
          http
            .get(file, { headers: { cookie } }, (res) => {
              res.on("error", () => {});
              res.once("readable", () => done(res));
            })
            .on("error", failed);
        }),
    ),
  );
  expect(held()).toBe(5);
  for (const reader of readers) reader.destroy();
  await expect.poll(held).toBe(0);
});

test("board.mjs attach puts a PNG on a task and prints its Markdown line", async ({ page }) => {
  await register(page, "Agent Owner");
  const projectId = await createProject(page, unique("Client"));
  const task = await newTask(page, projectId, "Wants a picture");
  const token = await connectAgent(page, projectId, "Builder");
  const shot = path.join(dir, "from-agent.png");
  writeFileSync(shot, PNG);

  const out = execFileSync(
    process.execPath,
    [path.resolve("examples/skill/ushabti/board.mjs"), "attach", task.key, shot],
    { env: { ...process.env, USHABTI_URL: base, USHABTI_TOKEN: token }, encoding: "utf8" },
  );
  expect(out.trim()).toMatch(/^!\[from-agent\.png\]\(\/api\/attachments\/[0-9a-f-]{36}\)$/);
  const read = await page.request.get(`${base}${/\((.*)\)/.exec(out)![1]}`);
  expect(read.status()).toBe(200);
  expect(Buffer.compare(await read.body(), PNG)).toBe(0);
});
