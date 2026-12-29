import { describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { AgentDTO, BoardData } from "@/lib/types";
import { newProject, renderWithBoard, withPerson, type Answer, type Sent } from "@/test/board";
import { SidebarProvider } from "@/components/ui/SidebarProvider";
import { BoardToasts } from "@/components/board/store";
import { seen } from "@/test/shots";
import { PeoplePanel } from "./PeoplePanel";

/*
 * What Settings -> People draws, and what a press sends. Each test here was a
 * test of `e2e/agents.spec.ts`, `e2e/agent-face.spec.ts`,
 * `e2e/agent-rename.spec.ts` or, for the members, `e2e/roles.spec.ts`. Who may
 * make each change, and what the server keeps, are the route tests' half.
 */

const AGENT = /^\/api\/projects\/[0-9a-f-]+\/agents\/[0-9a-f-]+$/;
const TOKEN = /^\/api\/agent-tokens\/[0-9a-f-]+$/;
const TOKENS = /^\/api\/projects\/[0-9a-f-]+\/agents\/[0-9a-f-]+\/tokens$/;

let made = 0;
/** A uuid apart from the board's own, because a route reads every id as one. */
function uuid(): string {
  made += 1;
  return `00000000-0000-4000-9000-${String(made).padStart(12, "0")}`;
}

function agent(name: string, color = "#e0574d"): AgentDTO {
  return {
    id: uuid(),
    name,
    color,
    emoji: null,
    acts: {},
    createdAt: new Date().toISOString(),
    tokens: [],
  };
}

/*
 * The agents route as the page sees it: the list is read again after every
 * write, so the fake keeps the list and changes it as the server would.
 */
function agentsRoute(agents: AgentDTO[]): Answer {
  return ({ method, path, body }) => {
    if (method === "GET" && /\/agents$/.test(path)) return { body: { agents } };
    if (method === "POST" && TOKENS.test(path)) {
      const owner = agents.find((a) => path.includes(a.id))!;
      const id = uuid();
      owner.tokens = [
        ...owner.tokens,
        {
          id,
          name: (body as { name: string }).name,
          prefix: `ush_${id.slice(-6)}`,
          createdAt: new Date().toISOString(),
          lastUsedAt: null,
          listeningAt: null,
        },
      ];
      return { body: { token: { id }, secret: `ush_${id.slice(-6)}secret` } };
    }
    if (method === "DELETE" && TOKEN.test(path)) {
      for (const a of agents) a.tokens = a.tokens.filter((t) => !path.endsWith(t.id));
      return { body: {} };
    }
    if (method === "PATCH" && AGENT.test(path)) {
      const i = agents.findIndex((a) => path.endsWith(a.id));
      const patch = body as Partial<AgentDTO>;
      agents[i] = {
        ...agents[i],
        ...patch,
        acts: { ...agents[i].acts, ...patch.acts },
      };
      return { body: { agent: agents[i] } };
    }
  };
}

async function draw(agents: AgentDTO[], data: BoardData = newProject(), gatewayHeaders?: string[]) {
  const drawn = await renderWithBoard(
    <PeoplePanel mail={false} gatewayHeaders={gatewayHeaders} />,
    data,
    agentsRoute(agents),
  );
  return { ...drawn, patches: () => drawn.sent("PATCH", AGENT) };
}

const box = (name: string) => page.getByTestId("agent-box").filter({ hasText: name });

/** An agent starts folded; its whole line is the button that opens it. */
async function unfold(name: string) {
  const head = box(name).getByRole("button", { expanded: false });
  await head.click();
  await expect.element(box(name).getByRole("button", { expanded: true })).toBeVisible();
}

/** Waits until `count` writes of a kind have gone out. */
async function wrote(writes: () => Sent[], count: number) {
  await expect.poll(() => writes().length).toBe(count);
}

/** The local day, as the panel names a new token. */
function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

describe("Agents in Settings -> People", () => {
  test("the link in the sentence under the agents is underlined", async () => {
    await draw([agent("Quiet")]);
    const link = page.getByRole("link", { name: "Account page" });
    await expect.element(link).toBeVisible();
    expect(getComputedStyle(link.element()).textDecorationLine).toBe("underline");
    link.element().scrollIntoView({ block: "center" });
  });

  test("each agent is one folded line that says what it may do and whether it hears", async () => {
    const quiet = { ...agent("Quiet"), acts: { ship: false } };
    const heard = agent("Heard");
    heard.tokens = [
      {
        id: uuid(),
        name: "Laptop",
        prefix: "ush_abcdef",
        createdAt: new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
        listeningAt: new Date().toISOString(),
      },
    ];
    await draw([quiet, heard]);

    const quietHead = box("Quiet").getByRole("button", { expanded: false });
    await expect
      .element(quietHead)
      .toMatchTextContent("May everything but delete and ship · no token");
    await expect.element(quietHead).toMatchTextContent("Not listening");
    await expect
      .element(box("Heard").getByRole("button", { expanded: false }))
      .toMatchTextContent(/May everything but delete · 1 token.*Listening/);
    // Folded, nothing of the agent's insides is drawn.
    await expect.element(page.getByTestId("agent-may")).not.toBeInTheDocument();
    await expect.element(page.getByTestId("token-row")).not.toBeInTheDocument();

    /* Open, it reads Tokens, then May with what a switch is under it, then
       Name, Colour and Emoji, and the foot that removes it. */
    await unfold("Quiet");
    const open = box("Quiet");
    const text = open.element().textContent ?? "";
    const order = [
      "Tokens",
      "May",
      "A switch only takes away",
      "Name",
      "Colour",
      "Emoji",
      "Remove Quiet",
    ].map((word) => text.indexOf(word, text.indexOf("Not listening")));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    await open.getByRole("button", { name: "Remove Quiet" }).click();
    await expect.element(page.getByText(/^Remove Quiet\? Its tokens stop working/)).toBeVisible();
  });

  /* An add button is never off for an empty box: the press says what is
     missing under the box, puts the cursor there, and sends nothing. */
  test("an empty name or email is said under its box, and nothing is sent", async () => {
    const { sent } = await draw([agent("Twin")]);
    const addAgent = page.getByRole("button", { name: "Add agent" });
    await expect.element(addAgent).toBeEnabled();
    await addAgent.click();
    await expect.element(page.getByText("Name the agent after the job it does.")).toBeVisible();
    await expect.element(page.getByLabelText("Name of the new agent")).toHaveFocus();

    await page.getByRole("button", { name: "Add member" }).click();
    await expect.element(page.getByText("Type the email of the person to add.")).toBeVisible();
    await expect.element(page.getByLabelText("Email of the new member")).toHaveFocus();

    await unfold("Twin");
    await box("Twin").getByRole("button", { name: "Connect" }).click();
    await box("Twin").getByLabelText("Name of the new token for Twin").fill("  ");
    await box("Twin").getByRole("button", { name: "Make token" }).click();
    await expect.element(page.getByText(/^Name the token/)).toBeVisible();
    expect(sent("POST")).toEqual([]);
  });

  test("Connect makes a headers file first only when a gateway names its headers", async () => {
    await draw([agent("Gated")], newProject(), ["X-Gate-Id", "X-Gate-Secret"]);
    await unfold("Gated");
    await box("Gated").getByRole("button", { name: "Connect" }).click();
    await box("Gated").getByRole("button", { name: "Make token" }).click();
    const secret = page.getByTestId("agent-secret");
    await expect.poll(() => secret.element().textContent).toMatch(/ush_/);
    // The token is still the first thing to copy.
    expect(secret.element().querySelector("code")?.textContent).toMatch(/^ush_/);
    const text = secret.element().textContent ?? "";
    expect(text).toContain("Make the headers file the gateway asks for");
    expect(text).toContain("printf '%s\\n' 'X-Gate-Id: ' 'X-Gate-Secret: '");
    expect(text).toContain("export USHABTI_HEADERS_FILE=~/.config/ushabti/localhost.headers");
    expect(text).toContain(`curl -fsSL --max-redirs 0 -H @"$USHABTI_HEADERS_FILE"`);
    expect(text).toContain("node ~/.claude/skills/ushabti/board.mjs me");
    expect(text).not.toContain("/api/agent/me");
  });

  test("Connect with no gateway has no headers step", async () => {
    await draw([agent("Open")]);
    await unfold("Open");
    await box("Open").getByRole("button", { name: "Connect" }).click();
    await box("Open").getByRole("button", { name: "Make token" }).click();
    const secret = page.getByTestId("agent-secret");
    await expect.poll(() => secret.element().textContent).toMatch(/ush_/);
    expect(secret.element().querySelector("code")?.textContent).toMatch(/^ush_/);
    const text = secret.element().textContent ?? "";
    expect(text).not.toContain("headers");
    expect(text).not.toContain("-H @");
    expect(text).toContain("curl -fsSL --max-redirs 0 http");
    expect(text).toContain(
      `curl -s $USHABTI_URL/api/agent/me -H "Authorization: Bearer $USHABTI_TOKEN"`,
    );
  });

  /* The last step offers a command that only works on the board and one that
     changes files too, each under the line that says what it allows. */
  for (const [width, gated] of [
    [1280, false],
    [390, false],
    [1280, true],
  ] as const) {
    test(`the last step of Connect at ${width}px${gated ? " behind a gateway" : ""} shows both watch commands`, async () => {
      await page.viewport(width, 844);
      try {
        await draw([agent("Builder")], newProject(), gated ? ["X-Gate-Id"] : undefined);
        await unfold("Builder");
        await box("Builder").getByRole("button", { name: "Connect" }).click();
        await box("Builder").getByRole("button", { name: "Make token" }).click();
        const secret = page.getByTestId("agent-secret");
        await expect.poll(() => secret.element().textContent).toMatch(/ush_/);
        expect(secret.element().querySelector("code")?.textContent).toMatch(/^ush_/);

        const text = secret.element().textContent ?? "";
        const step =
          "Start it in the folder it should work in, and leave it running. A task assigned to " +
          "Builder then starts it by itself. Take one of these two:";
        expect(text).toContain(`${gated ? 5 : 4}${step}`);
        const lines = [
          step,
          "To work on the board: read, refine, comment, report. It gets no tool to edit a file, so a task like “Fix the footer” ends with a report and no change.",
          "cd ~/your-repo && \\\nnode ~/.claude/skills/ushabti/board.mjs watch --on assigned,mention \\\n  --run 'claude -p {prompt} --allowedTools \"Bash(node:*)\"'",
          "To change code too. It can also edit files and run git, push included. Add what runs your tests, such as Bash(npm test:*).",
          '--allowedTools "Bash(node:*) Edit Write Bash(git:*)"',
          "Builder acts on what any member writes, and both commands let it run any code on the machine you start it on, as you. Read what the agent will obey before you start one.",
        ].map((line) => text.indexOf(line));
        expect(lines.every((at) => at >= 0)).toBe(true);
        expect([...lines].sort((a, b) => a - b)).toEqual(lines);

        // The two lines above the commands read as the line under them.
        const obeys = page.getByTestId("agent-obeys").element();
        const above = [...secret.element().querySelectorAll("p")].filter((p) => p !== obeys);
        expect(above).toHaveLength(2);
        for (const p of above) expect(p.className).toBe(obeys.className);

        // Both copy buttons are reached with Tab, in the order they are read.
        const plain = secret.getByRole("button", { name: "Copy the watch command", exact: true });
        const edits = secret.getByRole("button", {
          name: "Copy the watch command that changes files",
        });
        await expect.element(plain).toBeVisible();
        (plain.element() as HTMLElement).focus();
        await userEvent.tab();
        await expect.element(edits).toHaveFocus();
        await userEvent.tab();
        await expect
          .element(secret.getByRole("link", { name: "what the agent will obey" }))
          .toHaveFocus();
        await expect
          .element(secret.getByRole("link", { name: "what the agent will obey" }))
          .toHaveAttribute("href", "https://ushabti.dev/agents/connect/#what-the-agent-will-obey");

        // Nothing in the step makes the page scroll sideways.
        const page_ = document.documentElement;
        expect(page_.scrollWidth - page_.clientWidth).toBeLessThanOrEqual(0);
        await seen(obeys.parentElement!);
      } finally {
        await page.viewport(1440, 900);
      }
    });
  }

  // Was e2e/agents.spec.ts, the whole test.
  test("an agent's tokens can be told apart, and revoking one says what is left", async () => {
    const { sent } = await draw([agent("Twin")]);
    const twin = box("Twin");
    await unfold("Twin");
    const rows = twin.getByTestId("token-row");

    // The name is today's date unless somebody says otherwise.
    await twin.getByRole("button", { name: "Connect" }).click();
    const name = twin.getByLabelText("Name of the new token for Twin");
    await expect.element(name).toHaveValue(today());
    await twin.getByRole("button", { name: "Make token" }).click();
    await expect.poll(() => rows.all().length).toBe(1);
    await expect.element(rows.first()).toMatchTextContent(today());
    await expect.element(rows.first()).toMatchTextContent(/ush_\S+…/);
    await expect.element(rows.first()).toMatchTextContent("made today");
    await expect.element(rows.first()).toMatchTextContent("never used");
    await expect.element(name).not.toBeInTheDocument();
    expect(sent("POST", TOKENS)[0].body).toEqual({ name: today() });

    // Once it has a token, the next one is a new token.
    await twin.getByRole("button", { name: "New token" }).click();
    await name.fill("Laptop");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => rows.all().length).toBe(2);
    expect(sent("POST", TOKENS)[1].body).toEqual({ name: "Laptop" });
    await expect.element(rows.nth(1)).toMatchTextContent("Laptop");
    await expect.element(rows.nth(1)).toMatchTextContent("made today");

    await rows
      .nth(1)
      .getByRole("button", { name: /^Revoke the token/ })
      .click();
    await expect
      .element(page.getByRole("alertdialog"))
      .toMatchTextContent(/Revoke the token “Laptop”\? Twin keeps working on its other token\./);
    await page.getByRole("button", { name: "Yes, revoke" }).click();
    await wrote(() => sent("DELETE", TOKEN), 1);
    await expect.poll(() => rows.all().length).toBe(1);
    await expect.element(rows.first()).toMatchTextContent(today());

    await rows
      .first()
      .getByRole("button", { name: /^Revoke the token/ })
      .click();
    await expect
      .element(page.getByRole("alertdialog"))
      .toMatchTextContent(
        new RegExp(`Revoke the token “${today()}”\\? Twin stops working within one request\\.`),
      );
    await page.getByRole("button", { name: "Yes, revoke" }).click();
    await wrote(() => sent("DELETE", TOKEN), 2);
    await expect.poll(() => rows.all().length).toBe(0);
  });

  // Was e2e/agent-face.spec.ts. The reload at its end is the PATCH body here.
  test("an owner types any one emoji for an agent, and other text saves nothing", async () => {
    const { patches } = await draw([agent("Typist")]);
    const typist = box("Typist");
    await unfold("Typist");
    const emojis = typist.getByRole("radiogroup", { name: "Emoji of Typist" });
    const field = typist.getByRole("textbox", { name: "Or type any emoji" });

    for (const text of ["🦊🦊", "ok", "🏿"]) {
      await field.fill(text);
      await expect.element(typist.getByText("One emoji only.")).toBeVisible();
    }
    expect(patches()).toHaveLength(0);

    await field.fill("🤖");
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ emoji: "🤖" });
    await expect.element(field).toHaveValue("");
    await expect.element(typist.getByText("One emoji only.")).not.toBeInTheDocument();
    await expect
      .element(emojis.getByRole("radio", { name: "Face 🤖" }))
      .toHaveAttribute("aria-checked", "true");
  });

  /* The screen half of e2e/agent-face.spec.ts "an owner changes an agent's
     colour and emoji, a member cannot, and another board follows". The other
     board following needs the stream, and the 403 is the route's. */
  test("an owner changes an agent's colour and emoji", async () => {
    const { patches } = await draw([agent("Painter", "#e0574d")]);
    const painter = box("Painter");
    await unfold("Painter");

    const colours = painter.getByRole("radiogroup", { name: "Colour of Painter" });
    await expect.poll(() => colours.getByRole("radio").all().length).toBe(11);
    const green = colours.getByRole("radio", { name: "Teal" });
    await green.click();
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ color: "#2f9e7a" });
    await expect.element(green).toHaveAttribute("aria-checked", "true");

    const emojis = painter.getByRole("radiogroup", { name: "Emoji of Painter" });
    const fox = emojis.getByRole("radio", { name: "Face 🦊" });
    await expect.element(painter.getByTestId("agent-badge")).not.toBeInTheDocument();
    await fox.click();
    await wrote(patches, 2);
    expect(patches()[1].body).toEqual({ emoji: "🦊" });
    await expect.element(painter.getByTestId("agent-badge").first()).toBeInTheDocument();
    await expect.element(fox).toHaveAttribute("aria-checked", "true");
    // The swatch's fill and ring end at one edge, as the avatar's do.
    expect(getComputedStyle(fox.element()).backgroundClip).toBe("padding-box");

    // No emoji gives the ◆ back, and the badge goes with it.
    await emojis.getByRole("radio", { name: "No emoji" }).click();
    await wrote(patches, 3);
    expect(patches()[2].body).toEqual({ emoji: null });
    await expect.element(painter.getByTestId("agent-badge")).not.toBeInTheDocument();
  });

  // The member's half of the same e2e test: the agent is drawn, its face is not offered.
  test("a member sees an agent and cannot change its face", async () => {
    const data = newProject();
    data.project.role = "member";
    await draw([agent("Painter")], data);

    await unfold("Painter");
    await expect.element(box("Painter").getByTestId("agent-may")).toBeVisible();
    await expect
      .element(page.getByRole("textbox", { name: "Name of the agent Painter" }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Remove Painter" }))
      .not.toBeInTheDocument();
  });

  /* The screen half of e2e/agent-rename.spec.ts "an admin renames an agent,
     its history shows the new name, and a name is one agent's". The history
     and the clashes are the board read and the route. */
  test("an admin renames an agent, and the field saves on blur", async () => {
    const { patches } = await draw([agent("Scout")]);
    await unfold("Scout");
    const field = page.getByRole("textbox", { name: "Name of the agent Scout" });
    await field.fill("  Ranger ");
    expect(patches()).toHaveLength(0);

    (field.element() as HTMLInputElement).blur();
    await wrote(patches, 1);
    // The box sends what a person meant, not the spaces around it.
    expect(patches()[0].body).toEqual({ name: "Ranger" });
    await expect.element(box("Ranger")).toBeVisible();
  });

  // The last part of the same e2e test.
  test("a name typed and left without a blur still saves", async () => {
    const { patches } = await draw([agent("Ranger")]);
    await unfold("Ranger");
    await page.getByRole("textbox", { name: "Name of the agent Ranger" }).fill("Pathfinder");

    // The box still has the focus. A closed tab raises pagehide and no blur.
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ name: "Pathfinder" });
    // Only a keepalive request outlives the page that sent it.
    const leave = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(leave?.[1]?.keepalive).toBe(true);
  });

  test("an admin switches an act on or off on the May line, and it saves on click", async () => {
    const { patches } = await draw([agent("Keeper")]);
    await unfold("Keeper");
    const may = box("Keeper").getByTestId("agent-may");
    await expect.element(may).toMatchTextContent(/^May/);
    // Delete starts off; the rest start on.
    const del = page.getByRole("checkbox", { name: "Keeper may delete tasks" });
    const create = page.getByRole("checkbox", { name: "Keeper may create tasks" });
    await expect.element(del).not.toBeChecked();
    await expect.element(create).toBeChecked();
    await expect
      .element(page.getByRole("checkbox", { name: "Keeper may ship releases" }))
      .toBeChecked();

    await del.click();
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ acts: { delete: true } });
    await expect.element(del).toBeChecked();

    await create.click();
    await wrote(patches, 2);
    expect(patches()[1].body).toEqual({ acts: { create: false } });
    await expect.element(create).not.toBeChecked();
  });

  test("a member sees what an agent may do and cannot change it", async () => {
    const data = newProject();
    data.project.role = "member";
    await draw([{ ...agent("Keeper"), acts: { archive: false } }], data);
    await unfold("Keeper");
    const archive = page.getByRole("checkbox", { name: "Keeper may archive tasks" });
    await expect.element(archive).not.toBeChecked();
    await expect.element(archive).toBeDisabled();
  });
});

