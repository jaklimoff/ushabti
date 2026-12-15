import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { newProject, renderWithBoard, withTask } from "@/test/board";
import { BoardShell } from "./BoardApp";

/*
 * A caret moved in the palette's stand-in stays where it was put once the
 * palette comes. It has a file of its own because the stand-in is drawn
 * only until the palette's chunk first comes, which is once a file, and
 * FirstLoad.test.tsx spends that once on an Enter.
 */

const palette = vi.hoisted(() => {
  let open = () => {};
  const came = new Promise<void>((done) => (open = done));
  return { came, open: () => open() };
});
vi.mock("./SearchPalette", async (original) => {
  await palette.came;
  return original();
});

const byTestId = (id: string) => page.getByTestId(id);

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a caret moved in the stand-in is where the palette's next key lands", async () => {
  vi.stubGlobal("requestIdleCallback", () => 0);
  vi.stubGlobal("cancelIdleCallback", () => {});
  const data = newProject();
  withTask(data, "Write the copy");
  await renderWithBoard(<BoardShell initialTask={null} />, data, undefined, { cold: true });

  await userEvent.keyboard("/");
  await userEvent.keyboard("copy");
  /* The renders the words ask for are over before the caret moves, so
     nothing draws Search again after it. */
  await expect.element(byTestId("search-box")).toHaveValue("copy");
  await new Promise((settled) => setTimeout(settled, 200));
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
  await expect.element(byTestId("search-waiting")).toBeInTheDocument();

  palette.open();
  await expect.element(byTestId("search-palette")).toBeInTheDocument();
  await expect.element(byTestId("search-box")).toHaveFocus();
  await userEvent.keyboard("X");
  await expect.element(byTestId("search-box")).toHaveValue("coXpy");
});
