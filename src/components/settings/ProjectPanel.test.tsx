import { afterEach, describe, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import {
  ME,
  newProject,
  renderWithBoard,
  withPerson,
  withTask,
  type Answer,
  type Sent,
} from "@/test/board";
import { FILES_OFF_NOTE } from "@/lib/attachments";
import { seen } from "@/test/shots";
import { BoardShell } from "@/components/board/BoardApp";
import { ProjectPanel } from "./ProjectPanel";
import { SettingsShell } from "./SettingsShell";

/*
 * What Settings -> Project draws and sends. The agent rules moved to People,
 * and their tests with them. The Files and Export rows below name the specs
 * they came from.
 */

const PROJECT = /^\/api\/projects\/[0-9a-f-]+$/;

/* The project route as the page sees it: a saved patch comes back on the next
   read of the board, as it does after a real save. */
function projectRoute(data: ReturnType<typeof newProject>): Answer {
  let project = data.project;
  return ({ method, path, body }) => {
    if (method === "PATCH" && PROJECT.test(path)) {
      project = { ...project, ...(body as object) };
      return { body: { project } };
    }
    if (method === "GET" && path.endsWith("/board")) return { body: { ...data, project } };
  };
}

async function draw() {
  const data = newProject();
  const drawn = await renderWithBoard(<ProjectPanel files={false} />, data, projectRoute(data));
  return { ...drawn, patches: () => drawn.sent("PATCH", PROJECT) };
}

/** Waits until `count` writes of a kind have gone out. */
async function wrote(writes: () => Sent[], count: number) {
  await expect.poll(() => writes().length).toBe(count);
}

/* The native popup cannot be driven, so the list it is drawn from is the
   check. That the browser offers Europe/Berlin for "Berlin" is its own. */
describe("Time zone", () => {
  const zone = () => page.getByLabelText("The time zone this project's day is worked out in");

  test("the box offers the zone names, UTC among them", async () => {
    await draw();
    const input = zone().element() as HTMLInputElement;
    await expect.poll(() => input.list?.options.length ?? 0).toBeGreaterThan(100);
    const names = [...input.list!.options].map((o) => o.value);
    expect(names).toContain("Europe/Berlin");
    expect(names).toContain("UTC");
    expect(names.filter((n) => n.includes("Berlin"))).toEqual(["Europe/Berlin"]);
  });

  test("a typed zone saves once on blur, and a name off the list is still sent", async () => {
    const { patches } = await draw();
    const input = zone().element() as HTMLInputElement;
    await zone().fill("Asia/Kolkata");
    expect(patches()).toHaveLength(0);

    input.blur();
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ timeZone: "Asia/Kolkata" });

    input.focus();
    input.blur();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(patches()).toHaveLength(1);
  });
});

/* Was "Settings says what to set exactly when the attachment routes answer
   503" in `e2e/attachments.spec.ts`. That every route answers 503 with one
   sentence is `attachments-route.test.ts`; the page is told by its server
   whether there is a place for files, and draws the sentence exactly when there is none. */
describe("Files", () => {
  test("Settings says what to set exactly when the attachment routes answer 503", async () => {
    for (const files of [false, true]) {
      const { screen } = await renderWithBoard(<ProjectPanel files={files} />, newProject());
      await expect.element(page.getByRole("textbox", { name: "Project name" })).toBeVisible();
      expect(page.getByText(FILES_OFF_NOTE).elements()).toHaveLength(files ? 0 : 1);
      const help = page.getByRole("link", { name: "How to set it up" });
      expect(help.elements()).toHaveLength(files ? 0 : 1);
      if (!files) {
        await expect
          .element(help)
          .toHaveAttribute("href", "https://ushabti.dev/start/configuration/#files-on-a-task");
        await seen(page.getByText(FILES_OFF_NOTE).element().closest("section") ?? undefined);
      }
      await screen.unmount();
    }
  });
});

/* The screen half of two tests of `e2e/changelog.spec.ts`. What the
   changelog holds, for a member, an agent and a stranger, is
   `release-route.test.ts`; one shipped walk stays end to end. */
