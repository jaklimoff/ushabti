import { expect, type Page } from "@playwright/test";
import { column, columnOrder, createProject, inDatabase, register, test, unique } from "./helpers";

/*
 * USH-655: the Archived page and a tall column skip what is off screen in
 * layout and paint, with `content-visibility: auto`, and nothing a person does
 * there may tell.
 */

const ARCHIVED = 3_000;
const CARDS = 500;

/** A rank of the board's own form: digits that sort as the number does,
    ending above the lowest digit. */
const rankSql = (n: string) => `'a' || lpad(${n}::text, 5, '0') || '1'`;

type Property = { id: string; name: string; options: { id: string; name: string }[] };

/** Puts `count` tasks straight into the project, archived or in Todo. A live
    task has a Priority too, so its card and its row wear an icon. */
async function seed(page: Page, projectId: string, count: number, archived: boolean) {
  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const named = (name: string) => board.properties.find((p: Property) => p.name === name);
  const status: Property = named("Status");
  const todo = status.options.find((o) => o.name === "Todo")!;
  const priority: Property = named("Priority");
  await inDatabase(async (db) => {
    const made = await db.query(
      `insert into tasks (project_id, number, title, position, created_by, archived_at)
       select $1, n, $2 || lpad(n::text, 4, '0'), ${rankSql("n")},
              (select owner_id from projects where id = $1),
              case when $3 then now() - n * interval '20 minutes' end
         from generate_series(1, $4::int) as n
       returning id`,
      [projectId, archived ? "Archived task " : "Card ", archived, count],
    );
    await db.query(`update projects set task_counter = $2 where id = $1`, [projectId, count]);
    await db.query(
      `insert into task_values (task_id, property_id, value)
       select unnest($1::uuid[]), $2, to_jsonb($3::text)`,
      [made.rows.map((r: { id: string }) => r.id), status.id, todo.id],
    );
    if (archived) return;
    await db.query(
      `insert into task_values (task_id, property_id, value)
       select id, $2, to_jsonb(($3::text[])[1 + (row_number() over (order by id)) % 4])
         from unnest($1::uuid[]) as id`,
      [made.rows.map((r: { id: string }) => r.id), priority.id, priority.options.map((o) => o.id)],
    );
  });
}

/** The page scrolled to `y`, once it has drawn what came in. */
async function scrollPageTo(page: Page, y: number) {
  return page.evaluate(
    (to) =>
      new Promise<{ y: number; height: number; most: number }>((done) => {
        window.scrollTo(0, to);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const height = document.documentElement.scrollHeight;
            done({ y: window.scrollY, height, most: height - window.innerHeight });
          }),
        );
      }),
    y,
  );
}

test.describe("The archive of three thousand", () => {
  test("scrolls without the scroll bar jumping, and Find in page reaches a row off screen", async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await register(page);
    const projectId = await createProject(page, unique("Years"));
    await seed(page, projectId, ARCHIVED, true);

    await page.goto(`/p/${projectId}/archived`);
    await expect(page.getByTestId("archive-count")).toHaveText(String(ARCHIVED));
    const rows = page.getByTestId("archive-row");
    await expect(rows).toHaveCount(ARCHIVED);
    await expect(rows.first()).toBeVisible();

    // The far rows are skipped, not missing.
    const far = rows.filter({ hasText: "Archived task 2990" });
    expect(await far.evaluate((row) => getComputedStyle(row).contentVisibility)).toBe("auto");

    // Every step down the page: the page is as tall as it was, and the
    // scroll bar is where it was put.
    const first = await scrollPageTo(page, 0);
    for (const y of [900, 4_000, 20_000, 60_000, 100_000, 30_000, 2_000]) {
      const seen = await scrollPageTo(page, y);
      expect(seen.height, `the page's height at ${y}`).toBe(first.height);
      expect(seen.y, `the scroll at ${y}`).toBe(Math.min(y, first.most));
    }

    // Find in page, as Cmd+F finds it: the browser's own search.
    await scrollPageTo(page, 0);
    // `window.find` is Chromium's and not in the DOM types.
    const found = await page.evaluate(() =>
      (window as unknown as { find: (text: string) => boolean }).find("Archived task 2990"),
    );
    expect(found).toBe(true);
    await expect(far).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath("seen-archive-found.png") });
  });
});

