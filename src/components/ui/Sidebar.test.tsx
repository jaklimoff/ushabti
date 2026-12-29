import { byTestId, gone } from "@/test/locate";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { BoardShell } from "@/components/board/BoardApp";
import type { InboxCount } from "@/lib/inbox";
import type { ProjectNow } from "@/lib/queries";
import { FOLD_COOKIE, type SidebarList } from "@/lib/sidebar";
import type { BoardData } from "@/lib/types";
import { newProject, renderWithBoard, withRun, withTask, type Answer } from "@/test/board";
import { at } from "@/test/next-navigation";
import { Sidebar } from "./Sidebar";
import { PROJECTS_MOVED, SidebarProvider } from "./SidebarProvider";
import styles from "./Sidebar.module.css";

/*
 * The sidebar is the one way to another project. It took the place of the
 * project-name menu, and these are that menu's tests, asked of the sidebar:
 * which projects it names, which one is open, where a press goes, and how a
 * phone reaches it. The page around it is the board, as the layout draws it.
 */

const sidebar = () => byTestId("sidebar");
const square = (name: string) =>
  page.getByRole("link", { name: new RegExp(`^${name}:`) }).and(byTestId("sidebar-project"));
const card = (title: string) => byTestId("card").filter({ hasText: title });
const rectOf = (el: Element) => el.getBoundingClientRect();