/** A board with releases on, whose release select is Status. */
function releasesOn() {
  const data = newProject();
  const select = data.properties.find((p) => p.type === "select")!;
  return { ...data, project: { ...data.project, releaseBy: select.id } };
}

describe("Changelog", () => {
  afterEach(async () => {
    await page.viewport(1440, 900);
  });

  test("is reached from the menu and from Project settings on a phone", async () => {
    await page.viewport(390, 844);
    // The links are off the bar on a phone, and in the menu under the picture.
    const data = releasesOn();
    const board = await renderWithBoard(<BoardShell initialTask={null} />, data);
    const off = page.getByTitle("The options that shipped, and their tasks");
    expect(off.elements()).toHaveLength(1);
    await expect.element(off).not.toBeVisible();
    await page.getByTestId("user-menu").click();
    const item = page.getByRole("menuitem", { name: "Changelog" });
    await expect.element(item).toBeVisible();
    await expect.element(item).toHaveAttribute("href", `/p/${data.project.id}/changelog`);
    await board.screen.unmount();

    await renderWithBoard(<ProjectPanel files={false} />, data);
    const link = page.getByRole("link", { name: "Open changelog", exact: true });
    await expect.element(link).toBeVisible();
    await expect.element(link).toHaveAttribute("href", `/p/${data.project.id}/changelog`);
  });

  test("is private until somebody makes it public", async () => {
    const data = releasesOn();
    const { sent } = await renderWithBoard(
      <ProjectPanel files={false} />,
      data,
      projectRoute(data),
    );
    const patches = () => sent("PATCH", PROJECT);

    // The button is as wide as its words, not as the card.
    const makePublic = page.getByRole("button", { name: "Make it public" });
    await expect.element(makePublic).toBeVisible();
    expect(makePublic.element().getBoundingClientRect().width).toBeLessThan(200);
    await makePublic.click();
    await expect
      .element(page.getByTestId("public-changelog-link"))
      .toMatchTextContent(/^http:\/\/\S+\/changelog\/tst/);
    expect(patches().at(-1)!.body).toEqual({ publicChangelog: true });

    // And off again is off at once.
    await page.getByRole("button", { name: "Make it private" }).click();
    await expect.element(page.getByTestId("public-changelog-link")).not.toBeInTheDocument();
    expect(patches().at(-1)!.body).toEqual({ publicChangelog: false });
  });

  /* With releases off both pages are not found, so nothing leads to them. */
  test("is offered only while releases are on", async () => {
    const off = newProject();
    const bar = await renderWithBoard(<BoardShell initialTask={null} />, off);
    await expect.element(page.getByTitle("Project settings")).toBeVisible();
    expect(page.getByTitle("The options that shipped, and their tasks").elements()).toHaveLength(0);
    await bar.screen.unmount();

    const on = releasesOn();
    const lit = await renderWithBoard(<BoardShell initialTask={null} />, on);
    await expect
      .element(page.getByTitle("The options that shipped, and their tasks"))
      .toBeVisible();
    await lit.screen.unmount();

    const panel = await renderWithBoard(<ProjectPanel files={false} />, off);
    await expect.element(page.getByLabelText("Project name")).toBeVisible();
    // With nothing to share there is no Sharing heading, and no export: it is on Import and export.
    expect(page.getByRole("heading", { name: "Sharing" }).elements()).toHaveLength(0);
    expect(page.getByRole("link", { name: "Download" }).elements()).toHaveLength(0);
    expect(page.getByRole("link", { name: "Open changelog", exact: true }).elements()).toHaveLength(
      0,
    );
    expect(page.getByRole("button", { name: "Make it public" }).elements()).toHaveLength(0);
    await panel.screen.unmount();

    await renderWithBoard(<ProjectPanel files={false} />, on);
    await expect
      .element(page.getByRole("link", { name: "Open changelog", exact: true }))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Make it public" })).toBeVisible();
    await expect.element(page.getByRole("heading", { name: "Sharing", exact: true })).toBeVisible();
    expect(page.getByRole("link", { name: "Download" }).elements()).toHaveLength(0);
  });
});