/*
 * Listening is a lease of a minute that the stream keeps touching, and it
 * runs out with nothing ringing, so the page looks again on its own. The
 * clock is moved by hand; the look is the sidebar's, a second here.
 */
describe("Whether an agent listens, while People is open", () => {
  const LOOK = 1000;

  function hearing(name: string): AgentDTO {
    const one = agent(name);
    one.tokens = [
      {
        id: uuid(),
        name: "Laptop",
        prefix: "ush_abcdef",
        createdAt: new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
        listeningAt: new Date().toISOString(),
      },
    ];
    return one;
  }

  async function drawLive(agents: AgentDTO[]) {
    return renderWithBoard(
      <PeoplePanel mail={false} />,
      newProject(),
      ({ method, path }) =>
        method === "GET" && /\/agents$/.test(path) ? { body: { agents } } : undefined,
      {
        around: (board) => (
          <SidebarProvider projects={[]} lists={[]} folded look={LOOK}>
            {board}
          </SidebarProvider>
        ),
      },
    );
  }

  const head = (name: string) => box(name).getByRole("button", { expanded: false });

  test("an agent that holds the stream still reads as listening two minutes after People opened", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const worker = hearing("Worker");
      const drawn = await drawLive([worker]);
      await expect.element(head("Worker")).toMatchTextContent("Listening");
      const asked = drawn.sent("GET", /\/agents$/).length;

      /* Two minutes on, the stream has touched the lease all along. */
      vi.setSystemTime(Date.now() + 2 * 60_000);
      worker.tokens[0].listeningAt = new Date().toISOString();
      await expect
        .poll(() => drawn.sent("GET", /\/agents$/).length, { timeout: 3 * LOOK })
        .toBeGreaterThan(asked);
      await expect.element(head("Worker")).toMatchTextContent("Listening");
    } finally {
      vi.useRealTimers();
    }
  });

  test("an agent that stops reads as not listening within a look, and one that starts as listening", async () => {
    const worker = hearing("Worker");
    const idle = agent("Idle");
    await drawLive([worker, idle]);
    await expect.element(head("Worker")).toMatchTextContent("Listening");
    await expect.element(head("Idle")).toMatchTextContent("Not listening");

    worker.tokens[0].listeningAt = null;
    idle.tokens = hearing("Idle").tokens;
    await expect.element(head("Worker"), { timeout: 3 * LOOK }).toMatchTextContent("Not listening");
    await expect.element(head("Idle"), { timeout: 3 * LOOK }).toMatchTextContent("Listening");
  });
});

