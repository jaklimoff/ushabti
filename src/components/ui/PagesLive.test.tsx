import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { useRouter } from "next/navigation";
import { ME } from "@/test/board";
import { BURST_MS } from "@/lib/home-live";
import { EVERYTHING } from "@/lib/inbox-choice";
import type { InboxPage } from "@/lib/inbox";
import type { ListGroup } from "@/lib/lists";
import type { ProjectNow } from "@/lib/queries";
import { SidebarProvider } from "@/components/ui/SidebarProvider";
import { ProjectList, type ProjectRow } from "@/components/projects/ProjectList";
import { ListPage } from "@/components/lists/ListPage";
import { Inbox } from "@/components/inbox/Inbox";

/*
 * The pages off the board follow the tab's one stream as Home does: a burst
 * of rings is one read, a hidden tab reads nothing until it is shown, and a
 * page whose read draws the layout again leaves the sidebar's read to it.
 */

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Source = { url: string; readyState: number; listeners: Map<string, (() => void)[]> };
let sources: Source[] = [];
let refresh: ReturnType<typeof vi.spyOn>;
let reads: string[] = [];
let inboxAnswer: InboxPage;

function ring(kind = "change") {
  for (const source of sources.filter((s) => s.readyState !== 2)) {
    for (const fn of source.listeners.get(kind) ?? []) fn();
  }
}

const readsOf = (path: string) => reads.filter((r) => r === path).length;

const project: ProjectRow = {
  id: "00000000-0000-4000-8000-00000000000a",
  name: "Harbour",
  key: "HAR",
  color: "#7aa8f0",
  role: "member",
  waiting: 0,
  handedOver: 0,
};

function group(count: number): ListGroup {
  return { projectId: project.id, key: "HAR", name: "Harbour", count, rules: [], rows: [] };
}

const firstPage: InboxPage = {
  waiting: [],
  rows: [],
  seenAt: null,
  earlier: false,
  choice: EVERYTHING,
  projects: [],
};

beforeEach(() => {
  sources = [];
  reads = [];
  inboxAnswer = firstPage;
  vi.stubGlobal(
    "EventSource",
    class {
      listeners = new Map<string, (() => void)[]>();
      readyState = 1;
      constructor(readonly url: string) {
        sources.push(this);
      }
      addEventListener(kind: string, fn: () => void) {
        this.listeners.set(kind, [...(this.listeners.get(kind) ?? []), fn]);
      }
      removeEventListener(kind: string, fn: () => void) {
        this.listeners.set(
          kind,
          (this.listeners.get(kind) ?? []).filter((f) => f !== fn),
        );
      }
      close() {
        this.readyState = 2;
      }
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), location.origin).pathname;
      reads.push(path);
      const body =
        path === "/api/inbox" ? inboxAnswer : path === "/api/home/projects" ? { projects: [] } : {};
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  refresh = vi.spyOn(useRouter(), "refresh");
});

afterEach(() => {
  refresh.mockRestore();
  vi.unstubAllGlobals();
});

describe("Home under the sidebar", () => {
  test("one ring reads the projects once: Home's refresh, and no read of the sidebar's own", async () => {
    await render(
      <SidebarProvider projects={[]} lists={[]} folded>
        <ProjectList user={ME} projects={[project]} />
      </SidebarProvider>,
    );
    ring();
    await expect.poll(() => refresh.mock.calls.length).toBe(1);
    await pause(BURST_MS * 2);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(readsOf("/api/home/projects")).toBe(0);
  });

  test("off Home the sidebar reads the projects on a ring again", async () => {
    const screen = await render(
      <SidebarProvider projects={[]} lists={[]} folded>
        <ProjectList user={ME} projects={[project]} />
      </SidebarProvider>,
    );
    await screen.rerender(
      <SidebarProvider projects={[]} lists={[]} folded>
        <p>Elsewhere</p>
      </SidebarProvider>,
    );
    ring();
    await expect.poll(() => readsOf("/api/home/projects")).toBe(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("A list's page", () => {
  test("a ring reads the page again, once for a burst, and draws the count it brings", async () => {
    const screen = await render(
      <SidebarProvider projects={[]} lists={[]} folded>
        <ListPage user={ME} list={{ id: "l", name: "Mine" }} groups={[group(2)]} />
      </SidebarProvider>,
    );
    await expect.element(page.getByTestId("list-total")).toHaveTextContent("2");
    for (let i = 0; i < 10; i++) ring();
    await expect.poll(() => refresh.mock.calls.length).toBe(1);
    await pause(BURST_MS * 2);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(readsOf("/api/home/projects")).toBe(0);

    /* The refresh hands the page down again with the new count. */
    await screen.rerender(
      <SidebarProvider projects={[]} lists={[]} folded>
        <ListPage user={ME} list={{ id: "l", name: "Mine" }} groups={[group(3)]} />
      </SidebarProvider>,
    );
    await expect.element(page.getByTestId("list-total")).toHaveTextContent("3");
  });

  /* The list shows no agent, but the sidebar does: when that agent falls
     silent nothing rings, so the sidebar's look must still read. */
  test("the sidebar's look still reads while an agent works on something the list does not show", async () => {
    const busy: ProjectNow = {
      id: project.id,
      key: "HAR",
      name: "Harbour",
      color: "#7aa8f0",
      waiting: 0,
      handedOver: 0,
      agents: [
        {
          id: "00000000-0000-4000-8000-0000000000f7",
          name: "Builder",
          taskKey: "HAR-3",
          reportedAt: new Date().toISOString(),
          working: true,
        },
      ],
      lastAt: null,
    };
    await render(
      <SidebarProvider projects={[busy]} lists={[]} folded look={300}>
        <ListPage user={ME} list={{ id: "l", name: "Mine" }} groups={[]} />
      </SidebarProvider>,
    );
    await expect.poll(() => refresh.mock.calls.length, { timeout: 3_000 }).toBeGreaterThan(0);
    expect(readsOf("/api/home/projects")).toBe(0);
  });
});

describe("The Inbox", () => {
  test("ten quick rings make one read", async () => {
    await render(
      <SidebarProvider projects={[]} lists={[]} folded>
        <Inbox user={ME} first={firstPage} />
      </SidebarProvider>,
    );
    reads = [];
    for (let i = 0; i < 10; i++) ring();
    await expect.poll(() => readsOf("/api/inbox")).toBe(1);
    await pause(BURST_MS * 2);
    expect(readsOf("/api/inbox")).toBe(1);
  });

  /* Under ten seconds hidden, the tab keeps its stream and hears its rings. */
  test("a hidden tab reads nothing, and reads once when it is shown", async () => {
    let state: DocumentVisibilityState = "visible";
    const seen = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
    try {
      await render(<Inbox user={ME} first={firstPage} />);
      state = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      reads = [];
      for (let i = 0; i < 10; i++) ring();
      await pause(BURST_MS * 3);
      expect(readsOf("/api/inbox")).toBe(0);

      state = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await expect.poll(() => readsOf("/api/inbox")).toBe(1);
      await pause(BURST_MS * 2);
      expect(readsOf("/api/inbox")).toBe(1);
    } finally {
      seen.mockRestore();
    }
  });
});