/* Each test below was a test of `e2e/settings.spec.ts`, and its name is the
   name it had there. */
describe("Settings", () => {
  test("changing the project key warns about the tasks it renames", async () => {
    const data = newProject();
    withTask(data, "Named after the key", { Status: "Todo" });
    await renderWithBoard(<ProjectPanel files={false} />, data);

    await page.getByLabelText("Project key", { exact: true }).fill("ZZZ");
    await expect.element(page.getByText(/1 task is called .*today/)).toBeVisible();
  });

  test("a blur that would rename the tasks asks first, and Put it back sends nothing", async () => {
    const data = newProject();
    withTask(data, "Named after the key", { Status: "Todo" });
    withTask(data, "Also named after it", { Status: "Todo" });
    const { sent } = await renderWithBoard(
      <ProjectPanel files={false} />,
      data,
      projectRoute(data),
    );
    const box = page.getByLabelText("Project key", { exact: true });

    await box.fill("ZZZ");
    await expect
      .element(page.getByText(/Leaving this box asks before it renames them/))
      .toBeVisible();
    (box.element() as HTMLInputElement).blur();
    await expect
      .element(page.getByRole("alertdialog"))
      .toHaveAccessibleName(
        `Rename 2 tasks from ${data.project.key}- to ZZZ-? Links and agent instructions that use the old key stop working.`,
      );
    // The question came from a blur, so the focus waits on the way back.
    await expect.element(page.getByRole("button", { name: "Put it back" })).toHaveFocus();
    expect(sent("PATCH", PROJECT)).toEqual([]);

    await page.getByRole("button", { name: "Put it back" }).click();
    await expect
      .element(page.getByLabelText("Project key", { exact: true }))
      .toHaveValue(data.project.key);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(sent("PATCH", PROJECT)).toEqual([]);
  });

  test("Yes, rename sends the new key", async () => {
    const data = newProject();
    withTask(data, "Named after the key", { Status: "Todo" });
    const { sent } = await renderWithBoard(
      <ProjectPanel files={false} />,
      data,
      projectRoute(data),
    );
    const box = page.getByLabelText("Project key", { exact: true });
    await box.fill("ZZZ");
    (box.element() as HTMLInputElement).blur();
    await page.getByRole("button", { name: "Yes, rename" }).click();
    await wrote(() => sent("PATCH", PROJECT), 1);
    expect(sent("PATCH", PROJECT)[0].body).toEqual({ key: "ZZZ" });
  });

  test("a project with no tasks takes a new key on the blur", async () => {
    const { patches } = await draw();
    const box = page.getByLabelText("Project key", { exact: true });
    await box.fill("ZZZ");
    (box.element() as HTMLInputElement).blur();
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ key: "ZZZ" });
    expect(page.getByRole("alertdialog").elements()).toHaveLength(0);
  });

  test("the project delete asks for the key", async () => {
    const data = newProject();
    const { sent } = await renderWithBoard(<ProjectPanel files={false} />, data);

    await page.getByRole("button", { name: "Delete project" }).click();
    const go = page.getByRole("button", { name: "Delete for good" });
    await expect.element(go).toBeDisabled();
    expect(page.getByRole("alertdialog").element().textContent?.replace(/\s+/g, " ")).toContain(
      `Type ${data.project.key} to confirm.`,
    );
    // A wrong word keeps the button off, and nothing has gone out.
    await page.getByLabelText("Type the project key to confirm").fill("NOPE");
    await expect.element(go).toBeDisabled();

    await page.getByLabelText("Type the project key to confirm").fill(data.project.key);
    await expect.element(go).toBeEnabled();
    expect(sent("DELETE")).toEqual([]);
    await go.click();
    await wrote(() => sent("DELETE", PROJECT), 1);
    expect(sent("DELETE", PROJECT)[0].path).toBe(`/api/projects/${data.project.id}`);
  });
});

