import { byTestId } from "@/test/locate";
import { afterEach, describe, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { AttachmentDTO } from "@/lib/types";
import { detailOf, newProject, renderWithBoard, withTask } from "@/test/board";
import { boxValue, liveValue, serving, intoDescription } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * A file dropped on the description, and a line a stopped upload left in a
 * draft. Each test here was a test of `e2e/upload.spec.ts`, and its name is
 * the name it had there. The routes and the bucket are answered here, which
 * proves what the box writes and draws; the two uploads through a real bucket
 * stayed end to end, and the routes are `attachments-route.test.ts`.
 */

const UPLOAD = "00000000-0000-4000-8000-cccccccccccc";
const LINE = `![pixel.png](/api/attachments/${UPLOAD})`;

/* The bucket takes a PUT at once. The file goes there by XMLHttpRequest. */
class Bucket {
  status = 0;
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  open() {}
  setRequestHeader() {}
  abort() {
    this.onabort?.();
  }
  send() {
    setTimeout(() => {
      this.status = 200;
      this.onload?.();
    }, 10);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Uploads", () => {
  test("the description takes a dropped file in the same box", async () => {
    const data = newProject();
    const task = withTask(data, "Described with a picture", { Status: "Todo" });
    const server = serving(data);
    let ready: AttachmentDTO | null = null;
    // Stubbed before the board, which stubs fetch, so the board's stubs are kept.
    vi.stubGlobal("XMLHttpRequest", Bucket);
    await renderWithBoard(<BoardShell initialTask={task.key} />, data, (sent) => {
      if (sent.method === "POST" && sent.path === `/api/tasks/${task.id}/attachments`)
        return { status: 201, body: { id: UPLOAD, uploadUrl: "/stub-bucket", headers: {} } };
      if (sent.method === "POST" && sent.path === `/api/attachments/${UPLOAD}/ready`) {
        ready = {
          id: UPLOAD,
          taskId: task.id,
          uploaderId: null,
          name: "pixel.png",
          mime: "image/png",
          size: 70,
          width: 1,
          height: 1,
          createdAt: new Date().toISOString(),
          removedAt: null,
          url: `/api/attachments/${UPLOAD}`,
        } as AttachmentDTO;
        return { body: { attachment: ready } };
      }
      // Once the file is in, a read of the task carries it.
      if (sent.method === "GET" && sent.path === `/api/tasks/${task.id}` && ready)
        return {
          body: { task: detailOf(server.taskOf(task.id)!, { attachments: [ready] }) },
        };
      return server.answer(sent);
    });

    await intoDescription();
    const editor = byTestId("live-editor");
    await expect.element(editor).toHaveFocus();
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array([1, 2, 3])], "pixel.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new DragEvent("drop", { dataTransfer: files, bubbles: true, cancelable: true }),
      );
    await expect.poll(boxValue).toBe(LINE);

    (editor.element() as HTMLElement).blur();
    await expect.poll(() => server.taskOf(task.id)!.description).toBe(LINE);
    await expect
      .poll(() => editor.element().querySelector(".cm-lp-image")?.getAttribute("src"))
      .toBe(`/api/attachments/${UPLOAD}`);
    await expect.poll(() => byTestId("files").getByTestId("file").elements().length).toBe(1);
  });

  test.each([
    {
      what: "the board's own sentence",
      url: `/api/attachments/${UPLOAD}/bytes`,
      status: 413,
      answer: JSON.stringify({ error: "The file is larger than the upload said." }),
      said: "The file is larger than the upload said.",
    },
    {
      what: "that the proxy in front refused the size",
      url: `/api/attachments/${UPLOAD}/bytes`,
      status: 413,
      answer: "<html><h1>413 Request Entity Too Large</h1></html>",
      said: "The server in front of the board does not take a file this large.",
    },
    {
      what: "the fixed sentence for a store on another host, whatever it refused",
      url: "https://bucket.example.test/a",
      status: 413,
      answer: "",
      said: "The file store did not take the file.",
    },
    {
      what: "the fixed sentence for an answer that is not the board's JSON",
      url: `/api/attachments/${UPLOAD}/bytes`,
      status: 502,
      answer: "<html>Bad gateway</html>",
      said: "The file store did not take the file.",
    },
    {
      what: "the fixed sentence for a store on another host",
      url: "https://bucket.example.test/a",
      status: 403,
      answer: JSON.stringify({ error: "SignatureDoesNotMatch" }),
      said: "The file store did not take the file.",
    },
    {
      what: "that the file did not arrive",
      url: "https://bucket.example.test/a",
      status: 0,
      answer: "",
      said: "The file did not reach the file store.",
    },
  ])("a refused upload says $what", async ({ url, status, answer, said }) => {
    class Refusing extends Bucket {
      responseText = answer;
      send() {
        setTimeout(() => {
          this.status = status;
          if (status) this.onload?.();
          else this.onerror?.();
        }, 10);
      }
    }
    const data = newProject();
    const task = withTask(data, "Refuses a picture", { Status: "Todo" });
    const server = serving(data);
    vi.stubGlobal("XMLHttpRequest", Refusing);
    await renderWithBoard(<BoardShell initialTask={task.key} />, data, (sent) =>
      sent.method === "POST" && sent.path === `/api/tasks/${task.id}/attachments`
        ? { status: 201, body: { id: UPLOAD, uploadUrl: url, headers: {} } }
        : server.answer(sent),
    );

    await intoDescription();
    const editor = byTestId("live-editor");
    await expect.element(editor).toHaveFocus();
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array([1])], "pixel.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new DragEvent("drop", { dataTransfer: files, bubbles: true, cancelable: true }),
      );
    await expect.element(page.getByText(said, { exact: true })).toBeVisible();
    // The line that said how far it got is taken out again.
    await expect.poll(boxValue).toBe("");
  });

  test("a line a stopped upload left in the composer draft is not shown again", async () => {
    const data = newProject();
    const task = withTask(data, "Left a line", { Status: "Todo" });
    const server = serving(data);
    const first = await renderWithBoard(<BoardShell initialTask={task.key} />, data, server.answer);

    // The draft a tab closed mid-upload leaves behind: the words and the line.
    const box = () => byTestId("comment-box");
    /* Typed in one go, as `fillBox` would, but the box drops the line at
       once, so it never holds what was typed. */
    await expect.element(box()).toBeInTheDocument();
    (box().element() as HTMLElement).focus();
    document.execCommand("insertText", false, "Kept words\nUploading shot.png… 40%");
    await expect.poll(() => liveValue("comment-box")).toBe("Kept words");
    await first.screen.unmount();

    // The same tab, back on the board: the draft is what this browser kept.
    await renderWithBoard(<BoardShell initialTask={task.key} />, data, server.answer, {
      keepStorage: true,
    });
    await expect.element(box()).toBeInTheDocument();
    await expect.poll(() => liveValue("comment-box")).toBe("Kept words");
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await expect.element(byTestId("comment-markdown")).toHaveTextContent("Kept words");
  });
});