test.describe("A column of five hundred", () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page);
    const projectId = await createProject(page, unique("Tall"));
    await seed(page, projectId, CARDS, false);
    await page.goto(`/p/${projectId}`);
    // Counted, and then shown: the page streams in hidden before it swaps.
    await expect(column(page, "Todo").getByTestId("card")).toHaveCount(CARDS);
    await expect(column(page, "Todo").getByTestId("card").first()).toBeVisible();
  });

  test("a card dragged down with auto-scroll lands where its marker said", async ({
    page,
  }, testInfo) => {
    const todo = column(page, "Todo");
    const body = todo.getByTestId("column-body");
    const box = (await body.boundingBox())!;
    const lifted = todo.getByTestId("card").filter({ hasText: "Card 0002" });
    const from = (await lifted.boundingBox())!;

    await page.mouse.move(from.x + from.width / 2, from.y + 18);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 6, from.y + 30, { steps: 5 });
    // Into the bottom edge, where the column scrolls under the card.
    const x = box.x + box.width / 2;
    const edge = box.y + box.height - 3;
    await page.mouse.move(x, edge, { steps: 12 });
    await expect
      .poll(() => body.evaluate((el) => el.scrollTop), { timeout: 45_000 })
      .toBeGreaterThan(1_000);
    // Out of the edge, so the column stops, and still over the cards.
    const mid = box.y + box.height / 2;
    await page.mouse.move(x, mid, { steps: 12 });
    await page.mouse.move(x, mid + 4, { steps: 2 });

    /* The marker is the slot the card left. While it is carried the cards
       slide by transforms and keep their places in the page, so the order the
       marker says is the order on screen, once two reads agree: the cards
       slide into the gap, and nothing says they stopped. */
    const order = () =>
      body.evaluate((el) =>
        [...el.querySelectorAll<HTMLElement>('[data-testid="card"]')]
          .map((card) => ({
            top: card.getBoundingClientRect().top,
            title: card.querySelector('[data-testid="card-title"]')?.textContent ?? "",
          }))
          .sort((a, b) => a.top - b.top)
          .map((card) => card.title),
      );
    let marked: string[] = [];
    let last = "";
    await expect
      .poll(
        async () => {
          marked = await order();
          const at = marked.indexOf("Card 0002");
          const seen = marked.slice(at - 1, at + 2).join("|");
          const still = at > 10 && seen === last;
          last = seen;
          return still;
        },
        { timeout: 15_000, intervals: [250] },
      )
      .toBe(true);
    const at = marked.indexOf("Card 0002");
    const before = marked[at - 1];
    // And it is on screen, where the person sees it.
    const slot = (await lifted.boundingBox())!;
    expect(slot.y).toBeGreaterThan(box.y);
    expect(slot.y + slot.height).toBeLessThan(box.y + box.height);
    await page.screenshot({ path: testInfo.outputPath("seen-column-marker.png") });

    const moved = page.waitForResponse(
      (r) => /\/api\/tasks\/[0-9a-f-]+\/move$/.test(new URL(r.url()).pathname) && r.ok(),
    );
    await page.mouse.up();
    await moved;
    const landed = await columnOrder(page, "Todo");
    expect(landed[landed.indexOf("Card 0002") - 1]).toBe(before);

    // And the server kept it there.
    await page.reload();
    await expect(todo.getByTestId("card")).toHaveCount(CARDS);
    await expect(todo.getByTestId("card").first()).toBeVisible();
    const kept = await columnOrder(page, "Todo");
    expect(kept[kept.indexOf("Card 0002") - 1]).toBe(before);
  });

  test("the cursor keys bring a card off screen into view, wearing its ring", async ({
    page,
  }, testInfo) => {
    const todo = column(page, "Todo");
    const firstCard = todo.getByTestId("card").first();
    await firstCard.focus();
    await page.keyboard.press("End");
    const last = todo
      .getByTestId("card")
      .filter({ hasText: `Card ${String(CARDS).padStart(4, "0")}` });
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport();
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowUp");
    const up = todo
      .getByTestId("card")
      .filter({ hasText: `Card ${String(CARDS - 3).padStart(4, "0")}` });
    await expect(up).toBeFocused();
    await expect(up).toBeInViewport();
    // The ring is outside the card, and the card's paint containment clips
    // only what is inside it.
    expect(await up.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    await up.screenshot({ path: testInfo.outputPath("seen-cursor-ring.png") });
  });
});

