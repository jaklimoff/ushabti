import { describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ME, newProject, optionOf, propertyOf, renderWithBoard, type Answer } from "@/test/board";
import type { SourceShape } from "@/lib/lists-load";
import { PARENT_KEY } from "@/lib/filters";
import type { NamedTaskDTO } from "@/lib/types";
import { ListEditor } from "./ListEditor";

/*
 * A save on the list's page that fails puts back what the server holds and
 * says so. It used to keep the new name beside the error, so the same name
 * could not be sent again, and a refused rule stayed on screen.
 */

const data = newProject();
const LIST = { id: "00000000-0000-4000-a000-000000000099", name: "Mine" };
const source = (n: number, key: string, rules: SourceShape["rules"] = []): SourceShape => ({
  id: `00000000-0000-4000-a000-00000000001${n}`,
  projectId: `00000000-0000-4000-a000-00000000000${n}`,
  key,
  name: `Project ${key}`,
  properties: data.properties,
  members: data.members,
  former: data.former,
  rules,
  ruleTasks: [],
});

type Tile = { id: string; key: string; name: string; color: string };

async function draw(sources: SourceShape[], answer: Answer, projects: Tile[] = []) {
  const drawn = await renderWithBoard(
    <ListEditor user={ME} list={LIST} sources={sources} projects={projects} />,
    data,
    answer,
  );
  const writes = (method: string) => drawn.sent().filter((s) => s.method === method);
  return { ...drawn, writes };
}

const refuse = { status: 500, body: { error: "The server said no." } };
const nameBox = () => page.getByTestId("list-name");

describe("the list editor", () => {
  test("a refused rename shows the saved name, says so, and sends the same name again", async () => {
    const { writes } = await draw([source(1, "ONE")], ({ method }) =>
      method === "PATCH" ? refuse : undefined,
    );

    await userEvent.fill(nameBox(), "Ours");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => writes("PATCH").length).toBe(1);
    await expect.element(page.getByRole("alert")).toHaveTextContent("The server said no.");
    await expect.element(nameBox()).toHaveValue("Mine");

    await userEvent.fill(nameBox(), "Ours");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => writes("PATCH").length).toBe(2);
    expect(writes("PATCH")[1].body).toEqual({ name: "Ours" });
    await expect.element(nameBox()).toHaveValue("Mine");
  });

  test("a refused rule change puts back the saved rules", async () => {
    const priority = propertyOf(data, "Priority");
    const rule = {
      propertyId: priority.id,
      op: "is" as const,
      values: [optionOf(data, "Priority", "Urgent")],
    };
    const { writes } = await draw([source(1, "ONE", [rule])], ({ method }) =>
      method === "PATCH" ? refuse : undefined,
    );
    const remove = page.getByRole("button", { name: "Remove the filter Priority is Urgent" });

    await remove.click();
    await expect.poll(() => writes("PATCH").length).toBe(1);
    await expect.element(page.getByRole("alert")).toHaveTextContent("The server said no.");
    await expect.element(remove).toBeVisible();
  });

  test("a refused removal puts the project back where it stood", async () => {
    const { writes } = await draw(
      [source(1, "ONE"), source(2, "TWO"), source(3, "THR")],
      ({ method }) => (method === "DELETE" ? refuse : undefined),
    );

    await page.getByRole("button", { name: "Remove Project TWO from the list" }).click();
    await expect.poll(() => writes("DELETE").length).toBe(1);
    await expect.element(page.getByRole("alert")).toHaveTextContent("The server said no.");
    const names = page.getByTestId("list-source-edit");
    await expect
      .poll(() => names.elements().map((e) => e.textContent?.slice(0, 20)))
      .toEqual([
        expect.stringContaining("ONE"),
        expect.stringContaining("TWO"),
        expect.stringContaining("THR"),
      ]);
  });

  test("a rule on a Tasks property names its task, and its picker finds the project's tasks", async () => {
    const named = (n: number, title: string, archivedAt: string | null = null): NamedTaskDTO => ({
      id: `00000000-0000-4000-c000-00000000000${n}`,
      number: n,
      key: `ONE-${n}`,
      title,
      position: `a${n}`,
      updatedAt: "2026-12-01T00:00:00.000Z",
      archivedAt,
    });
    const epic = named(1, "The big one");
    const all = [epic, named(2, "Safari login"), named(3, "Safari export", "2026-12-02T00:00:00Z")];
    const rule = { propertyId: PARENT_KEY, op: "is" as const, values: [epic.id] };
    let down = true;
    const { sent, writes } = await draw(
      [{ ...source(1, "ONE", [rule]), ruleTasks: [epic] }],
      ({ method, path }) => {
        if (method !== "GET" || !path.endsWith("/tasks/names")) return undefined;
        return down ? refuse : { body: { tasks: all } };
      },
    );
    const chip = page.getByTestId("filter-chip");
    await expect.element(chip).toHaveTextContent("Parent is ONE-1");
    // Nothing is read before a panel opens.
    expect(sent("GET", /\/tasks\/names$/)).toEqual([]);

    // A read that failed says so, and the next open asks again.
    await chip.click();
    await page.getByTestId("filter-box").fill("safari");
    await expect.element(page.getByText("Could not read the tasks.")).toBeVisible();
    await chip.click();
    down = false;
    await chip.click();
    await page.getByTestId("filter-box").fill("safari");
    await expect.element(page.getByRole("option", { name: /ONE-3 Safari export/ })).toBeVisible();
    await page.getByRole("option", { name: /ONE-2 Safari login/ }).click();

    await expect.element(chip).toHaveTextContent("Parent is ONE-1, ONE-2");
    await expect.poll(() => writes("PATCH").length).toBe(1);
    expect(writes("PATCH")[0].body).toEqual({
      filters: { rules: [{ ...rule, values: [epic.id, all[1].id] }] },
    });
  });

  test("a list of twenty offers no twenty-first project", async () => {
    const pad = (n: number) => String(n).padStart(12, "0");
    const tile = (n: number): Tile => ({
      id: `00000000-0000-4000-a000-${pad(n)}`,
      key: `P${n}`,
      name: `Project P${n}`,
      color: "#7aa8f0",
    });
    const all = Array.from({ length: 21 }, (_, i) => tile(i + 1));
    const listed = all.slice(0, 20).map((p, i) => ({
      ...source(1, p.key),
      id: `00000000-0000-4000-b000-${pad(i + 1)}`,
      projectId: p.id,
    }));
    await draw(listed, () => undefined, all);

    await expect
      .element(page.getByTestId("list-full"))
      .toHaveTextContent("A list reads 20 projects at most.");
    await expect.element(page.getByTestId("list-add-project")).not.toBeInTheDocument();
  });
});