describe("Members in Settings -> People", () => {
  /* The hand-over is the danger zone's now, in `ProjectPanel.test.tsx`. */
  test("the role select offers no Owner, and the page holds still at phone width", async () => {
    const data = newProject();
    const nia = withPerson(data, "Nia Next", "admin");
    const { sent } = await renderWithBoard(<PeoplePanel mail={false} />, data, ({ path }) =>
      path.endsWith("/agents") ? { body: { agents: [] } } : undefined,
    );

    await page.viewport(375, 740);
    try {
      const role = page.getByLabelText(`Role of ${nia.name}`);
      await expect.element(role).toBeVisible();
      const doc = document.documentElement;
      expect(doc.scrollWidth - doc.clientWidth).toBeLessThanOrEqual(0);
      await expect.element(page.getByLabelText("Role of Ada Tester")).not.toBeInTheDocument();

      await role.click();
      await expect.element(page.getByRole("option", { name: "Admin", exact: true })).toBeVisible();
      expect(page.getByRole("option", { name: "Owner", exact: true }).elements()).toHaveLength(0);
      await page.getByRole("option", { name: "Member", exact: true }).click();
      await expect.poll(() => sent("PATCH").map((s) => s.body)).toEqual([{ role: "member" }]);
    } finally {
      await page.viewport(1440, 900);
    }
  });
});