/*
 * A field saves on blur, and a tab closed on a focused field sends no blur.
 * The save goes out on the way off the page instead. A closed tab raises
 * pagehide, which is what these tests raise; that the server keeps the zone
 * is the project route's own.
 */
describe("An edit the tab was closed on", () => {
  test("the time zone is saved although nothing was blurred", async () => {
    const { patches } = await draw();
    const zone = page.getByLabelText("The time zone this project's day is worked out in");
    await zone.fill("Europe/Berlin");

    // The box still has the focus. Closing the tab here is the lost edit.
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ timeZone: "Europe/Berlin" });
    const leave = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(leave?.[1]?.keepalive).toBe(true);
  });

  test("a zone off the list is still sent on the way off the page", async () => {
    const { patches } = await draw();
    await page
      .getByLabelText("The time zone this project's day is worked out in")
      .fill("Asia/Kolkata");
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ timeZone: "Asia/Kolkata" });
  });

  test("a tab closed on a new key renames nothing", async () => {
    const data = newProject();
    withTask(data, "Named after the key", { Status: "Todo" });
    const { sent } = await renderWithBoard(
      <ProjectPanel files={false} />,
      data,
      projectRoute(data),
    );
    await page.getByLabelText("Project key", { exact: true }).fill("ZZZ");
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(sent("PATCH")).toEqual([]);
  });

  /*
   * A box mirrors what is saved, and the mirror goes stale the moment another
   * tab changes it. Leaving on that mirror would put the old words back, which
   * is not a lost edit being saved but a saved edit being lost.
   */
  test("a tab that typed nothing writes nothing back", async () => {
    const data = newProject();
    const server = structuredClone(data);
    const { sent, ring } = await renderWithBoard(
      <SettingsShell initial={data} user={ME} version="0.0.0">
        <ProjectPanel files={false} />
      </SettingsShell>,
      data,
      ({ method, path }) =>
        method === "GET" && /\/(settings|board)$/.test(path) ? { body: server } : undefined,
    );
    await expect.element(page.getByLabelText("Project name")).toBeVisible();

    // The other tab renames the project, and this one hears about it.
    server.project = { ...server.project, name: "Renamed elsewhere" };
    ring();
    /* The bar of this tab, and not the answer to its read: the tab is still
       holding the name it was born with until the read lands. */
    await expect.element(page.getByTestId("project-crumb")).toHaveTextContent("Renamed elsewhere");

    // The box shows the new name at once, since nobody typed in it.
    await expect.element(page.getByLabelText("Project name")).toHaveValue("Renamed elsewhere");

    // Nobody typed in this tab, so closing it writes nothing.
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(sent("PATCH")).toEqual([]);
  });

  test("the key asks nothing of somebody who typed nothing, though another tab changed it", async () => {
    const data = newProject();
    withTask(data, "Named after the key", { Status: "Todo" });
    const server = structuredClone(data);
    const { sent, ring } = await renderWithBoard(
      <ProjectPanel files={false} />,
      data,
      ({ method, path }) =>
        method === "GET" && path.endsWith("/board") ? { body: server } : undefined,
    );
    const box = page.getByLabelText("Project key", { exact: true });
    await expect.element(box).toHaveValue(data.project.key);

    server.project = { ...server.project, key: "NEW" };
    ring();
    await expect.element(box).toHaveValue("NEW");

    // Walking through the box is not typing a key.
    (box.element() as HTMLInputElement).focus();
    (box.element() as HTMLInputElement).blur();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(page.getByRole("alertdialog").elements()).toHaveLength(0);
    expect(page.getByText(/Leaving this box asks/).elements()).toHaveLength(0);
    expect(sent("PATCH")).toEqual([]);
  });

  test("a refused name does not stay in the box as if it were saved", async () => {
    const data = newProject();
    const { sent } = await renderWithBoard(<ProjectPanel files={false} />, data, ({ method }) =>
      method === "PATCH" ? { status: 400, body: { error: "Not that name." } } : undefined,
    );
    const box = page.getByLabelText("Project name");
    await box.fill("Refused");
    (box.element() as HTMLInputElement).blur();
    await wrote(() => sent("PATCH", PROJECT), 1);
    await expect.element(box).toHaveValue(data.project.name);
  });
});

