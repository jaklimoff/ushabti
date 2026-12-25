import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { commands, page } from "vitest/browser";
import { formatDate } from "@/lib/board";
import type { BoardData } from "@/lib/types";
import { newProject, propertyOf, renderWithBoard, withTask } from "@/test/board";
import { BoardShell } from "./BoardApp";
import { DatedRow, EmptyRow } from "./TimelineRows";

/*
 * A timeline's rows are `memo`, so a day the pointer crosses draws the row
 * under it and the row it left, and nothing else. Each row is counted inside
 * its own render, by the task it draws.
 */

/* A dated row names its task as `r.task`, an empty one as `task`. */
type Props = { r?: { task: { id: string } }; task?: { id: string } };
type Memo = { type: (props: Props) => React.ReactNode };
const drawn: string[] = [];

const patched = [DatedRow, EmptyRow].map((row) => {
  const memo = row as unknown as Memo;
  return { memo, original: memo.type };
});

beforeAll(() => {
  for (const { memo, original } of patched) {
    memo.type = (props: Props) => {
      drawn.push((props.r?.task ?? props.task)!.id);
      return original(props);
    };
  }
});
afterAll(() => {
  for (const { memo, original } of patched) memo.type = original;
});
beforeEach(() => {
  drawn.length = 0;
});

/** A day so many days after another, as YYYY-MM-DD. */
function plus(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/* A timeline from Start to Due: eight bars and three tasks with no end. */
function plan(): BoardData {
  const data = newProject();
  data.properties.push({
    id: crypto.randomUUID(),
    name: "Start",
    type: "date",
    position: "a0",
    config: {},
    options: [],
  });
  const due = propertyOf(data, "Due").id;
  const start = propertyOf(data, "Start").id;
  for (const view of data.views) view.isDefault = false;
  data.views.push({
    ...data.views[0],
    id: crypto.randomUUID(),
    name: "Dates",
    kind: "timeline",
    groupById: null,
    position: "a9",
    isDefault: true,
    dates: { startBy: start, endBy: due },
  });
  for (let i = 0; i < 8; i += 1) {
    withTask(data, `Bar ${i}`, {
      Start: plus(data.today, i - 4),
      Due: plus(data.today, i + 6),
    });
  }
  for (let i = 0; i < 3; i += 1) withTask(data, `Loose ${i}`);
  return data;
}

const rows = () => page.getByTestId("timeline-row");
const rowOf = (title: string) => rows().filter({ hasText: title });
const idOf = (data: BoardData, title: string) => data.tasks.find((t) => t.title === title)!.id;
const others = (data: BoardData, ...titles: string[]) =>
  drawn.filter((id) => !titles.some((t) => idOf(data, t) === id));

describe("A timeline draws only the row under the pointer", () => {
  test("moving the mouse along one empty row draws no other row", async () => {
    const data = plan();
    await renderWithBoard(<BoardShell initialTask={null} />, data);
    await expect.poll(() => rows().elements()).toHaveLength(11);

    const track = rowOf("Loose 1").getByTestId("timeline-empty").element().getBoundingClientRect();
    const y = track.y + track.height / 2;
    await commands.glide({ x: track.x + 20, y }, { x: track.x + 20, y });
    await expect.element(rowOf("Loose 1").getByTestId("timeline-hover")).toBeInTheDocument();
    drawn.length = 0;

    // Along the days of one row: that row, many times, and no other.
    await commands.glide({ x: track.x + 20, y }, { x: track.x + 260, y });
    await expect.element(rowOf("Loose 1").getByTestId("timeline-hover")).toBeInTheDocument();
    expect(drawn.length).toBeGreaterThan(1);
    expect(others(data, "Loose 1")).toEqual([]);

    // To the next row: the one it left and the one it came to.
    drawn.length = 0;
    const next = rowOf("Loose 2").getByTestId("timeline-empty").element().getBoundingClientRect();
    await commands.glide({ x: track.x + 260, y }, { x: next.x + 260, y: next.y + next.height / 2 });
    await expect.element(rowOf("Loose 2").getByTestId("timeline-hover")).toBeInTheDocument();
    await expect.element(rowOf("Loose 1").getByTestId("timeline-hover")).not.toBeInTheDocument();
    expect(others(data, "Loose 1", "Loose 2")).toEqual([]);
  });

  test("a sweep across an empty row draws that row and no other", async () => {
    const data = plan();
    await renderWithBoard(<BoardShell initialTask={null} />, data);
    await expect.poll(() => rows().elements()).toHaveLength(11);

    const track = rowOf("Loose 0").getByTestId("timeline-empty").element().getBoundingClientRect();
    const y = track.y + track.height / 2;
    drawn.length = 0;
    await commands.hold({ x: track.x + 40, y }, { x: track.x + 200, y });
    await expect.element(rowOf("Loose 0").getByTestId("timeline-sweep")).toBeInTheDocument();
    expect(others(data, "Loose 0")).toEqual([]);
    await commands.letGo();
  });

  test("dragging a bar's end draws that row and the axis, and no other row", async () => {
    const data = plan();
    await renderWithBoard(<BoardShell initialTask={null} />, data);
    await expect.poll(() => rows().elements()).toHaveLength(11);

    const bar = rowOf("Bar 3").getByTestId("timeline-bar").element().getBoundingClientRect();
    const grip = rowOf("Bar 3").getByTestId("timeline-grip-end").element().getBoundingClientRect();
    // Bar 3 runs from one day ago to nine days on: eleven days.
    const day = bar.width / 11;
    const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
    drawn.length = 0;
    await commands.hold(from, { x: from.x + 4 * day, y: from.y });

    const due = plus(data.today, 9 + 4);
    await expect
      .poll(() => rowOf("Bar 3").getByTestId("timeline-end").element().textContent ?? "")
      .toContain(formatDate(due));
    // The axis lights the days it is held at.
    await expect.element(page.getByTestId("days-lit").first()).toBeInTheDocument();
    expect(drawn.length).toBeGreaterThan(1);
    expect(others(data, "Bar 3")).toEqual([]);
    await commands.letGo();
  });
});
