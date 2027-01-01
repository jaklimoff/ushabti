import { byTestId } from "@/test/locate";
import { optionOf } from "@/test/dto";
import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent, type Locator } from "vitest/browser";
import { defaultCardView } from "@/lib/card-view";
import type { BoardData, PropertyDTO, PropertyType } from "@/lib/types";
import { newProject, renderWithBoard, withAgent, withRun, withTask } from "@/test/board";
import { serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * The pane beside the palette's hits: the task under the cursor, read from
 * what the board holds. What `buildPane` decides has unit tests of its own in
 * `card-view.test.ts`; these draw it.
 */

const pane = () => byTestId("search-pane");
const labels = () =>
  byTestId("search-pane-label")
    .elements()
    .map((el) => el.textContent ?? "");

/** The element's words hold `text`. `toHaveTextContent` asks for all of them. */
async function says(locator: Locator, text: string | RegExp) {
  const words = () => locator.element().textContent ?? "";
  if (typeof text === "string") await expect.poll(words).toContain(text);
  else await expect.poll(words).toMatch(text);
}

async function find(words: string) {
  if (!byTestId("search-box").query()) await byTestId("search-button").click();
  await byTestId("search-box").fill(words);
  await expect.element(byTestId("search-hits")).toBeVisible();
}

async function draw(data: BoardData) {
  return renderWithBoard(<BoardShell initialTask={null} />, data, serving(data).answer);
}

/**
 * The clock stands on the day the fixtures were made. The day a task was made
 * names its year only in another year, so a real clock changes the words.
 */
function onTheFixturesDay() {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-08T12:00:00.000Z") });
}

afterEach(async () => {
  vi.useRealTimers();
  await page.viewport(1440, 900);
});

/** One property of each type, in the order given, and no Status among them. */
const EVERY_TYPE: [string, PropertyType][] = [
  ["Kind", "select"],
  ["Tags", "multi_select"],
  ["Cycle", "iteration"],
  ["Owner", "person"],
  ["Notes", "text"],
  ["Points", "number"],
  ["Due on", "date"],
  ["Signed off", "checkbox"],
  ["Pull request", "link"],
  ["Waits on", "relation"],
];

/**
 * A project with no Status: one property of each type, laid in Settings in
 * the order given, which is not the order they were made in. The card view
 * is the default one, which leaves most of them off the card.
 */
function everyType(order: string[]): BoardData {
  const data = newProject();
  const made: PropertyDTO[] = EVERY_TYPE.map(([name, type], i) => ({
    id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    name,
    type,
    position: "",
    config: {},
    options:
      type === "select" || type === "multi_select" || type === "iteration"
        ? ["One", "Two", "Three", "Four"].map((o, j) =>
            optionOf({
              id: `20000000-0000-4000-8000-${String(i * 10 + j).padStart(12, "0")}`,
              name: `${name} ${o}`,
              color: "#4b8fbe",
              position: `a${j}`,
              startAt: type === "iteration" ? "2026-10-01" : null,
              targetAt: type === "iteration" ? "2026-10-14" : null,
            }),
          )
        : [],
  }));
  data.properties = order.map((name, i) => ({
    ...made.find((p) => p.name === name)!,
    position: `a${String(i).padStart(7, "0")}`,
  }));
  for (const view of data.views) view.groupById = null;
  data.cardView = defaultCardView(data.properties, null);
  return data;
}

describe("The pane beside the hits", () => {
  test("moving through the hits changes the pane and sends no request", async () => {
    const data = newProject();
    withTask(data, "Log in with a passkey", { Status: "Todo" });
    withTask(data, "Write the login guide", { Status: "In Progress" });
    const { sent } = await draw(data);
    const asked = () => sent().filter((r) => !r.path.endsWith("/stream"));

    await find("log");
    await expect.element(pane()).toHaveAttribute("data-task", "TST-1");
    await says(pane(), "Log in with a passkey");
    const before = asked().length;

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(pane()).toHaveAttribute("data-task", "TST-2");
    await says(pane(), "Write the login guide");
    await says(pane(), "In Progress");

    // The pointer moves it too.
    await byTestId("search-hit").first().hover();
    await expect.element(pane()).toHaveAttribute("data-task", "TST-1");
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(pane()).toHaveAttribute("data-task", "TST-2");

    expect(asked().slice(before)).toEqual([]);

    // A press on the pane opens the task, as Enter does.
    await pane().click();
    await expect.element(byTestId("task-title")).toHaveTextContent("Write the login guide");
  });

  test("a project with no Status shows every valued property in the order of Settings", async () => {
    onTheFixturesDay();
    const order = [
      "Points",
      "Owner",
      "Waits on",
      "Tags",
      "Signed off",
      "Kind",
      "Due on",
      "Cycle",
      "Notes",
      "Pull request",
    ];
    const data = everyType(order);
    const other = withTask(data, "The other one");
    withTask(data, "Every kind of value", {
      Kind: "Kind Two",
      Tags: ["Tags One", "Tags Three"],
      Owner: data.members[0].id,
      Notes: "A short note",
      Points: 8,
      "Signed off": false,
      "Pull request": ["https://github.com/acme/app/pull/12"],
      "Waits on": [other.id],
      Cycle: "Cycle One",
    });
    await draw(data);

    await find("every kind");
    await says(pane(), "Every kind of value");
    // The box is not ticked and the date is empty, so neither is drawn.
    expect(labels()).toEqual(order.filter((n) => n !== "Signed off" && n !== "Due on"));
    await says(pane(), "Kind Two");
    await says(pane(), "Ada Tester");
    await says(pane(), "acme/app#12");
    await says(pane(), "TST-1");
    await expect.element(byTestId("search-pane-more")).not.toBeInTheDocument();
    await expect.element(byTestId("search-pane-made")).toHaveTextContent("Made 8 Oct");
    const pr = labels().indexOf("Pull request");
    expect(byTestId("search-pane-value").elements()[pr].getAttribute("data-room")).toBe("whole");
  });

  test("a select, iteration, person, date, checkbox and number take half a line; the rest the whole", async () => {
    const data = everyType([
      "Kind",
      "Cycle",
      "Owner",
      "Due on",
      "Signed off",
      "Points",
      "Tags",
      "Notes",
      "Waits on",
      "Pull request",
    ]);
    const other = withTask(data, "The other one");
    withTask(data, "Every kind of value", {
      Kind: "Kind Two",
      Tags: ["Tags One"],
      Cycle: "Cycle One",
      Owner: data.members[0].id,
      Notes: "A short note",
      Points: 8,
      "Due on": "2026-10-20",
      "Signed off": true,
      "Pull request": ["https://github.com/acme/app/pull/12"],
      "Waits on": [other.id],
    });
    await draw(data);

    await find("every kind");
    await says(pane(), "Every kind of value");
    const rooms = Object.fromEntries(
      byTestId("search-pane-value")
        .elements()
        .map((el, i) => [labels()[i], el.getAttribute("data-room")]),
    );
    // Ten values in seven lines: the last one is said, not drawn.
    expect(rooms).toEqual({
      Kind: "half",
      Cycle: "half",
      Owner: "half",
      "Due on": "half",
      "Signed off": "half",
      Points: "half",
      Tags: "whole",
      Notes: "whole",
      "Waits on": "whole",
    });
    await expect.element(byTestId("search-pane-more")).toHaveTextContent("1 more in the task");

    // A half sits beside a half; a whole spans the line.
    const box = (name: string) => {
      const i = labels().indexOf(name);
      return byTestId("search-pane-value").elements()[i].getBoundingClientRect();
    };
    expect(box("Cycle").top).toBe(box("Kind").top);
    expect(box("Cycle").left).toBeGreaterThan(box("Kind").right);
    expect(box("Owner").top).toBeGreaterThan(box("Kind").top);
    expect(box("Notes").width).toBeGreaterThan(box("Owner").width * 2);
  });

  test("a task with more than six lines of values shows six and how many more it holds", async () => {
    const data = newProject();
    const names = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
    for (const [i, name] of names.entries()) {
      data.properties.push({
        id: `30000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        name: `Note ${name}`,
        type: "text",
        position: `z${i}`,
        config: {},
        options: [],
      });
    }
    withTask(
      data,
      "A task full of notes",
      Object.fromEntries(names.map((n) => [`Note ${n}`, `Words of ${n}`])),
    );
    await draw(data);

    await find("full of notes");
    await says(pane(), "A task full of notes");
    expect(labels()).toEqual(names.slice(0, 6).map((n) => `Note ${n}`));
    await expect.element(byTestId("search-pane-more")).toHaveTextContent("3 more in the task");
  });

  test("a task with no values has no values block, and its counts sit at the foot", async () => {
    onTheFixturesDay();
    const data = newProject();
    const task = withTask(data, "Nothing set on it");
    task.checklistDone = 1;
    task.checklistTotal = 4;
    task.commentCount = 3;
    task.createdBy = data.members[0].id;
    await draw(data);

    await find("nothing set");
    await says(pane(), "Nothing set on it");
    await expect.element(byTestId("search-pane-values")).not.toBeInTheDocument();
    await expect.element(byTestId("search-pane-accent")).not.toBeInTheDocument();
    await says(byTestId("search-pane-checklist"), "1 / 4");
    await expect.element(byTestId("search-pane-comments")).toHaveTextContent("3 comments");
    await expect
      .element(byTestId("search-pane-made"))
      .toHaveTextContent("Made 8 Oct by Ada Tester");
  });

  test("a square before the key wears the colour the card does, and no rule parts the values", async () => {
    const data = newProject();
    withTask(data, "Coloured by its priority", { Status: "Todo", Priority: "Urgent" });
    await draw(data);

    await find("coloured");
    const square = byTestId("search-pane-accent");
    await expect.element(square).toHaveStyle({ backgroundColor: "rgb(224, 87, 77)" });
    // An 8 px square, the first thing on the key's line, and no stripe across the top.
    const el = square.element() as HTMLElement;
    expect(getComputedStyle(el).width).toBe("8px");
    expect(getComputedStyle(el).height).toBe("8px");
    expect(el.nextElementSibling?.textContent).toBe("TST-1");
    expect(pane().element().firstElementChild?.contains(el)).toBe(true);
    expect(pane().element().firstElementChild?.getBoundingClientRect().height).toBeGreaterThan(8);

    // The values stand 12 px apart, with no rule between them.
    const values = byTestId("search-pane-values").element();
    expect(getComputedStyle(values).rowGap).toBe("12px");
    for (const cell of Array.from(values.children)) {
      const look = getComputedStyle(cell);
      expect(look.borderTopWidth).toBe("0px");
      expect(look.borderBottomWidth).toBe("0px");
    }
    // The pane sits on the palette's ground, parted from the list by one rule.
    const look = getComputedStyle(pane().element());
    expect(look.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(look.borderLeftWidth).toBe("1px");
  });

  test("an archived hit says it is archived and shows the found line, with no values", async () => {
    const data = newProject();
    const old = {
      id: crypto.randomUUID(),
      number: 1,
      key: "TST-1",
      title: "Nothing in the title",
      position: "a1",
      archivedAt: "2026-09-01T10:00:00.000Z",
      shippedIn: "0.2 Agents",
    };
    data.archived.push(old);
    const served = serving(data).answer;
    await renderWithBoard(<BoardShell initialTask={null} />, data, (sent) =>
      sent.path.endsWith("/search")
        ? {
            body: {
              hits: [{ task: { ...old }, snippet: "The queue survives a reload." }],
              total: 1,
            },
          }
        : served(sent),
    );

    await find("queue");
    await expect.element(pane()).toHaveAttribute("data-task", "TST-1");
    await says(pane(), /archived \d+ (days?|months?) ago/);
    await expect
      .element(byTestId("search-pane-shipped"))
      .toHaveTextContent("Shipped in 0.2 Agents");
    await expect
      .element(byTestId("search-pane-found"))
      .toHaveTextContent("The queue survives a reload.");
    await expect.element(byTestId("search-pane-values")).not.toBeInTheDocument();
    await expect.element(byTestId("search-pane-made")).not.toBeInTheDocument();
  });

  /* From e2e/search-pane.spec.ts, "the palette shows the task under the
     cursor beside the hits". */
  test("wide, the list keeps 400 px and the pane takes the rest of 940", async () => {
    const data = newProject();
    withTask(data, "Log in with a passkey", { Status: "Todo" });
    await draw(data);
    await find("log");
    await expect.element(pane()).toBeVisible();
    const dialog = page.getByRole("dialog", { name: "Search or jump to" }).element();
    await expect.poll(() => Math.round(dialog.getBoundingClientRect().width)).toBe(940);
    const hits = page.getByRole("listbox").element().getBoundingClientRect();
    const beside = pane().element().getBoundingClientRect();
    expect(Math.round(hits.width)).toBe(400);
    expect(beside.x).toBeGreaterThan(hits.x + hits.width - 1);
  });

  test("under 900 px, and with no hits, there is no pane", async () => {
    const data = newProject();
    withTask(data, "Log in with a passkey", { Status: "Todo" });
    await draw(data);

    await find("log");
    await expect.element(pane()).toBeVisible();

    await byTestId("search-box").fill("nothing like it");
    await expect.element(byTestId("search-hits")).toHaveTextContent("No task by those words.");
    await expect.element(pane()).not.toBeInTheDocument();

    await page.viewport(800, 800);
    await byTestId("search-box").fill("log");
    await expect.element(byTestId("search-hit")).toBeVisible();
    await expect.element(pane()).not.toBeInTheDocument();

    // Wide again, it comes back.
    await page.viewport(1440, 900);
    await expect.element(pane()).toBeVisible();
  });

  test("a whole line too long for the pane is cut after a chip and says how many more", async () => {
    const data = newProject();
    const words = ["accessibility", "performance", "documentation", "infrastructure"];
    const names = Array.from({ length: 10 }, (_, i) => `${words[i % 4]} ${i + 1}`);
    data.properties.push({
      id: "40000000-0000-4000-8000-000000000001",
      name: "Topics",
      type: "multi_select",
      position: "z0",
      config: {},
      options: names.map((name, j) =>
        optionOf({
          id: `40000000-0000-4000-8000-0000000001${String(j).padStart(2, "0")}`,
          name,
          color: "#4b8fbe",
          position: `a${j}`,
        }),
      ),
    });
    withTask(data, "Many topics on it", { Topics: names });
    await draw(data);

    await find("many topics");
    const cut = byTestId("search-pane-cut");
    await expect.element(cut).toBeVisible();
    const line = cut.element().parentElement!;
    const drawn = line.querySelectorAll("[data-item]").length;
    expect(drawn).toBeGreaterThan(0);
    expect(drawn).toBeLessThan(names.length);
    await expect.element(cut).toHaveTextContent(`and ${names.length - drawn} more`);
    // The line fits, and every chip on it is whole.
    expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    const edge = line.getBoundingClientRect().right;
    for (const chip of line.querySelectorAll("[data-item]")) {
      expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(edge + 0.5);
    }
    expect(cut.element().getBoundingClientRect().right).toBeLessThanOrEqual(edge + 0.5);
  });

  test("one long value on a whole line ends in an ellipsis inside the pane", async () => {
    const data = newProject();
    data.properties.push({
      id: "50000000-0000-4000-8000-000000000001",
      name: "Notes",
      type: "text",
      position: "z0",
      config: {},
      options: [],
    });
    withTask(data, "A long note", { Notes: "word ".repeat(200).trim() });
    await draw(data);

    await find("long note");
    const value = byTestId("search-pane-value");
    await expect.element(value).toBeVisible();
    await expect.element(byTestId("search-pane-cut")).not.toBeInTheDocument();
    const line = value.element().firstElementChild!;
    expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
  });
});

describe("The description, the run and the parent in the pane", () => {
  test("the description is drawn as the page draws it, with the found words marked", async () => {
    const data = newProject();
    withTask(data, "The guide");
    const task = withTask(data, "Ship the passkey login");
    task.description =
      "Log in with a **passkey**, as TST-1 says.\n\n- One `passkey` in code\n- [A passkey link](https://example.com/passkey)";
    await draw(data);

    await find("passkey");
    const md = byTestId("search-pane-markdown");
    await expect.element(md).toHaveAttribute("data-rendered", "true");
    const box = md.element();
    expect(box.querySelector("strong")).not.toBeNull();
    expect(box.querySelector("li")).not.toBeNull();
    // A key reads as the page reads it: a chip that links to its task.
    expect(box.querySelector("a[data-task-key] [data-key-code]")?.textContent).toBe("TST-1");
    expect(box.querySelector("a[data-task-key] [data-key-title]")?.textContent).toBe("The guide");
    // Marked where it stands, and never inside code.
    await expect
      .poll(() => [...box.querySelectorAll("mark")].map((m) => m.textContent?.toLowerCase()))
      .toEqual(["passkey", "passkey"]);
    expect(box.querySelector("code mark")).toBeNull();
    expect(box.querySelector("strong > mark")).not.toBeNull();
    // Nothing in it takes the focus or a press.
    expect(byTestId("search-pane-description").element().hasAttribute("inert")).toBe(true);
    await expect.element(byTestId("search-box")).toHaveFocus();

    // A press on a link opens the task, and goes nowhere else.
    await page.elementLocator(box.querySelector("a[href^='https']")!).click({ force: true });
    await expect.element(byTestId("task-title")).toHaveTextContent("Ship the passkey login");
  });

  test("a long description is cut by the pane and fades; a short one does not", async () => {
    const data = newProject();
    const long = withTask(data, "Long words");
    long.description = Array.from({ length: 60 }, (_, i) => `Paragraph ${i} of it.`).join("\n\n");
    const short = withTask(data, "Short words");
    short.description = "Just one line.";
    await draw(data);

    await find("long words");
    const desc = byTestId("search-pane-description");
    await expect.element(desc).toHaveAttribute("data-cut", "true");
    const el = desc.element() as HTMLElement;
    expect(getComputedStyle(el).overflowY).toBe("hidden");
    expect(getComputedStyle(el).maskImage).toContain("linear-gradient");
    // It stays inside the pane: the foot is still drawn under it.
    const foot = byTestId("search-pane-made").element().getBoundingClientRect();
    expect(el.getBoundingClientRect().bottom).toBeLessThanOrEqual(foot.top);
    expect(pane().element().getBoundingClientRect().bottom).toBeGreaterThanOrEqual(foot.bottom);

    await find("short words");
    await expect.element(desc).toHaveTextContent("Just one line.");
    await expect.element(desc).not.toHaveAttribute("data-cut");
  });

  test("a task with no description draws nothing there", async () => {
    const data = newProject();
    withTask(data, "Nothing written").description = "  \n ";
    await draw(data);

    await find("nothing written");
    await says(pane(), "Nothing written");
    await expect.element(byTestId("search-pane-description")).not.toBeInTheDocument();
  });

  test("an open run shows the card's one line under the title", async () => {
    const data = newProject();
    const task = withTask(data, "Being built");
    withTask(data, "Being left alone");
    const agent = withAgent(data, "Builder");
    withRun(data, task, agent, { step: "Writing the tests" });
    await draw(data);

    await find("being built");
    const run = byTestId("search-pane-run");
    await says(run, "Builder");
    await says(run, "Writing the tests");
    await says(run, /\d+m/);
    const title = pane().element().querySelector("h2")!.getBoundingClientRect();
    expect(run.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(title.bottom);

    await find("being left");
    await expect.element(byTestId("search-pane-run")).not.toBeInTheDocument();
  });

  test("a part names its parent under the title; a parent on no board names nothing", async () => {
    const data = newProject();
    const epic = withTask(data, "The epic");
    withTask(data, "A part of it").parentId = epic.id;
    withTask(data, "A lost part").parentId = crypto.randomUUID();
    await draw(data);

    await find("a part of");
    const parent = byTestId("search-pane-parent");
    await expect.element(parent).toHaveTextContent("Part of TST-1The epic");
    const title = pane().element().querySelector("h2")!.getBoundingClientRect();
    expect(parent.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(title.bottom);

    await find("a lost part");
    await says(pane(), "A lost part");
    await expect.element(byTestId("search-pane-parent")).not.toBeInTheDocument();
    await find("the epic");
    await says(pane(), "The epic");
    await expect.element(byTestId("search-pane-parent")).not.toBeInTheDocument();
  });
});