describe("Settings on a laptop", () => {
  test("the project page groups its cards under headings, the danger zone last", async () => {
    // "Files" shows only on a server with a place for files.
    await renderWithBoard(<ProjectPanel files />, newProject());
    await expect
      .poll(() =>
        page
          .getByRole("heading", { level: 2 })
          .elements()
          .map((h) => h.textContent),
      )
      .toEqual(["Name and look", "Files", "Danger zone"]);
  });

  test("with releases on, the page reads Name and look, Sharing, Danger zone", async () => {
    // A server with no place for files says so inside Name and look, not under a heading of its own.
    await renderWithBoard(<ProjectPanel files={false} />, releasesOn());
    await expect
      .poll(() =>
        page
          .getByRole("heading", { level: 2 })
          .elements()
          .map((h) => h.textContent),
      )
      .toEqual(["Name and look", "Sharing", "Danger zone"]);
    // The agent rules are on People now.
    expect(page.getByLabelText("Agent rules", { exact: true }).elements()).toHaveLength(0);
  });

  /* "Public changelog" is drawn only while releases are on (USH-226), so the
     page is drawn with them on; the spec had not caught up. */
  test("no inline label breaks onto a second line", async () => {
    const data = releasesOn();
    await renderWithBoard(<ProjectPanel files />, data);
    await expect.element(page.getByLabelText("Project name")).toBeVisible();
    for (const label of ["Name", "Key", "Time zone", "Public changelog"]) {
      expect(linesOf(label), `"${label}" takes ${linesOf(label)} lines`).toBe(1);
    }
  });
});

/** The lines the words of the one label that reads `label` fill. */
function linesOf(label: string): number {
  const spans = [...document.querySelectorAll("span, label")].filter(
    (el) => el.childNodes.length === 1 && el.textContent === label,
  );
  expect(spans, `one span reads "${label}"`).toHaveLength(1);
  const range = document.createRange();
  range.selectNodeContents(spans[0].firstChild!);
  return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
}

describe("Project colour", () => {
  test("an admin picks a swatch, and it saves at once", async () => {
    const data = newProject();
    data.project.role = "admin";
    const drawn = await renderWithBoard(<ProjectPanel files />, data, projectRoute(data));
    const colours = page.getByRole("radiogroup", { name: "Project colour" });
    await expect
      .element(colours.getByRole("radio", { name: "Cornflower" }))
      .toHaveAttribute("aria-checked", "true");

    await colours.getByRole("radio", { name: "Pink" }).click();
    await wrote(() => drawn.sent("PATCH", PROJECT), 1);
    expect(drawn.sent("PATCH", PROJECT)[0].body).toEqual({ color: "#ec8fb8" });
    await expect
      .element(colours.getByRole("radio", { name: "Pink" }))
      .toHaveAttribute("aria-checked", "true");
    await expect
      .element(colours.getByRole("radio", { name: "Cornflower" }))
      .toHaveAttribute("aria-checked", "false");
  });

  test("a member sees the colour and cannot pick one", async () => {
    const data = newProject();
    data.project.role = "member";
    await renderWithBoard(<ProjectPanel files />, data, projectRoute(data));
    await expect.element(page.getByRole("radio", { name: "Pink" })).toBeDisabled();
  });
});

/* The screen half of the hand-over. What the route writes, the old owner
   made an admin in the same transaction, is `people-route.test.ts`. */