const other = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, "0")}`;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function now(project: Partial<ProjectNow> & { id: string; key: string; name: string }): ProjectNow {
  return { color: "#7c8cff", waiting: 0, handedOver: 0, agents: [], lastAt: null, ...project };
}

/* A link the sidebar draws is a plain anchor in a test, and following it
   would take the whole test page away. So it is written down and not followed. */
let followed: string[] = [];
function follow(event: MouseEvent) {
  const link = (event.target as Element | null)?.closest?.("a");
  if (!link) return;
  event.preventDefault();
  followed.push(link.getAttribute("href") ?? "");
}

beforeEach(() => {
  followed = [];
  document.addEventListener("click", follow);
  document.cookie = `${FOLD_COOKIE}=; path=/; max-age=0`;
});

afterEach(async () => {
  document.removeEventListener("click", follow);
  at.pathname = null;
  await page.viewport(1440, 900);
});

/**
 * Lantern is open on the board, and Harbour is the person's other project. An
 * agent works in Harbour and another waits in it. What `/api/home/projects`
 * answers can be changed by the test, and is read on every ring.
 */
function twoProjects(more: Partial<ProjectNow> = {}) {
  const data = newProject();
  data.project.name = "Lantern";
  at.pathname = `/p/${data.project.id}`;
  const lantern = now({ ...data.project, waiting: 5 });
  const harbour = now({
    id: other(1),
    key: "HAR",
    name: "Harbour",
    color: "#c97a5a",
    agents: [
      { id: other(7), name: "Builder", taskKey: "HAR-3", reportedAt: ago(2), working: true },
    ],
    ...more,
  });
  const server = {
    projects: [harbour, lantern],
    lists: [] as SidebarList[],
    inbox: { count: 0, any: false },
  };
  const answer: Answer = ({ method, path }) =>
    method === "GET" && path === "/api/home/projects"
      ? { body: { projects: server.projects, inbox: server.inbox } }
      : method === "GET" && path === "/api/lists"
        ? { body: { lists: server.lists } }
        : undefined;
  return { data, harbour, lantern, server, answer };
}

function drawn(
  server: { projects: ProjectNow[]; lists: SidebarList[]; inbox?: InboxCount },
  folded = true,
) {
  return function Around(board: ReactNode) {
    return (
      <SidebarProvider
        projects={server.projects}
        lists={server.lists}
        inbox={server.inbox}
        folded={folded}
      >
        <div className={styles.frame}>
          <Sidebar />
          <div className={styles.page}>{board}</div>
        </div>
      </SidebarProvider>
    );
  };
}

async function draw(made: ReturnType<typeof twoProjects>, folded = true) {
  return renderWithBoard(<BoardShell initialTask={null} />, made.data, made.answer, {
    around: drawn(made.server, folded),
  });
}

describe("The folded sidebar", () => {
  test("names my projects in my order, marks this one, and opens the one I pick", async () => {
    const made = twoProjects();
    await draw(made);

    await expect.element(sidebar()).toHaveAttribute("data-folded", "true");
    expect(sidebar().element().getBoundingClientRect().width).toBe(56);
    const names = byTestId("sidebar-project")
      .elements()
      .map((a) => a.getAttribute("aria-label")?.split(":")[0]);
    expect(names).toEqual(["Harbour", "Lantern"]);
    await expect.element(square("Lantern")).toHaveAttribute("aria-current", "page");
    await expect.element(square("Harbour")).not.toHaveAttribute("aria-current");
    /* The start of the key, on the project's colour: one letter made USH
       and USHA the same square. */
    expect(square("Harbour").getByTestId("sidebar-square").element().textContent).toBe("HAR");
    /* A board is open, so Home is not marked. */
    await expect
      .element(sidebar().getByRole("link", { name: "Home", exact: true }))
      .not.toHaveAttribute("aria-current");

    await square("Harbour").click();
    expect(followed.at(-1)).toBe(`/p/${made.harbour.id}`);
  });

  test("a dot says an agent is at work, and the board's own count is the open project's", async () => {
    const made = twoProjects({ waiting: 2 });
    await draw(made);

    await expect.element(square("Harbour").getByTestId("sidebar-dot")).toBeInTheDocument();
    await expect.element(square("Harbour").getByTestId("sidebar-count")).toHaveTextContent("2");
    /* The read says five wait in Lantern; the board it is open on says none,
       and the top bar beside it says none, so the sidebar says none. */
    await gone(square("Lantern").getByTestId("sidebar-count"));
    await gone(square("Lantern").getByTestId("sidebar-dot"));
  });

  test("a hand-over is no count on the square; a question is, as the board's top bar says", async () => {
    const made = twoProjects({ handedOver: 2 });
    const asked = withTask(made.data, "Asked", { Status: "Todo" });
    const handed = withTask(made.data, "Handed", { Status: "Todo" });
    const agent = { id: other(8), name: "Scout", color: "#5a8ac9", emoji: null };
    withRun(made.data, handed, agent, { status: "handed_over", step: "Yuriy: review" });
    const board = await draw(made);

    /* Harbour holds two hand-overs and no question: nothing on its square. */
    await gone(square("Harbour").getByTestId("sidebar-count"));
    await expect.element(square("Harbour")).toHaveAccessibleName("Harbour: 2 handed over");
    /* The open board holds one hand-over and no question: nothing either. */
    await gone(square("Lantern").getByTestId("sidebar-count"));
    await expect.element(square("Lantern")).toHaveAccessibleName("Lantern: 1 handed over");
    await gone(page.getByTestId("waiting-count"));

    withRun(made.data, asked, agent, { status: "waiting", step: "Which one?" });
    board.ring(asked.id);
    await expect.element(square("Lantern").getByTestId("sidebar-count")).toHaveTextContent("1");
    await expect.element(square("Lantern")).toHaveAccessibleName("Lantern: 1 waiting for you");
    await expect.element(page.getByTestId("waiting-count")).toHaveTextContent("1 for you");
  });

  test("names the project and what is going on there in a tip, on hover and on focus", async () => {
    const made = twoProjects();
    await draw(made);
    const harbour = square("Harbour");
    await expect.element(harbour).toHaveAccessibleName("Harbour: Builder on HAR-3 · 2m");
    const tip = harbour.getByTestId("sidebar-tip");
    /* The pointer an earlier test left behind may rest on the square. */
    await page.getByTestId("top-bar").hover();
    await expect.element(tip).not.toBeVisible();
    await harbour.hover();
    await expect.element(tip).toBeVisible();
    await expect.element(tip).toHaveTextContent("HarbourBuilder on HAR-3 · 2m");
    await page.getByTestId("top-bar").hover();
    await expect.element(tip).not.toBeVisible();

    (square("Lantern").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(harbour).toHaveFocus();
    await expect.element(tip).toBeVisible();
  });

  test("is one Tab stop, and the arrows walk it", async () => {
    const made = twoProjects();
    await draw(made);
    const stops = sidebar().element().querySelectorAll('a[tabindex="0"], button[tabindex="0"]');
    /* The open project holds the stop. */
    expect([...stops].map((s) => s.getAttribute("aria-label"))).toEqual([
      expect.stringMatching(/^Lantern:/),
    ]);

    (square("Lantern").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("link", { name: "New project" })).toHaveFocus();
    /* The fold leads the rail, at the spot the open sidebar has it. */
    await userEvent.keyboard("{Home}");
    await expect.element(byTestId("sidebar-fold")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(sidebar().getByRole("link", { name: "Home", exact: true })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(sidebar().getByRole("link", { name: "Inbox", exact: true })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(square("Harbour")).toHaveFocus();
    /* The stop follows the focus, so Tab leaves the rail from here. */
    expect(square("Harbour").element().getAttribute("tabindex")).toBe("0");
    expect(square("Lantern").element().getAttribute("tabindex")).toBe("-1");
    await userEvent.keyboard("{Enter}");
    expect(followed.at(-1)).toBe(`/p/${made.harbour.id}`);
  });
});

describe("Folding", () => {
  test("starts folded; the button and the [ key fold and unfold it, and the device keeps it", async () => {
    const made = twoProjects();
    await draw(made);
    await expect.element(sidebar()).toHaveAttribute("data-folded", "true");

    await byTestId("sidebar-fold").click();
    await expect.element(sidebar()).toHaveAttribute("data-folded", "false");
    expect(sidebar().element().getBoundingClientRect().width).toBe(248);
    expect(document.cookie).toContain(`${FOLD_COOKIE}=open`);

    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("[[");
    await expect.element(sidebar()).toHaveAttribute("data-folded", "true");
    expect(document.cookie).toContain(`${FOLD_COOKIE}=folded`);
    await userEvent.keyboard("[[");
    await expect.element(sidebar()).toHaveAttribute("data-folded", "false");
  });

  test("[ does nothing in a text field or while a card is lifted", async () => {
    const made = twoProjects();
    withTask(made.data, "Aardvark", { Status: "Todo" });
    await draw(made);

    // Search opens as a palette, and its input is a text field like any other.
    await page.getByTestId("search-button").click();
    const box = page.getByTestId("search-box");
    await expect.element(box).toHaveFocus();
    await userEvent.keyboard("[[");
    await expect.element(sidebar()).toHaveAttribute("data-folded", "true");

    await userEvent.keyboard("{Escape}");
    await expect.element(box).not.toBeInTheDocument();
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.classList.add("ushabti-dragging");
    await userEvent.keyboard("[[");
    await expect.element(sidebar()).toHaveAttribute("data-folded", "true");
    document.body.classList.remove("ushabti-dragging");
  });

  test("draws open on the first paint when the device said open", async () => {
    const made = twoProjects();
    await draw(made, false);
    await expect.element(sidebar()).toHaveAttribute("data-folded", "false");
    expect(sidebar().element().getBoundingClientRect().width).toBe(248);
  });
});

describe("The open sidebar", () => {
  test("says who works where, what waits, or Quiet, and lists my lists", async () => {
    const made = twoProjects();
    made.server.lists = [{ id: other(9), name: "Mine to do" }];
    made.server.projects.push(now({ id: other(2), key: "QUI", name: "Quiet one" }));
    made.server.projects.push(
      now({
        id: other(3),
        key: "BUS",
        name: "Busy",
        waiting: 1,
        agents: [
          { id: other(7), name: "Builder", taskKey: "BUS-1", reportedAt: ago(1), working: true },
        ],
      }),
    );
    made.server.projects.push(
      now({
        id: other(4),
        key: "TWO",
        name: "Two at work",
        agents: [
          { id: other(7), name: "Builder", taskKey: "TWO-1", reportedAt: ago(9), working: true },
          { id: other(8), name: "Scout", taskKey: "TWO-2", reportedAt: ago(3), working: true },
        ],
      }),
    );
    made.server.projects.push(
      now({
        id: other(5),
        key: "SIL",
        name: "Silent one",
        agents: [
          { id: other(8), name: "Scout", taskKey: "SIL-1", reportedAt: ago(90), working: false },
        ],
      }),
    );
    made.server.projects.push(
      now({
        id: other(6),
        key: "HAN",
        name: "Handed",
        handedOver: 2,
        agents: [
          { id: other(7), name: "Builder", taskKey: "HAN-1", reportedAt: ago(1), working: true },
        ],
      }),
    );
    await draw(made, false);

    const line = (name: string) =>
      byTestId("sidebar-row").filter({ hasText: name }).getByTestId("sidebar-line");
    await expect.element(line("Harbour")).toHaveTextContent("Builder on HAR-3 · 2m");
    await expect.element(line("Quiet one")).toHaveTextContent("No changes yet");
    /* Waiting outranks working, and the dot still says it works. */
    await expect.element(line("Busy")).toHaveTextContent("1 waiting for you");
    await expect
      .element(byTestId("sidebar-row").filter({ hasText: "Busy" }).getByTestId("sidebar-dot"))
      .toBeInTheDocument();
    /* A hand-over outranks working, in the plain colour and with no count. */
    await expect.element(line("Handed")).toHaveTextContent("2 handed over");
    await expect.element(line("Handed")).toHaveAttribute("data-kind", "handed");
    const colour = (name: string) => getComputedStyle(line(name).element()).color;
    const probe = document.createElement("span");
    probe.style.color = "var(--text)";
    sidebar().element().append(probe);
    expect(colour("Handed")).toBe(getComputedStyle(probe).color);
    expect(colour("Handed")).not.toBe(colour("Busy"));
    probe.remove();
    await gone(byTestId("sidebar-row").filter({ hasText: "Handed" }).getByTestId("sidebar-count"));
    await expect.element(line("Two at work")).toHaveTextContent("Scout on TWO-2 · 3m +1");
    await expect.element(line("Silent one")).toHaveTextContent("Scout silent");
    await gone(
      byTestId("sidebar-row").filter({ hasText: "Silent one" }).getByTestId("sidebar-dot"),
    );

    /* The count and the dot stand at the row's end, off the square's letters. */
    const busy = byTestId("sidebar-row").filter({ hasText: "Busy" });
    expect(busy.getByTestId("sidebar-square").element().textContent).toBe("BUS");
    await expect.element(busy.getByTestId("sidebar-count")).toHaveTextContent("1");
    const end = rectOf(busy.getByTestId("sidebar-count").element());
    expect(end.right).toBeGreaterThan(rectOf(busy.getByTestId("sidebar-line").element()).right);

    await expect.element(byTestId("sidebar-list")).toHaveTextContent("≡Mine to do");
    await byTestId("sidebar-list").click();
    expect(followed.at(-1)).toBe(`/lists/${other(9)}`);
  });

  test("names the brand once and marks Home when you are on it", async () => {
    const made = twoProjects();
    await draw(made, false);
    const head = sidebar().getByRole("link", { name: "Ushabti", exact: true });
    await expect.element(head).toHaveAttribute("href", "/projects");
    const home = byTestId("sidebar-home");
    await expect.element(home).toHaveAccessibleName("Home");
    /* A board is open: the Home row is a way there, not where you are. */
    await expect.element(home).not.toHaveAttribute("aria-current");
    await expect
      .element(byTestId("sidebar-row").filter({ hasText: "Lantern" }))
      .toHaveAttribute("aria-current", "page");
  });

  test("every New project goes to its own page, and on it the + says you are there", async () => {
    const made = twoProjects();
    at.pathname = "/projects/new";
    await draw(made, false);
    const row = sidebar().getByRole("link", { name: "New project" });
    await expect.element(row).toHaveAttribute("href", "/projects/new");
    await expect.element(row).toHaveAttribute("aria-current", "page");
    expect(sidebar().element().querySelectorAll('[aria-current="page"]')).toHaveLength(1);

    await byTestId("sidebar-fold").click();
    const plus = sidebar().getByRole("link", { name: "New project" });
    await expect.element(plus).toHaveAttribute("href", "/projects/new");
    await expect.element(plus).toHaveAttribute("aria-current", "page");
    expect(getComputedStyle(plus.element()).borderStyle).toBe("solid");
  });

  test("on a saved list, its row says you are there and the others do not", async () => {
    const made = twoProjects();
    made.server.lists = [
      { id: other(9), name: "Mine to do" },
      { id: other(8), name: "Waiting on me" },
    ];
    at.pathname = `/lists/${other(9)}`;
    await draw(made, false);
    const lists = byTestId("sidebar-list");
    await expect
      .element(lists.filter({ hasText: "Mine to do" }))
      .toHaveAttribute("aria-current", "page");
    await expect
      .element(lists.filter({ hasText: "Waiting on me" }))
      .not.toHaveAttribute("aria-current");
    expect(sidebar().element().querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  test("on Home, the Home row and the rail's house say you are there", async () => {
    const made = twoProjects();
    at.pathname = "/projects";
    await draw(made, false);
    await expect.element(byTestId("sidebar-home")).toHaveAttribute("aria-current", "page");
    /* No project is open, so Home is the only place marked. */
    expect(sidebar().element().querySelectorAll('[aria-current="page"]')).toHaveLength(1);

    await byTestId("sidebar-fold").click();
    const house = sidebar().getByRole("link", { name: "Home", exact: true });
    await expect.element(house).toHaveAttribute("aria-current", "page");
  });

  test("the age ticks", async () => {
    const made = twoProjects();
    made.server.projects[0].agents[0].reportedAt = new Date(Date.now() - 5_000).toISOString();
    await draw(made, false);
    const line = byTestId("sidebar-row").filter({ hasText: "Harbour" }).getByTestId("sidebar-line");
    const first = line.element().textContent;
    await expect.poll(() => line.element().textContent, { timeout: 3000 }).not.toBe(first);
  });
});

describe("The Inbox row", () => {
  test("stands under Home, says the new count from the first paint, and follows a ring", async () => {
    const made = twoProjects();
    made.server.inbox = { count: 3, any: true };
    const board = await draw(made, false);
    const row = byTestId("sidebar-inbox");
    await expect.element(row).toHaveAttribute("href", "/inbox");
    await expect.element(row).toHaveAccessibleName("Inbox, 3 new");
    await expect.element(row.getByTestId("sidebar-inbox-count")).toHaveTextContent("3");
    const links = [...sidebar().element().querySelectorAll("a")].map((a) => a.textContent);
    expect(links.indexOf("Inbox3")).toBe(links.indexOf("Home") + 1);

    made.server.inbox = { count: 0, any: true };
    board.elsewhere(made.harbour.id);
    await gone(row.getByTestId("sidebar-inbox-count"));
    await expect.element(row).toHaveAccessibleName("Inbox");
  });

  test("comes live on the board of the one project when a first line concerns me", async () => {
    const made = twoProjects();
    made.server.projects = [made.lantern];
    const board = await draw(made);
    await new Promise((done) => setTimeout(done, 300));
    await expect.element(sidebar()).not.toBeInTheDocument();
    made.server.inbox = { count: 1, any: true };
    board.ring();
    await expect.element(byTestId("sidebar-inbox-count")).toHaveTextContent("1");
  });

  test("puts the sidebar on a page for one project once the Inbox holds a line", async () => {
    const made = twoProjects();
    made.server.projects = [made.lantern];
    made.server.inbox = { count: 1, any: true };
    await draw(made);
    await expect.element(byTestId("sidebar-inbox")).toBeVisible();
    await expect.element(byTestId("sidebar-inbox-count")).toHaveTextContent("1");
  });
});

describe("Following the projects", () => {
  test("a ring from another project reads them again, and the dot comes and goes", async () => {
    const made = twoProjects({ agents: [] });
    const board = await draw(made);
    await gone(square("Harbour").getByTestId("sidebar-dot"));

    made.server.projects[0] = {
      ...made.server.projects[0],
      agents: [
        { id: other(7), name: "Builder", taskKey: "HAR-4", reportedAt: ago(0), working: true },
      ],
    };
    board.elsewhere(made.harbour.id);
    await expect.element(square("Harbour").getByTestId("sidebar-dot")).toBeInTheDocument();
    await expect.element(square("Harbour")).toHaveAccessibleName(/Builder on HAR-4/);

    made.server.projects[0] = { ...made.server.projects[0], agents: [] };
    board.elsewhere(made.harbour.id);
    await gone(square("Harbour").getByTestId("sidebar-dot"));
  });

  /* A move to another page reads the lists, and most rings read the projects
     alone. The older lists answer is still the newest one asked for. */
  test("a lists answer survives a projects read that starts while it is out", async () => {
    const made = twoProjects();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const board = await renderWithBoard(<BoardShell initialTask={null} />, made.data, made.answer, {
      around: drawn(made.server, true),
      hold: ({ path }) => (path === "/api/lists" ? held : undefined),
    });
    const projectReads = () => board.sent("GET", /^\/api\/home\/projects$/).length;

    made.server.lists = [{ id: other(9), name: "Just made" }];
    at.pathname = "/inbox";
    /* The unfold draws the provider again, which then sees the new page. */
    await byTestId("sidebar-fold").click();
    await expect.poll(() => board.sent("GET", /^\/api\/lists$/).length).toBe(1);

    const before = projectReads();
    window.dispatchEvent(new Event(PROJECTS_MOVED));
    await expect.poll(projectReads).toBe(before + 1);
    release();
    await expect.element(byTestId("sidebar-list").getByText("Just made")).toBeVisible();
  });

  /* A line on the open project can concern this person, so a ring of the
     board reads the projects and the Inbox's count too: once a burst, as an
     agent at work rings every step. */
  test("a burst of the open board's rings is one read, and moves the Inbox count", async () => {
    const made = twoProjects();
    const board = await draw(made);
    const projectReads = () => board.sent("GET", /^\/api\/home\/projects$/).length;
    const boardReads = () => board.sent("GET", /\/board$/).length;
    await new Promise((done) => setTimeout(done, 600));
    const before = { projects: projectReads(), board: boardReads() };
    await gone(byTestId("sidebar-inbox-count"));

    made.server.inbox = { count: 1, any: true };
    for (let i = 0; i < 3; i++) board.ring();
    await expect.poll(boardReads).toBe(before.board + 1);
    await expect.poll(projectReads).toBe(before.projects + 1);
    await expect.element(byTestId("sidebar-inbox-count")).toHaveTextContent("1");
    await new Promise((done) => setTimeout(done, 800));
    expect(projectReads()).toBe(before.projects + 1);

    board.elsewhere(made.harbour.id);
    await expect.poll(projectReads).toBe(before.projects + 2);
  });

  /* The open project's dot comes from the board's own runs, whatever the
     projects read says of it. */
  test("a ring after an agent starts on the open project lights its dot", async () => {
    const made = twoProjects();
    const task = withTask(made.data, "Being built", { Status: "Todo" });
    const board = await draw(made);
    await gone(square("Lantern").getByTestId("sidebar-dot"));
    const projectReads = () => board.sent("GET", /^\/api\/home\/projects$/).length;
    await new Promise((done) => setTimeout(done, 600));
    const before = projectReads();

    withRun(made.data, task, { id: other(8), name: "Scout", color: "#5a8ac9", emoji: null });
    board.ring(task.id);
    await expect.element(square("Lantern").getByTestId("sidebar-dot")).toBeInTheDocument();
    await expect.element(square("Lantern")).toHaveAccessibleName(/Scout on /);
    /* The ring reads the projects too, and that read knows no run of the
       open project; the dot stays. */
    await expect.poll(projectReads).toBe(before + 1);
    await expect.element(square("Lantern").getByTestId("sidebar-dot")).toBeInTheDocument();
    await expect.element(square("Lantern")).toHaveAccessibleName(/Scout on /);
  });

  test("holds the board's own stream and opens none of its own", async () => {
    const made = twoProjects();
    const board = await draw(made);
    expect(board.streams()).toEqual([
      expect.stringContaining(`/api/projects/${made.data.project.id}/stream`),
    ]);
  });

  test("hears the board's new stream once the old one is closed for good", async () => {
    const made = twoProjects({ agents: [] });
    const board = await draw(made);
    board.drop();
    await expect
      .poll(board.streams, { timeout: 4_000 })
      .toEqual([expect.stringContaining(`/api/projects/${made.data.project.id}/stream`)]);
    /* The board lent the new one, so a ring on it still reaches the sidebar. */
    made.server.projects[0] = {
      ...made.server.projects[0],
      agents: [
        { id: other(7), name: "Builder", taskKey: "HAR-4", reportedAt: ago(0), working: true },
      ],
    };
    /* The sidebar takes the new one up on its next render. */
    await new Promise((done) => setTimeout(done, 100));
    board.elsewhere(made.harbour.id);
    await expect.element(square("Harbour").getByTestId("sidebar-dot")).toBeInTheDocument();
    await new Promise((done) => setTimeout(done, 2_000));
    expect(board.streams()).toHaveLength(1);
  });

  test("is not drawn with one project and no list, and comes with a second", async () => {
    const made = twoProjects();
    made.server.projects = [made.lantern];
    const board = await draw(made);
    await gone(sidebar());

    made.server.projects = [made.harbour, made.lantern];
    board.elsewhere(made.harbour.id);
    await expect.element(sidebar()).toBeVisible();
  });

  test("a first list brings it too", async () => {
    const made = twoProjects();
    made.server.projects = [made.lantern];
    made.server.lists = [{ id: other(9), name: "Mine to do" }];
    await draw(made);
    await expect.element(sidebar()).toBeVisible();
  });
});

describe("On a phone", () => {
  test("the sidebar is not in the page; the project mark opens it as a sheet", async () => {
    await page.viewport(390, 780);
    const made = twoProjects();
    await draw(made);

    await expect.element(sidebar()).not.toBeVisible();
    await byTestId("sidebar-sheet-open").click();
    const sheet = page.getByRole("menu", { name: "Projects" });
    await expect.element(sheet).toBeVisible();
    const box = sheet.element().getBoundingClientRect();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await expect.element(page.getByRole("menuitem", { name: "Home" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "New project" })).toBeVisible();
    await expect
      .element(page.getByRole("menuitem", { name: "New project" }))
      .toHaveAttribute("href", "/projects/new");

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: "Inbox" })).toHaveFocus();
    await expect
      .element(page.getByRole("menuitem", { name: "Inbox" }))
      .toHaveAttribute("href", "/inbox");
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: /^Harbour:/ })).toHaveFocus();
    await page.getByRole("menuitem", { name: /^Harbour:/ }).click();
    expect(followed.at(-1)).toBe(`/p/${made.harbour.id}`);
    await gone(sheet);
  });

  /* The name is the board's heading, so it stands beside the button and not in
     it; the button keeps its name, and a press on the heading still opens it. */
  test("the board keeps its heading outside the button that opens the sheet", async () => {
    const made = twoProjects();
    await page.viewport(540, 820);
    await draw(made);

    const heading = page.getByRole("heading", { level: 1, name: "Lantern" });
    const open = page.getByRole("button", { name: "Projects" });
    await expect.element(heading).toBeVisible();
    await expect.element(open).toHaveAttribute("data-testid", "sidebar-sheet-open");
    expect(heading.element().closest("button, a")).toBeNull();
    expect(open.element().contains(heading.element())).toBe(false);
    /* The bar reads as it did: the name right of the mark, on one line. */
    const mark = byTestId("board-mark").element().getBoundingClientRect();
    const name = heading.element().getBoundingClientRect();
    expect(name.x).toBeGreaterThanOrEqual(mark.x + mark.width);
    expect(Math.abs(name.y + name.height / 2 - (mark.y + mark.height / 2))).toBeLessThan(2);
    /* A press on the name still opens the sheet, as it did inside the button. */
    const hit = document.elementFromPoint(name.x + name.width / 2, name.y + name.height / 2);
    expect(hit).toBe(open.element());
    await open.click();
    await expect.element(page.getByRole("menu", { name: "Projects" })).toBeVisible();
    await userEvent.keyboard("{Escape}");

    /* Narrower the name gives up its room, and stays the board's heading. */
    await page.viewport(390, 780);
    await expect.element(heading).toBeInTheDocument();
    expect(heading.element().closest("button, a")).toBeNull();
    expect(heading.element().getBoundingClientRect().width).toBeLessThanOrEqual(1);
  });

  /* A question from the pick bar takes the last of a small tablet's bar,
     the mark included, and nothing is pushed off it. */
  test("the mark makes room for the pick bar's question", async () => {
    await page.viewport(540, 820);
    const made = twoProjects();
    for (const title of ["Aardvark", "Beetle"]) withTask(made.data, title, { Status: "Todo" });
    await draw(made);

    const pill = page.getByRole("button", { name: "Show the column Todo" });
    if (pill.elements().length) await pill.click();
    for (const title of ["Aardvark", "Beetle"]) {
      await card(title).getByTestId("card-pick").click();
    }
    await expect.element(byTestId("sidebar-sheet-open")).toBeVisible();
    await byTestId("pick-archive").click();
    await expect.element(byTestId("sidebar-sheet-open")).not.toBeVisible();
  });
});

/* The bar's project name is words and nothing else now. */
describe("The project name", () => {
  test("is plain text on the board", async () => {
    const made: { data: BoardData } = twoProjects();
    await draw(made as ReturnType<typeof twoProjects>);
    await expect.element(byTestId("board-crumb")).toHaveTextContent("Lantern");
    expect(byTestId("board-crumb").element().closest("button, a")).toBeNull();
    await gone(byTestId("project-switcher"));
  });
});

/* The server and the browser each read their own clock, so an age can change
   its words between the two. That threw React error 418 on a board's load. */
describe("The sidebar's first paint", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test.for([
    ["folded", true],
    ["open", false],
  ] as const)("hydrates %s with no error after a project's line changed", async ([, folded]) => {
    const start = Date.parse("2026-12-27T10:00:00.000Z");
    let clock = start;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    vi.stubGlobal(
      "EventSource",
      class {
        readyState = 1;
        addEventListener() {}
        removeEventListener() {}
        close() {}
      },
    );
    at.pathname = "/inbox";
    const since = (seconds: number) => new Date(start - seconds * 1000).toISOString();
    const projects = [
      now({
        id: other(1),
        key: "HAR",
        name: "Harbour",
        agents: [
          { id: other(7), name: "Builder", taskKey: "HAR-3", reportedAt: since(5), working: true },
        ],
      }),
      now({ id: other(2), key: "RES", name: "At rest", lastAt: since(119) }),
    ];
    const ui = (
      <SidebarProvider projects={projects} lists={[]} folded={folded}>
        <Sidebar />
      </SidebarProvider>
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(ui);
    document.body.append(host);
    const words = () => host.textContent ?? "";
    const server = words();
    expect(server).toContain("Builder on HAR-3 · 5s");

    clock += 1_000;
    const errors: unknown[] = [];
    const logged = vi.spyOn(console, "error").mockImplementation((...said) => errors.push(said));
    const root = hydrateRoot(host, ui, { onRecoverableError: (err) => errors.push(err) });
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(errors).toEqual([]);
      logged.mockRestore();

      // The clock goes on, in the words and in the name a screen reader hears.
      clock += 2_000;
      await expect.poll(words, { timeout: 3_000 }).toContain("Builder on HAR-3 · 8s");
      expect(host.querySelector('[aria-label^="Harbour:"]')!.getAttribute("aria-label")).toBe(
        "Harbour: Builder on HAR-3 · 8s",
      );
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  });
});