describe("The members table", () => {
  test("reads as Person and Role, with 32px faces and a you tag on the viewer's row", async () => {
    const data = newProject();
    withPerson(data, "Nia Next");
    data.invites = [
      {
        email: "new@example.com",
        createdAt: new Date().toISOString(),
        live: true,
        role: "admin",
        invitedBy: "u1",
      },
    ];
    await renderWithBoard(<PeoplePanel mail={false} />, data, ({ path }) =>
      path.endsWith("/agents") ? { body: { agents: [] } } : undefined,
    );
    await expect.element(page.getByText("Person", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Role", { exact: true })).toBeVisible();
    const faces = [...document.querySelectorAll("[class*=memberFace] > *")];
    expect(faces.length).toBe(3);
    for (const face of faces) expect(face.getBoundingClientRect().width).toBe(32);
    // Only the viewer's own row says "you".
    const you = page.getByText("You", { exact: true });
    await expect.element(you).toBeVisible();
    expect(you.elements()).toHaveLength(1);
    expect(you.element().closest("[class*=memberWho]")?.textContent).toContain("Ada Tester");
    // A pending invite shows the role it joins with.
    await expect.element(page.getByTestId("invite-row")).toMatchTextContent(/Admin/);
  });

  test("an invite carries the role picked beside the email, Member by default", async () => {
    const data = newProject();
    const { sent } = await renderWithBoard(
      <PeoplePanel mail={false} />,
      data,
      ({ method, path }) => {
        if (path.endsWith("/agents")) return { body: { agents: [] } };
        if (method === "POST") return { status: 201, body: {} };
      },
    );
    const box = page.getByLabelText("Email of the new member");
    await box.fill("bo@example.com");
    await page.getByRole("button", { name: "Add member" }).click();
    await expect
      .poll(() => sent("POST").map((s) => s.body))
      .toEqual([{ email: "bo@example.com", role: "member" }]);

    await box.fill("cy@example.com");
    await page.getByLabelText("Role of the new member").click();
    await page.getByRole("option", { name: "Admin", exact: true }).click();
    await page.getByRole("button", { name: "Add member" }).click();
    await expect
      .poll(() => sent("POST").map((s) => s.body)[1])
      .toEqual({
        email: "cy@example.com",
        role: "admin",
      });
  });
});

/* USH-434. Where a reset link went, or why there is none, is said under the
   member's row. The route's half is `account-route.test.ts` and
   `members-mail.test.ts`; the e2e server mails, so it never meets the 403. */
describe("A reset link on a member row", () => {
  const RESET = /\/members\/[0-9a-f-]+\/reset$/;

  async function press(mail: boolean, answer: { status: number; body: unknown }) {
    const data = newProject();
    const bo = withPerson(data, "Bo Member");
    const drawn = await renderWithBoard(<PeoplePanel mail={mail} />, data, ({ method, path }) => {
      if (path.endsWith("/agents")) return { body: { agents: [] } };
      if (method === "POST" && RESET.test(path)) return answer;
    });
    await page.getByRole("button", { name: "Reset password" }).click();
    await page.getByRole("button", { name: "Yes, make a link" }).click();
    await expect.poll(() => drawn.sent("POST", RESET).length).toBe(1);
    return bo;
  }

  test("with mail off, a refusal is drawn under the row and not as a toast", async () => {
    const said =
      "Bo Member is also in a project you do not run. Their reset link can go only to their own email, and this server sends no mail.";
    await press(false, { status: 403, body: { error: said } });
    const box = page.getByTestId("reset-link");
    await expect.element(box).toHaveTextContent(said);
    expect(box.element().getAttribute("role")).toBe("alert");
    // Under the row it is about: the box follows Bo's row.
    const row = page
      .getByText("Bo Member", { exact: true })
      .element()
      .closest("[class*=memberRow]");
    expect(row?.nextElementSibling).toBe(box.element());
    expect(box.element().querySelector("code, input")).toBeNull();
    await expect.element(page.getByTestId("toast")).not.toBeInTheDocument();
  });

  test("with mail on, the row says where the link went and shows no link", async () => {
    const bo = await press(true, { status: 201, body: { emailed: true } });
    const box = page.getByTestId("reset-link");
    await expect
      .element(box)
      .toHaveTextContent(`Emailed to ${bo.email}. It works once, for 24 hours.`);
    expect(box.element().querySelector("code, input")).toBeNull();
    await expect.element(page.getByRole("button", { name: /Copy/ })).not.toBeInTheDocument();
  });
});

/* USH-748. New link on an invited row: who sees it, what it asks, and that
   the page never shows an old link of an email beside its new one. Who may
   call the route, and what it writes, are `invites-end.test.ts` and
   `personal-tokens-route.test.ts`. */
describe("New link on an invited row", () => {
  const AGAIN = /\/invites\/[^/]+$/;
  const ADD = /\/members$/;

  function invited(data: BoardData, email: string, live: boolean) {
    data.invites = [
      ...data.invites,
      { email, createdAt: new Date().toISOString(), live, role: "member", invitedBy: "u1" },
    ];
  }

  /** Draws People with the routes of an add and a new link answering `link`. */
  async function draw(
    data: BoardData,
    {
      mail = false,
      link = (n: number) => `https://board.example.com/invite/ushi_${n}`,
      again,
      hold,
    }: {
      mail?: boolean;
      link?: (n: number) => string;
      again?: (sent: Sent) => { status: number; body: unknown } | undefined;
      hold?: (sent: Sent) => Promise<void> | undefined;
    } = {},
  ) {
    let links = 0;
    return renderWithBoard(
      <>
        <PeoplePanel mail={mail} />
        <BoardToasts />
      </>,
      data,
      (sent) => {
        const { method, path, body } = sent;
        if (path.endsWith("/agents")) return { body: { agents: [] } };
        if (method === "POST" && ADD.test(path)) {
          const email = (body as { email: string }).email;
          return {
            status: 201,
            body: { invite: { email, live: true }, link: link(++links), emailed: mail },
          };
        }
        if (method === "POST" && AGAIN.test(path)) {
          const refused = again?.(sent);
          if (refused) return refused;
          const email = decodeURIComponent(path.split("/").pop()!);
          // The board read after it draws the invite as the server keeps it.
          data.invites = data.invites.map((i) => (i.email === email ? { ...i, live: true } : i));
          return {
            status: 201,
            body: { invite: { email, live: true }, link: link(++links), emailed: mail },
          };
        }
      },
      { hold },
    );
  }

  const row = (email: string) => page.getByTestId("invite-row").filter({ hasText: email });
  const newLink = (email: string) => page.getByRole("button", { name: `New link for ${email}` });

  test("stands where Reset password does, with the tag beside the email, and a member sees none", async () => {
    const data = newProject();
    invited(data, "live@example.com", true);
    invited(data, "old@example.com", false);
    await draw(data);
    for (const [email, tag] of [
      ["live@example.com", "Invited"],
      ["old@example.com", "Link expired"],
    ]) {
      await expect.element(newLink(email)).toHaveTextContent("New link");
      const line = row(email)
        .getByText(tag, { exact: true })
        .element()
        .closest("[class*=memberNameLine]");
      expect(line?.textContent).toContain(email);
      expect(newLink(email).element().closest("[class*=memberReset]")).not.toBeNull();
    }
  });

  test("on a phone, a long email gives way before its tag, and New link stands on the second line", async () => {
    const data = newProject();
    const email = "bartholomew.maximilian.longname-fitzgerald@a-very-long-domain.example.com";
    invited(data, email, false);
    await page.viewport(390, 844);
    try {
      await draw(data);
      await newLink(email).click();
      await expect.element(page.getByTestId("invite-link")).toBeVisible();
      await expect.element(row(email).getByText("Invited", { exact: true })).toBeVisible();
      const width = document.documentElement.clientWidth;
      const tag = row(email).getByText("Invited", { exact: true }).element();
      const mail = row(email).getByText(email, { exact: true }).element();
      const button = newLink(email).element();
      for (const el of [tag, button]) {
        const box = el.getBoundingClientRect();
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
      }
      // The email is cut with dots, the tag is whole, and New link is below them.
      expect(mail.scrollWidth).toBeGreaterThan(mail.clientWidth);
      expect(tag.scrollWidth).toBeLessThanOrEqual(tag.clientWidth);
      expect(button.getBoundingClientRect().top).toBeGreaterThan(
        tag.getBoundingClientRect().bottom,
      );
      expect(document.documentElement.scrollWidth - width).toBeLessThanOrEqual(0);
      await seen();
    } finally {
      await page.viewport(1440, 900);
    }
  });

  test("is not drawn for a member", async () => {
    const data = newProject();
    data.project.role = "member";
    invited(data, "live@example.com", true);
    await draw(data);
    await expect.element(row("live@example.com")).toBeVisible();
    await expect.element(newLink("live@example.com")).not.toBeInTheDocument();
  });

  test("asks first for an invite that works, Escape cancels, and Yes shows the new link", async () => {
    const data = newProject();
    invited(data, "live@example.com", true);
    const { sent } = await draw(data);
    await newLink("live@example.com").click();
    await expect
      .element(page.getByText(/^Make a new link for/))
      .toHaveTextContent("Make a new link for live@example.com? The old link stops working.");
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("button", { name: "Yes, make a link" }))
      .not.toBeInTheDocument();
    expect(sent("POST", AGAIN)).toHaveLength(0);

    await newLink("live@example.com").click();
    await page.getByRole("button", { name: "Yes, make a link" }).click();
    const box = page.getByTestId("invite-link");
    await expect
      .element(box.getByText(/^Send this link/))
      .toHaveTextContent(
        "Send this link to live@example.com. The old link does not work any more. This one works once, for 7 days.",
      );
    expect(box.element().getAttribute("role")).toBe("status");
    await expect.element(box.getByText("https://board.example.com/invite/ushi_1")).toBeVisible();
    await expect.element(box.getByRole("button", { name: "Copy the invite link" })).toBeVisible();
    expect(row("live@example.com").element().nextElementSibling).toBe(box.element());
    expect(sent("POST", AGAIN).map((s) => s.path)).toEqual([
      `/api/projects/${data.project.id}/invites/live%40example.com`,
    ]);
    // A board on a public address says nothing about this computer.
    await expect.element(page.getByText(/opens only on this computer/)).not.toBeInTheDocument();
  });

  test("with mail on, asks to email it and says where it went", async () => {
    const data = newProject();
    invited(data, "live@example.com", true);
    await draw(data, { mail: true });
    await newLink("live@example.com").click();
    await expect
      .element(page.getByText(/^Email live/))
      .toHaveTextContent("Email live@example.com a new link? The old link stops working.");
    await page.getByRole("button", { name: "Yes, make a link" }).click();
    await expect
      .element(page.getByTestId("invite-link").getByText(/^Emailed to/))
      .toHaveTextContent(
        "Emailed to live@example.com. The old link does not work any more. This one works once, for 7 days.",
      );
  });

  test("makes the link of an expired invite in one press, and a second press sends nothing", async () => {
    const data = newProject();
    invited(data, "old@example.com", false);
    let release = () => {};
    const slow = new Promise<void>((done) => (release = done));
    const { sent } = await draw(data, {
      hold: ({ method, path }) => (method === "POST" && AGAIN.test(path) ? slow : undefined),
    });
    await newLink("old@example.com").click();
    await expect.poll(() => sent("POST", AGAIN).length).toBe(1);
    await newLink("old@example.com").click({ force: true });
    release();
    await expect.element(page.getByTestId("invite-link")).toBeVisible();
    await expect
      .element(row("old@example.com").getByText("Invited", { exact: true }))
      .toBeVisible();
    expect(sent("POST", AGAIN)).toHaveLength(1);
    await expect
      .element(page.getByRole("button", { name: "Yes, make a link" }))
      .not.toBeInTheDocument();
  });

  test("takes away the link shown under the add box for the same email", async () => {
    const data = newProject();
    invited(data, "bo@example.com", false);
    invited(data, "cy@example.com", false);
    await draw(data);
    await page.getByLabelText("Email of the new member").fill("bo@example.com");
    await page.getByRole("button", { name: "Add member" }).click();
    await expect.element(page.getByText("https://board.example.com/invite/ushi_1")).toBeVisible();

    // Another email's new link leaves it.
    await newLink("cy@example.com").click();
    await expect.element(page.getByText("https://board.example.com/invite/ushi_2")).toBeVisible();
    await expect.element(page.getByText("https://board.example.com/invite/ushi_1")).toBeVisible();

    await newLink("bo@example.com").click();
    await expect.element(page.getByText("https://board.example.com/invite/ushi_3")).toBeVisible();
    await expect
      .element(page.getByText("https://board.example.com/invite/ushi_1"))
      .not.toBeInTheDocument();

    // Withdrawing takes the row's own link with it.
    await page.getByRole("button", { name: "Withdraw the invite for cy@example.com" }).click();
    await page.getByRole("button", { name: "Yes, withdraw" }).click();
    await expect
      .element(page.getByText("https://board.example.com/invite/ushi_2"))
      .not.toBeInTheDocument();
  });

  test("an invite used meanwhile says so in a toast and reads the list again", async () => {
    const data = newProject();
    invited(data, "old@example.com", false);
    const { sent } = await draw(data, {
      again: () => {
        data.invites = [];
        return { status: 404, body: { error: "No invite uses that email." } };
      },
    });
    const reads = () => sent("GET").filter((s) => s.path.endsWith("/board")).length;
    const before = reads();
    await newLink("old@example.com").click();
    await expect.element(page.getByTestId("toast")).toHaveTextContent("No invite uses that email.");
    await expect.poll(reads).toBeGreaterThan(before);
    await expect.element(row("old@example.com")).not.toBeInTheDocument();
    await expect.element(page.getByTestId("invite-link")).not.toBeInTheDocument();
  });
});

/* USH-748. The quick start serves on 127.0.0.1, so its links open nowhere
   else, and the page says so under the link. The host rule itself is
   `local-link.test.ts`. */
describe("A link that opens only on this computer", () => {
  const SAID =
    "This link opens only on this computer: first give the board an address your team can reach.";

  async function add(link: string) {
    const data = newProject();
    data.invites = [
      {
        email: "old@example.com",
        createdAt: new Date().toISOString(),
        live: false,
        role: "member",
        invitedBy: "u1",
      },
    ];
    await renderWithBoard(<PeoplePanel mail={false} />, data, ({ method, path, body }) => {
      if (path.endsWith("/agents")) return { body: { agents: [] } };
      if (method === "POST") {
        const email = (body as { email?: string } | undefined)?.email ?? "old@example.com";
        return { status: 201, body: { invite: { email, live: true }, link, emailed: false } };
      }
    });
    await page.getByLabelText("Email of the new member").fill("bo@example.com");
    await page.getByRole("button", { name: "Add member" }).click();
    await expect.element(page.getByText(link).first()).toBeVisible();
  }

  for (const host of ["localhost:3000", "127.0.0.1:3000"]) {
    test(`stands under the link of Add member and of New link on ${host}`, async () => {
      await add(`http://${host}/invite/ushi_abc`);
      await page.getByRole("button", { name: "New link for old@example.com" }).click();
      await expect.element(page.getByTestId("invite-link")).toBeVisible();
      const said = page.getByText(SAID);
      expect(said.elements()).toHaveLength(2);
      for (const note of said.elements()) {
        // Directly under the copy field, in the note's own size and colour.
        expect(note.previousElementSibling?.querySelector("code")?.textContent).toBe(
          `http://${host}/invite/ushi_abc`,
        );
        const above = note.previousElementSibling!.previousElementSibling!;
        expect(getComputedStyle(note).fontSize).toBe(getComputedStyle(above).fontSize);
        expect(getComputedStyle(note).color).toBe(getComputedStyle(above).color);
        const help = note.querySelector("a")!;
        expect(help.textContent).toBe("an address your team can reach");
        expect(help.getAttribute("href")).toBe(
          "https://ushabti.dev/start/self-host/#the-proxy-in-front",
        );
        expect(help.getAttribute("target")).toBe("_blank");
        expect(getComputedStyle(help).textDecorationLine).toBe("underline");
      }
      if (host === "localhost:3000") await seen();
    });
  }

  for (const link of [
    "http://ushabti.local:3000/invite/ushi_abc",
    "http://192.168.1.20:3000/invite/ushi_abc",
    "https://board.example.com/invite/ushi_abc",
  ]) {
    test(`says nothing under a link on ${new URL(link).host}`, async () => {
      await add(link);
      await expect.element(page.getByText(/opens only on this computer/)).not.toBeInTheDocument();
    });
  }
});

describe("The question before a removal", () => {
  test("names the open invites the person sent, and nothing when there are none", async () => {
    const data = newProject();
    const ada = withPerson(data, "Ada Admin", "admin");
    withPerson(data, "Mo Member");
    const sent = (email: string, by: string, live = true) => ({
      email,
      createdAt: new Date().toISOString(),
      live,
      role: "member" as const,
      invitedBy: by,
    });
    data.invites = [
      sent("one@example.com", ada.id),
      sent("two@example.com", ada.id),
      sent("old@example.com", ada.id, false),
      sent("mine@example.com", data.members[0].id),
    ];
    await renderWithBoard(<PeoplePanel mail={false} />, data, ({ path }) =>
      path.endsWith("/agents") ? { body: { agents: [] } } : undefined,
    );
    await page.getByRole("button", { name: "Remove Ada Admin" }).click();
    await expect
      .element(page.getByText(/^Remove Ada Admin\?/))
      .toHaveTextContent(
        "Remove Ada Admin? They lose the board; their tasks and comments stay. The 2 invites they sent stop working.",
      );
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Remove Mo Member" }).click();
    await expect
      .element(page.getByText(/^Remove Mo Member\?/))
      .toHaveTextContent("Remove Mo Member? They lose the board; their tasks and comments stay.");
  });
});

describe("A member row on a phone", () => {
  test("at 390px every member row keeps its role and its remove button on screen", async () => {
    const data = newProject();
    const long = withPerson(data, "Bartholomew Maximilian Longname-Fitzgerald");
    long.email = "bartholomew.maximilian.longname-fitzgerald@a-very-long-domain.example.com";
    withPerson(data, "Ada Admin", "admin");
    withPerson(data, "Mo Member");
    await page.viewport(390, 844);
    try {
      await renderWithBoard(<PeoplePanel mail={false} />, data, ({ path }) =>
        path.endsWith("/agents") ? { body: { agents: [] } } : undefined,
      );
      const width = document.documentElement.clientWidth;
      const inside = (el: Element) => {
        const box = el.getBoundingClientRect();
        expect(box.width).toBeGreaterThan(0);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
      };
      for (const name of [long.name, "Ada Admin", "Mo Member"]) {
        const role = page.getByLabelText(`Role of ${name}`);
        await expect.element(role).toBeVisible();
        inside(role.element());
        inside(page.getByRole("button", { name: `Remove ${name}` }).element());
      }
      // The owner's own row reads its role as a word, in the same column.
      await expect.element(page.getByText("Owner", { exact: true })).toBeVisible();
      inside(page.getByText("Owner", { exact: true }).element());
      expect(document.documentElement.scrollWidth - width).toBeLessThanOrEqual(0);
    } finally {
      await page.viewport(1440, 900);
    }
  });
});

/*
 * The rules every agent reads sit under the agents, where an admin sets one
 * up. Who may write them, and that a claim carries them, are the route
 * tests' half.
 */
describe("Rules for every agent", () => {
  const PROJECT = /^\/api\/projects\/[0-9a-f-]+$/;
  const box = () => page.getByLabelText("Agent rules", { exact: true });

  /* The project route answers a patch; the board read after it carries it. */
  function rulesRoute(data: BoardData): Answer {
    const agents = agentsRoute([]);
    let project = data.project;
    return (sent) => {
      if (sent.method === "PATCH" && PROJECT.test(sent.path)) {
        project = { ...project, ...(sent.body as object) };
        return { body: { project } };
      }
      if (sent.method === "GET" && sent.path.endsWith("/board")) {
        return { body: { ...data, project } };
      }
      return agents(sent);
    };
  }

  async function drawRules(data: BoardData = newProject()) {
    const drawn = await renderWithBoard(<PeoplePanel mail={false} />, data, rulesRoute(data));
    return { ...drawn, patches: () => drawn.sent("PATCH", PROJECT) };
  }

  test("they sit after the agents, and the field saves on blur", async () => {
    const { patches } = await drawRules();
    await expect
      .poll(() =>
        page
          .getByRole("heading", { level: 2 })
          .elements()
          .map((h) => h.textContent),
      )
      .toEqual(["Members", "Agents", "Rules for every agent"]);

    const rules = "Review means the option Done.\nAsk a person before you estimate.";
    await box().fill(rules);
    await expect
      .element(page.getByTestId("agent-rules-count"))
      .toHaveTextContent(`${rules.length} / 2,000 characters`);
    await expect
      .element(
        page.getByText("Every agent reads this when it claims a task, and obeys it.", {
          exact: false,
        }),
      )
      .toBeVisible();
    expect(patches()).toHaveLength(0);

    (box().element() as HTMLTextAreaElement).blur();
    await expect.poll(() => patches().length).toBe(1);
    expect(patches()[0].body).toEqual({ agentRules: rules, baseAgentRules: "" });

    // One change, one write: a focus and a blur that changed nothing send none.
    (box().element() as HTMLTextAreaElement).focus();
    (box().element() as HTMLTextAreaElement).blur();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(patches()).toHaveLength(1);
  });

  const START = [
    "- Take a task from Todo.",
    "- Set Status to In Progress when you start.",
    "- Set Status to Ready when a person should look at it.",
    "- Ask on the task when it can be read in two ways.",
    "- Leave Done to a person.",
  ].join("\n");
  const start = () => page.getByRole("button", { name: "Use a starting text" });
  const advice = () => page.getByText("again when you rename an option.", { exact: false });

  test("a starting text fills empty rules, and saves once on leaving the box", async () => {
    const { patches } = await drawRules();
    await start().click();
    await expect.element(box()).toHaveValue(START);
    await expect.element(box()).toHaveFocus();
    await expect.element(advice()).toBeVisible();
    expect(start().query()).toBeNull();
    expect(patches()).toHaveLength(0);
    await seen(box());

    (box().element() as HTMLTextAreaElement).blur();
    await expect.poll(() => patches().length).toBe(1);
    expect(patches()[0].body).toEqual({ agentRules: START, baseAgentRules: "" });
    await expect.poll(() => advice().query()).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(patches()).toHaveLength(1);
    await expect.element(box()).toHaveValue(START);
  });

  test("the starting text names the property the main board groups by", async () => {
    const data = newProject();
    data.properties.find((p) => p.name === "Status")!.name = "Stage";
    await drawRules(data);
    await start().click();
    await expect.element(box()).toHaveValue(START.replaceAll("Status", "Stage"));
  });

  test("the starting text is not offered over words, or to a member", async () => {
    const data = newProject();
    data.project.agentRules = "Old rules.";
    const { screen } = await drawRules(data);
    await expect.element(box()).toHaveValue("Old rules.");
    expect(start().query()).toBeNull();
    await screen.unmount();

    const theirs = newProject();
    theirs.project.role = "member";
    await drawRules(theirs);
    await expect.element(box()).toBeDisabled();
    expect(start().query()).toBeNull();
  });

  test.each(["Todo", "In Progress", "Ready"])(
    "the starting text is not offered on a board with no %s",
    async (name) => {
      const data = newProject();
      const status = data.properties.find((p) => p.name === "Status")!;
      status.options = status.options.filter((o) => o.name !== name);
      await drawRules(data);
      await expect.element(box()).toBeVisible();
      expect(start().query()).toBeNull();
    },
  );

  test("a long text says that every run carries it", async () => {
    await drawRules();
    await box().fill("x".repeat(2100));
    await expect
      .element(
        page.getByText("Every run carries the whole text, so a shorter one costs less.", {
          exact: false,
        }),
      )
      .toBeVisible();
  });

  test("the rules are saved although the tab was closed on the box", async () => {
    const { patches } = await drawRules();
    await box().fill("Done means merged.");

    // The box still has the focus. A closed tab raises pagehide and no blur.
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await expect.poll(() => patches().length).toBe(1);
    expect(patches()[0].body).toEqual({ agentRules: "Done means merged.", baseAgentRules: "" });
    // Only a keepalive request outlives the page that sent it.
    const leave = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(leave?.[1]?.keepalive).toBe(true);
  });

  /* The server as two tabs share it: a save from an old base is refused with
     the rules saved now, as the route answers. */
  function sharedRoute(data: BoardData) {
    const agents = agentsRoute([]);
    const server = { rules: data.project.agentRules ?? "" };
    const answer: Answer = (sent) => {
      if (sent.method === "PATCH" && PROJECT.test(sent.path)) {
        const body = sent.body as { agentRules: string; baseAgentRules?: string };
        if (body.baseAgentRules !== undefined && body.baseAgentRules !== server.rules)
          return { status: 409, body: { error: "Changed.", current: server.rules } };
        server.rules = body.agentRules;
        return { body: { ok: true } };
      }
      if (sent.method === "GET" && sent.path.endsWith("/board"))
        return { body: { ...data, project: { ...data.project, agentRules: server.rules } } };
      return agents(sent);
    };
    return { server, answer };
  }

  test("rules changed in another tab show at once in an untouched box, and write nothing", async () => {
    const data = newProject();
    data.project.agentRules = "Old rules.";
    const { server, answer } = sharedRoute(data);
    const { ring, sent } = await renderWithBoard(<PeoplePanel mail={false} />, data, answer);
    const patches = () => sent("PATCH", PROJECT);
    await expect.element(box()).toHaveValue("Old rules.");

    server.rules = "A rule another admin added.";
    ring();
    await expect.element(box()).toHaveValue("A rule another admin added.");

    // Walking through the box, and closing the tab on it, put nothing back.
    (box().element() as HTMLTextAreaElement).focus();
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    (box().element() as HTMLTextAreaElement).blur();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(patches()).toHaveLength(0);
    expect(server.rules).toBe("A rule another admin added.");
  });

  test("rules saved from an old base are refused, and both texts are on screen", async () => {
    const data = newProject();
    data.project.agentRules = "Old rules.";
    const { server, answer } = sharedRoute(data);
    const { sent } = await renderWithBoard(<PeoplePanel mail={false} />, data, answer);
    const patches = () => sent("PATCH", PROJECT);

    await box().fill("Old rules. Mine.");
    // Another admin saves first, and this tab has not heard yet.
    server.rules = "Theirs.";
    (box().element() as HTMLTextAreaElement).blur();

    await expect.element(page.getByTestId("changed-theirs")).toHaveTextContent("Theirs.");
    await expect.element(page.getByTestId("changed-mine")).toHaveTextContent("Old rules. Mine.");
    expect(patches()[0].body).toEqual({
      agentRules: "Old rules. Mine.",
      baseAgentRules: "Old rules.",
    });
    expect(server.rules).toBe("Theirs.");

    // Keep mine sends again, on the rules saved now.
    await page.getByRole("button", { name: "Keep mine" }).click();
    await expect.poll(() => server.rules).toBe("Old rules. Mine.");
    expect(patches()[1].body).toEqual({
      agentRules: "Old rules. Mine.",
      baseAgentRules: "Theirs.",
    });
    await expect.element(box()).toHaveValue("Old rules. Mine.");
  });

  test("Take theirs leaves the saved rules in the box", async () => {
    const data = newProject();
    data.project.agentRules = "Old rules.";
    const { server, answer } = sharedRoute(data);
    await renderWithBoard(<PeoplePanel mail={false} />, data, answer);
    await box().fill("Mine.");
    server.rules = "Theirs.";
    (box().element() as HTMLTextAreaElement).blur();
    await page.getByRole("button", { name: "Take theirs" }).click();
    await expect.element(box()).toHaveValue("Theirs.");
    expect(server.rules).toBe("Theirs.");
  });

  test("a member reads them and cannot change them", async () => {
    const data = newProject();
    data.project.role = "member";
    data.project.agentRules = "Done means merged.";
    await drawRules(data);
    await expect.element(box()).toHaveValue("Done means merged.");
    await expect.element(box()).toBeDisabled();
    await expect
      .element(page.getByText("Only the owner or an admin can change the agent rules."))
      .toBeVisible();
  });
});