/*
 * USH-745: a big board or list opened from a link answers as soon as it is
 * drawn. A Suspense boundary round each icon made the page hydrate one icon
 * at a time, and each time it started the whole render again: a 500-card
 * board took about 344 commits. The count is of React's own commits, through
 * the hook React's DevTools use, so it holds on any machine.
 */

/** Counts each React commit, and when the last one was. */
const COUNT_COMMITS = () => {
  const w = window as unknown as { commits: number; lastCommit: number };
  w.commits = 0;
  w.lastCommit = performance.now();
  Object.defineProperty(window, "__REACT_DEVTOOLS_GLOBAL_HOOK__", {
    configurable: true,
    value: {
      renderers: new Map(),
      supportsFiber: true,
      inject: (renderer: unknown) => {
        const hook = (
          window as unknown as {
            __REACT_DEVTOOLS_GLOBAL_HOOK__: { renderers: Map<number, unknown> };
          }
        ).__REACT_DEVTOOLS_GLOBAL_HOOK__;
        const id = hook.renderers.size + 1;
        hook.renderers.set(id, renderer);
        return id;
      },
      onCommitFiberRoot: () => {
        w.commits += 1;
        w.lastCommit = performance.now();
      },
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: () => {},
      onScheduleFiberRoot: () => {},
      checkDCE: () => {},
    },
  });
};

/** The commits from the address to a page that is live and has held still
    for a second. */
async function commitsUntilStill(page: Page) {
  await expect(page.getByTestId("live-dot")).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(
    () => performance.now() - (window as unknown as { lastCommit: number }).lastCommit > 1_000,
    undefined,
    { timeout: 60_000 },
  );
  return page.evaluate(() => (window as unknown as { commits: number }).commits);
}

const MOST_COMMITS = 60;

test.describe("Five hundred tasks opened by their address", () => {
  test("the board and a list of them hold still in under 60 commits", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await register(page);
    const projectId = await createProject(page, unique("Brought in"));
    await seed(page, projectId, CARDS, false);
    const made = await page.request.post(`/api/projects/${projectId}/views`, {
      data: { name: "Every task", kind: "list" },
    });
    expect(made.status()).toBe(201);
    const list = ((await made.json()) as { view: { id: string } }).view.id;
    await page.addInitScript(COUNT_COMMITS);

    await page.goto(`/p/${projectId}`);
    const cards = column(page, "Todo").getByTestId("card");
    await expect(cards).toHaveCount(CARDS);
    await expect(page.locator('[data-testid="card"] svg[data-icon]').first()).toBeVisible();
    const onBoard = await commitsUntilStill(page);
    console.log(`USH-745 board of ${CARDS}: ${onBoard} commits`);
    expect(onBoard, "the hook counts").toBeGreaterThan(0);
    expect(onBoard).toBeLessThan(MOST_COMMITS);
    await page.screenshot({ path: testInfo.outputPath("seen-board-of-500.png") });

    await page.goto(`/p/${projectId}?view=${list}`);
    await expect(page.getByTestId("list-row")).toHaveCount(CARDS);
    await expect(page.locator('[data-testid="list-row"] svg[data-icon]').first()).toBeVisible();
    const inList = await commitsUntilStill(page);
    console.log(`USH-745 list of ${CARDS}: ${inList} commits`);
    expect(inList, "the hook counts").toBeGreaterThan(0);
    expect(inList).toBeLessThan(MOST_COMMITS);
    await page.screenshot({ path: testInfo.outputPath("seen-list-of-500.png") });
  });
});

