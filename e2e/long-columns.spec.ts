import { expect, test, type Page } from "@playwright/test";
import { column, columnOrder, createProject, inDatabase, register, unique } from "./helpers";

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

/** Puts `count` tasks straight into the project, archived or in Todo. */
async function seed(page: Page, projectId: string, count: number, archived: boolean) {
  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const status = board.properties.find((p: { name: string }) => p.name === "Status");
  const todo = status.options.find((o: { name: string }) => o.name === "Todo");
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
