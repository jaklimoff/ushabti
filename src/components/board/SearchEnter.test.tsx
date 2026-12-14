import { useEffect, useState } from "react";
import { describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { Jump, JumpSection } from "@/lib/jumps";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import type { TaskDTO } from "@/lib/types";
import { SearchPalette } from "./SearchPalette";

/*
 * The hits trail the box by a render, so an Enter can land while the rows
 * still answer the words before. It must open a hit for the words in the
 * box, never one for older words. Here the trailing words are held by hand,
 * so the gap is as wide as a slow board makes it.
 */

const sectionsFor = (task: TaskDTO): JumpSection[] => [
  {
    id: "tasks",
    title: "Tasks",
    count: 1,
    rows: [{ kind: "task", hit: { task, snippet: null } }],
  },
];

const catchUp: { now: (() => void) | null } = { now: null };

function Palette({
  older,
  newer,
  onPick,
}: {
  older: TaskDTO;
  newer: TaskDTO;
  onPick: (jump: Jump) => void;
}) {
  const [query, setQuery] = useState("passkey");
  const [sought, setSought] = useState("passkey");
  useEffect(() => {
    catchUp.now = () => setSought(query);
  });
  return (
    <SearchPalette
      query={query}
      sought={sought}
      onQuery={setQuery}
      sections={sectionsFor(sought === "passkey" ? older : newer)}
      openView={null}
      looking={false}
      shown={new Set()}
      onPick={onPick}
      onClose={() => {}}
    />
  );
}

const picked = (jump: Jump | undefined) =>
  jump?.kind === "task" ? jump.hit.task.title : (jump?.kind ?? null);

describe("Enter in the palette", () => {
  test("typed and pressed at once, it opens a hit for the words in the box", async () => {
    const data = newProject();
    const older = withTask(data, "Log in with a passkey", { Status: "Todo" });
    const newer = withTask(data, "Write the login guide", { Status: "Todo" });
    const onPick = vi.fn<(jump: Jump) => void>();
    await renderWithBoard(<Palette older={older} newer={newer} onPick={onPick} />, data);

    await userEvent.keyboard("guide{Enter}");
    // The rows still answer "passkey", so the Enter waits.
    expect(onPick).not.toHaveBeenCalled();

    catchUp.now!();
    await expect.poll(() => onPick.mock.calls.length).toBe(1);
    expect(picked(onPick.mock.calls[0][0])).toBe("Write the login guide");
  });

  test("a key typed after a held Enter drops it", async () => {
    const data = newProject();
    const older = withTask(data, "Log in with a passkey", { Status: "Todo" });
    const newer = withTask(data, "Write the login guide", { Status: "Todo" });
    const onPick = vi.fn<(jump: Jump) => void>();
    await renderWithBoard(<Palette older={older} newer={newer} onPick={onPick} />, data);

    await userEvent.keyboard("guid{Enter}e");
    catchUp.now!();
    await new Promise((done) => setTimeout(done, 100));
    expect(onPick).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    await expect.poll(() => onPick.mock.calls.length).toBe(1);
    expect(picked(onPick.mock.calls[0][0])).toBe("Write the login guide");
  });
});