describe("Hand over", () => {
  const pick = () => page.getByLabelText("The admin to hand the project to");

  test("the owner picks an admin, is asked in place, and yes sends the PATCH", async () => {
    const data = newProject();
    withPerson(data, "Mo Member");
    const nia = withPerson(data, "Nia Next", "admin");
    const { sent } = await renderWithBoard(<ProjectPanel files />, data, ({ method, path }) => {
      if (method === "PATCH" && path.endsWith(`/members/${nia.id}`)) {
        nia.role = "owner";
        data.members[0].role = "admin";
        data.project.role = "admin";
        data.project.ownerId = nia.id;
        return { body: {} };
      }
    });
    await expect
      .element(page.getByText("The new owner can delete the project. You stay an admin."))
      .toBeVisible();

    await pick().click();
    // Only the admins: a member is not offered.
    expect(page.getByRole("option", { name: "Mo Member" }).elements()).toHaveLength(0);
    await page.getByRole("option", { name: "Nia Next" }).click();
    await expect
      .element(page.getByText("Make Nia Next the owner? You become an admin."))
      .toBeVisible();
    expect(sent("PATCH")).toEqual([]);

    await page.getByRole("button", { name: "Yes, hand it over" }).click();
    await expect
      .poll(() => sent("PATCH").map((s) => [s.path, s.body]))
      .toEqual([[`/api/projects/${data.project.id}/members/${nia.id}`, { role: "owner" }]]);
    // An admin has no danger zone.
    await expect
      .element(page.getByRole("heading", { name: "Danger zone" }))
      .not.toBeInTheDocument();
  });

  test("Cancel sends nothing and puts the select back", async () => {
    const data = newProject();
    withPerson(data, "Nia Next", "admin");
    const { sent } = await renderWithBoard(<ProjectPanel files />, data);
    await pick().click();
    await page.getByRole("option", { name: "Nia Next" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.element(pick()).toBeVisible();
    expect(sent("PATCH")).toEqual([]);
  });

  test("with no admin the select is off and says why", async () => {
    const data = newProject();
    withPerson(data, "Mo Member");
    await renderWithBoard(<ProjectPanel files />, data);
    await expect.element(pick()).toBeDisabled();
    await expect.element(page.getByText("Make somebody an admin on People first.")).toBeVisible();
  });
});

/* How long an archived task keeps its files. Who may write it is
   `file-retention-route.test.ts`; this is what the page draws and sends. */
describe("File retention", () => {
  const choice = (words: string) =>
    page.getByRole("combobox", { name: `${words}: keep or delete` });
  const days = (words: string) =>
    page.getByLabelText(`Days ${words.toLowerCase()} are kept after the task is archived`);

  const DUE = /\/files\/due$/;
  const NONE = { files: 0, bytes: 0, tasks: 0 };

  /* `due` is what the server counts a proposed rule would remove now. */
  async function drawFiles(
    role: "owner" | "admin" | "member" = "owner",
    files = true,
    due: { files: number; bytes: number; tasks: number } = NONE,
  ) {
    const data = newProject();
    data.project.role = role;
    const project = projectRoute(data);
    const drawn = await renderWithBoard(<ProjectPanel files={files} />, data, (sent) =>
      sent.method === "GET" && DUE.test(sent.path) ? { body: due } : project(sent),
    );
    return {
      ...drawn,
      patches: () => drawn.sent("PATCH", PROJECT),
      counts: () => drawn.sent("GET", DUE),
    };
  }

  test("three rows with the defaults, and none while files are off", async () => {
    const { screen } = await drawFiles();
    await expect.element(choice("Videos")).toHaveAttribute("data-value", "delete");
    await expect.element(days("Videos")).toHaveValue("30");
    await expect.element(choice("Images")).toHaveAttribute("data-value", "keep");
    await expect.element(choice("Other files")).toHaveAttribute("data-value", "keep");
    expect(days("Images").elements()).toHaveLength(0);
    await screen.unmount();

    await drawFiles("owner", false);
    await expect.element(page.getByText(FILES_OFF_NOTE)).toBeVisible();
    expect(choice("Videos").elements()).toHaveLength(0);
  });

  test("days save once on blur, and days out of range go back", async () => {
    const { patches } = await drawFiles();
    await days("Videos").fill("90");
    expect(patches()).toHaveLength(0);
    (days("Videos").element() as HTMLInputElement).blur();
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ fileRetention: { video: 90 } });

    await days("Videos").fill("4000");
    await expect.element(page.getByText("A number of days from 1 to 3650.")).toBeVisible();
    (days("Videos").element() as HTMLInputElement).blur();
    await expect.element(days("Videos")).toHaveValue("90");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(patches()).toHaveLength(1);
  });

  test("Keep and Delete after save at once", async () => {
    const { patches } = await drawFiles("admin");
    await choice("Images").click();
    await page.getByRole("option", { name: "Delete after" }).click();
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ fileRetention: { image: 30 } });
    await expect.element(days("Images")).toHaveValue("30");

    await choice("Videos").click();
    await page.getByRole("option", { name: "Keep" }).click();
    await wrote(patches, 2);
    expect(patches()[1].body).toEqual({ fileRetention: { video: "keep" } });
  });

  test("longer days typed and left on a closed tab are sent", async () => {
    const { patches } = await drawFiles();
    await days("Videos").fill("90");
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ fileRetention: { video: 90 } });
  });

  test("shorter days left on a closed tab send nothing, since nobody said yes", async () => {
    const { patches } = await drawFiles("owner", true, { files: 3, bytes: 1024, tasks: 1 });
    await days("Videos").fill("7");
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(patches()).toHaveLength(0);
  });

  const BIG = { files: 14, bytes: 820 * 1024 * 1024, tasks: 6 };
  const QUESTION = "This removes 14 files (820 MiB) from 6 archived tasks now.";

  test("days that would remove files ask with the count, the size and the tasks first", async () => {
    const { patches, counts } = await drawFiles("owner", true, BIG);
    await days("Videos").fill("7");
    (days("Videos").element() as HTMLInputElement).blur();
    await expect.element(page.getByText(QUESTION)).toBeVisible();
    expect(counts()[0].query.get("video")).toBe("7");
    expect(patches()).toHaveLength(0);
    await expect.element(page.getByRole("button", { name: "Yes, apply" })).toBeVisible();
  });

  test("Put it back leaves the rule alone and writes nothing", async () => {
    const { patches } = await drawFiles("owner", true, BIG);
    await days("Videos").fill("7");
    (days("Videos").element() as HTMLInputElement).blur();
    await page.getByRole("button", { name: "Put it back" }).click();
    await expect.element(days("Videos")).toHaveValue("30");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(patches()).toHaveLength(0);
    // Nor does a closed tab after it.
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(patches()).toHaveLength(0);
  });

  test("Yes, apply saves with the yes, which sweeps at once", async () => {
    const { patches } = await drawFiles("owner", true, BIG);
    await days("Videos").fill("7");
    (days("Videos").element() as HTMLInputElement).blur();
    await page.getByRole("button", { name: "Yes, apply" }).click();
    await wrote(patches, 1);
    expect(patches()[0].body).toEqual({ fileRetention: { video: 7 }, apply: true });
    await expect.element(days("Videos")).toHaveValue("7");
  });

  test("days that remove nothing save on blur with no question", async () => {
    const { patches, counts } = await drawFiles();
    await days("Videos").fill("7");
    (days("Videos").element() as HTMLInputElement).blur();
    await wrote(patches, 1);
    expect(counts()).toHaveLength(1);
    expect(patches()[0].body).toEqual({ fileRetention: { video: 7 } });
    expect(page.getByText(/This removes/).elements()).toHaveLength(0);
  });

  test("Delete after on a kind that keeps asks too, and one file reads as one", async () => {
    const { patches } = await drawFiles("owner", true, { files: 1, bytes: 2048, tasks: 1 });
    await choice("Images").click();
    await page.getByRole("option", { name: "Delete after" }).click();
    await expect
      .element(page.getByText("This removes 1 file (2 KiB) from 1 archived task now."))
      .toBeVisible();
    expect(patches()).toHaveLength(0);
  });

  test("a member sees the rows and cannot change them", async () => {
    await drawFiles("member");
    await expect.element(choice("Videos")).toBeDisabled();
    await expect.element(days("Videos")).toBeDisabled();
    await expect.element(choice("Other files")).toBeDisabled();
    await expect
      .element(page.getByText("Only the owner or an admin can change how long files are kept."))
      .toBeVisible();
  });
});
