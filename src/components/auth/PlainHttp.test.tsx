import { beforeEach, describe, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { newProject, renderWithBoard } from "@/test/board";
import type { PageAddress } from "@/lib/plain-http";
import { AuthForm } from "./AuthForm";

/*
 * A browser drops a Secure cookie on plain http anywhere but localhost, so a
 * sign-in there lands back on the form with nothing said. The test page is
 * always localhost, so the address the form reads is put in its place.
 */
const at = vi.hoisted(() => ({ where: { protocol: "http:", hostname: "localhost" } }));

vi.mock("@/lib/plain-http", async (original) => {
  const real = await original<typeof import("@/lib/plain-http")>();
  return { ...real, pageAddress: (): PageAddress => at.where };
});

const NOTICE =
  "A sign-in cannot stay on plain http: the browser drops it. Open this board over https instead.";
const notice = () => page.getByText(NOTICE);

function open(protocol: string, hostname: string) {
  at.where = { protocol, hostname };
}

async function draw(ui: React.ReactNode) {
  return renderWithBoard(ui, newProject(), () => undefined);
}

describe("Signing in over plain http", () => {
  beforeEach(() => open("http:", "localhost"));

  test("a production board on a LAN address says to use https", async () => {
    open("http:", "192.168.1.20");
    await draw(<AuthForm mode="login" secureCookie />);
    await expect.element(notice()).toBeVisible();
    // Above the fields, so it is read before somebody types.
    const box = page.getByLabelText("Your email").element();
    expect(notice().element().compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  test("over https nothing is said", async () => {
    open("https:", "board.example.com");
    await draw(<AuthForm mode="login" secureCookie />);
    await expect.element(page.getByLabelText("Your email")).toBeVisible();
    expect(notice().query()).toBeNull();
  });

  test("on localhost over http nothing is said", async () => {
    for (const hostname of ["localhost", "127.0.0.1", "[::1]"]) {
      open("http:", hostname);
      const screen = await draw(<AuthForm mode="login" secureCookie />);
      await expect.element(page.getByLabelText("Your email")).toBeVisible();
      expect(notice().query(), hostname).toBeNull();
      await screen.screen.unmount();
    }
  });

  test("the development server sets no Secure, so any host is fine", async () => {
    open("http:", "192.168.1.20");
    await draw(<AuthForm mode="login" secureCookie={false} />);
    await expect.element(page.getByLabelText("Your email")).toBeVisible();
    expect(notice().query()).toBeNull();
  });

  test("the sign-up form says it under the same rule", async () => {
    open("http:", "10.0.0.5");
    await draw(<AuthForm mode="register" secureCookie />);
    await expect.element(notice()).toBeVisible();
  });
});

test("the invite's form says it too", async () => {
  open("http:", "192.168.1.20");
  await draw(
    <AuthForm
      mode="login"
      secureCookie
      invite={{ token: "t", email: "ada@example.com", project: "Launch" }}
    />,
  );
  await expect.element(notice()).toBeVisible();
});