/*
 * The numbers in the commit message. It runs only when asked, with
 * MEASURE=1: "before" is the same build with every `content-visibility`
 * turned off, which is what the page drew before.
 */
test.describe("How long it takes", () => {
  // eslint-disable-next-line playwright/no-skipped-test -- numbers for a commit message, not a check
  test.skip(!process.env.MEASURE, "measures only when asked");

  /** Scrolls 60 px a frame for 150 frames and gives the frames' times. */
  async function frames(page: Page, scroller: string | null) {
    const deltas = await page.evaluate(
      (selector) =>
        new Promise<number[]>((done) => {
          const target = selector
            ? document.querySelector<HTMLElement>(selector)!
            : document.scrollingElement!;
          const out: number[] = [];
          let last = performance.now();
          const tick = (now: number) => {
            out.push(now - last);
            last = now;
            if (out.length > 150) return done(out.slice(1));
            target.scrollTop += 60;
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
      scroller,
    );
    deltas.sort((a, b) => a - b);
    const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
    const r = (n: number) => Math.round(n * 10) / 10;
    return `mean ${r(mean)} ms, p95 ${r(deltas[Math.floor(deltas.length * 0.95)])} ms, max ${r(deltas[deltas.length - 1])} ms`;
  }

  /* The first frame that shows the rows, counted from the navigation: the
     page streams in hidden and swaps, so a paint entry finds the skeleton. */
  const WATCH = (selector: string) => {
    const w = window as unknown as { shownAt?: number };
    const look = () => {
      if (document.querySelector(selector)?.checkVisibility()) {
        requestAnimationFrame(() => (w.shownAt = performance.now()));
        return;
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  };
  const shownAt = async (page: Page) => {
    await page.waitForFunction(() => (window as unknown as { shownAt?: number }).shownAt);
    return Math.round(
      await page.evaluate(() => (window as unknown as { shownAt: number }).shownAt),
    );
  };

  const OFF = () => {
    const style = document.createElement("style");
    style.textContent = "* { content-visibility: visible !important; }";
    document.documentElement.appendChild(style);
  };

  for (const when of ["before", "after"] as const) {
    test(`the archive and a tall column, ${when}`, async ({ browser }) => {
      test.setTimeout(240_000);
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      if (when === "before") await page.addInitScript(OFF);
      await register(page);
      const archive = await createProject(page, unique("Years"));
      await seed(page, archive, ARCHIVED, true);
      const tall = await createProject(page, unique("Tall"));
      await seed(page, tall, CARDS, false);

      const said: string[] = [];
      const archiveAt: number[] = [];
      await page.addInitScript(WATCH, '[data-testid="archive-row"], [data-testid="card"]');
      for (let run = 0; run < 5; run += 1) {
        await page.goto(`/p/${archive}/archived`);
        archiveAt.push(await shownAt(page));
      }
      said.push(`archive shown ${archiveAt.join(", ")} ms`);
      said.push(`archive scroll ${await frames(page, null)}`);
      const columnAt: number[] = [];
      for (let run = 0; run < 5; run += 1) {
        await page.goto(`/p/${tall}`);
        columnAt.push(await shownAt(page));
      }
      await expect(column(page, "Todo").getByTestId("card")).toHaveCount(CARDS);
      said.push(`column shown ${columnAt.join(", ")} ms`);
      const body = await column(page, "Todo")
        .getByTestId("column-body")
        .evaluate((el) => {
          el.id = "measured-column";
          return "#measured-column";
        });
      said.push(`column scroll ${await frames(page, body)}`);
      console.log(`MEASURE ${when}: ${said.join("; ")}`);
      await context.close();
    });
  }
});
