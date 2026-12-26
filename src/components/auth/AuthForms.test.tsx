import { describe, expect, test } from "vitest";
import { page, userEvent, type Locator } from "vitest/browser";
import { newProject, renderWithBoard } from "@/test/board";
import { AuthForm } from "./AuthForm";
import { ForgotForm, FROM_THE_SERVER } from "./ForgotForm";
import { ResetForm } from "./ResetForm";
import { replaced } from "@/test/next-navigation";
import { seen } from "@/test/shots";

/*
 * The eye beside a password box, and a password a manager filled with no
 * event. Each test was a test of `e2e/reveal.spec.ts` or
 * `e2e/password-fill.spec.ts`, and names it. The sign-in page's fill carries
 * `@smoke` and stayed end to end; the reset link that works once and signs in
 * is `e2e/reset.spec.ts`.
 */

const RESET = "/api/auth/reset";

async function draw(ui: React.ReactNode) {
  return renderWithBoard(ui, newProject(), ({ path }) =>
    path === RESET ? { body: { ok: true } } : undefined,
  );
}

/**
 * Was `pressAndRead` of `e2e/reveal.spec.ts`. The button was reported as
 * doing nothing, so this asks it to show and to hide, and reads the box.
 */
async function pressAndRead(box: Locator) {
  await box.fill("a-long-secret");
  await expect.element(box).toHaveAttribute("type", "password");

  const show = page.getByRole("button", { name: "Show the password" });
  await expect.element(show).toHaveAttribute("aria-pressed", "false");
  // A glyph and no word, so the name is all a screen reader has.
  await expect.element(show).toHaveTextContent("");
  await expect.element(show.element().querySelector("svg")!).toBeVisible();

  await show.click();
  await expect.element(box).toHaveAttribute("type", "text");
  await expect.element(box).toHaveValue("a-long-secret");

  const hide = page.getByRole("button", { name: "Hide the password" });
  await expect.element(hide).toHaveAttribute("aria-pressed", "true");
  await hide.click();
  await expect.element(box).toHaveAttribute("type", "password");
  await expect.element(box).toHaveValue("a-long-secret");
}

/** A password manager that writes straight onto the box, with no event React hears. */
function fillWithNoEvent(box: Locator, value: string) {
  (box.element() as HTMLInputElement).value = value;
}

describe("Showing a password", () => {
  // Was e2e/reveal.spec.ts "the eye shows and hides it on the sign-in page".
  test("the eye shows and hides it on the sign-in page", async () => {
    const { sent } = await draw(<AuthForm mode="login" />);
    await pressAndRead(page.getByLabelText("Your password"));

    // It is a button in a form, so it must never send the form.
    await expect
      .element(page.getByRole("button", { name: /the password/ }))
      .toHaveAttribute("type", "button");
    expect(sent("POST")).toEqual([]);
  });

  // Was e2e/reveal.spec.ts "the eye shows and hides it on the reset page".
  test("the eye shows and hides it on the reset page", async () => {
    const { sent } = await draw(<ResetForm token="ushr_abc" />);
    await pressAndRead(page.getByLabelText("Your new password"));
    expect(sent("POST")).toEqual([]);
  });
});

describe("A password filled with no event", () => {
  // Was e2e/password-fill.spec.ts "survives the eye on the reset page, and sets the password".
  test("survives the eye on the reset page, and sets the password", async () => {
    const { sent } = await draw(<ResetForm token="ushr_abc" />);
    const box = page.getByLabelText("Your new password");
    fillWithNoEvent(box, "a-filled-secret");

    await page.getByRole("button", { name: "Show the password" }).click();
    await expect.element(box).toHaveAttribute("type", "text");
    await expect.element(box).toHaveValue("a-filled-secret");
    await page.getByRole("button", { name: "Hide the password" }).click();
    await expect.element(box).toHaveAttribute("type", "password");
    await expect.element(box).toHaveValue("a-filled-secret");

    await page.getByRole("button", { name: "Set the password" }).click();
    await expect.poll(() => sent("POST", /^\/api\/auth\/reset$/).length).toBe(1);
    expect(sent("POST", /^\/api\/auth\/reset$/)[0].body).toEqual({
      token: "ushr_abc",
      password: "a-filled-secret",
    });
  });
});

describe("A form that says what is wrong on the box", () => {
  test("an empty sign-up names each box and sends nothing", async () => {
    const { sent } = await draw(<AuthForm mode="register" />);
    await page.getByLabelText("Your password").fill("short");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect.element(page.getByText("Type your name.")).toBeVisible();
    await expect.element(page.getByText("Type your email.")).toBeVisible();
    await expect.element(page.getByText("Use at least 8 characters.")).toBeVisible();
    await expect.element(page.getByLabelText("Your name")).toHaveAttribute("aria-invalid", "true");
    await expect.element(page.getByLabelText("Your name")).toHaveFocus();
    expect(sent("POST")).toEqual([]);
  });

  test("the sign-in page always offers Forgot password?", async () => {
    await draw(<AuthForm mode="login" forgotOn={false} />);
    await expect
      .element(page.getByRole("link", { name: "Forgot password?" }))
      .toHaveAttribute("href", "/forgot");
  });

  test("a click on the label puts the cursor in the box", async () => {
    await draw(<AuthForm mode="login" />);
    await page.getByText("Password", { exact: true }).click();
    await expect.element(page.getByLabelText("Your password")).toHaveFocus();
  });
});

describe("Forgot password without mail", () => {
  const ASK = "This board cannot email you a link. Ask an admin of your project to make you one.";
  const LINK = "make a link from its command line";

  test("names the way from the server, and its link opens the guide in a new tab", async () => {
    await draw(<ForgotForm on={false} />);
    await expect.element(page.getByText(ASK)).toBeVisible();
    await expect
      .element(page.getByText("Do you run this server? You can make a link from its command line."))
      .toBeVisible();
    const guide = page.getByRole("link", { name: LINK });
    await expect.element(guide).toHaveAttribute("href", FROM_THE_SERVER);
    await expect.element(guide).toHaveAttribute("target", "_blank");
    await expect.element(guide).toHaveAttribute("rel", "noreferrer");
    await expect.element(page.getByLabelText("Your email")).not.toBeInTheDocument();

    // Tab reaches the guide first, then the way back.
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.tab();
    await expect.element(guide).toHaveFocus();
    await userEvent.tab();
    await expect.element(page.getByRole("link", { name: "Back to sign in" })).toHaveFocus();
  });

  test("wraps inside the card on a phone", async () => {
    await page.viewport(390, 844);
    await draw(<ForgotForm on={false} />);
    const guide = page.getByRole("link", { name: LINK });
    await expect.element(guide).toBeVisible();
    const card = (page.getByRole("heading").element() as HTMLElement).closest("section")!;
    const inside = card.getBoundingClientRect();
    const said = (guide.element() as HTMLElement).closest("p")!.getBoundingClientRect();
    expect(said.left).toBeGreaterThanOrEqual(inside.left);
    expect(said.right).toBeLessThanOrEqual(inside.right);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    await seen();
    await page.viewport(1440, 900);
  });
});

describe("What the outside offers", () => {
  test("a closed board offers no sign-up page from sign in", async () => {
    await draw(<AuthForm mode="login" signupOpen={false} />);
    await expect
      .element(page.getByText("New here? Open the invite link an admin sent you."))
      .toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Create an account" }))
      .not.toBeInTheDocument();
  });

  test("an open board links to sign up", async () => {
    await draw(<AuthForm mode="login" />);
    await expect
      .element(page.getByRole("link", { name: "Create an account" }))
      .toHaveAttribute("href", "/register");
  });

  test("an invite says Join, and whose account it opens", async () => {
    await draw(
      <AuthForm
        mode="register"
        invite={{ token: "ushi_abc", email: "ada@example.com", project: "Engine" }}
      />,
    );
    await expect.element(page.getByRole("heading", { name: "Join Engine" })).toBeVisible();
    await expect
      .element(page.getByTestId("invite-tagline"))
      .toHaveTextContent("Invited as ada@example.com. Your account opens Engine at once.");
    await expect
      .element(page.getByRole("button", { name: "Create account and join" }))
      .toBeVisible();
  });
});

describe("An invite's two forms", () => {
  const invite = { token: "ushi_abc", email: "ada@example.com", project: "Engine" };

  test("opens on making an account, with the cursor in Name, on a closed board too", async () => {
    await draw(<AuthForm mode="register" signupOpen={false} invite={invite} />);
    await expect.element(page.getByText(/This board is closed/)).not.toBeInTheDocument();
    await expect.element(page.getByLabelText("Your name")).toHaveFocus();
    await expect
      .element(page.getByText("Have an account?"))
      .toHaveTextContent("Have an account? Sign in instead");
  });

  test("a switch to sign in and back keeps the name and the password", async () => {
    const { sent } = await draw(<AuthForm mode="register" invite={invite} />);
    const name = page.getByLabelText("Your name");
    const password = page.getByLabelText("Your password");
    await name.fill("Ada");
    await password.fill("a-long-secret");

    await page.getByRole("button", { name: "Sign in instead" }).click();
    await expect.element(page.getByRole("button", { name: "Sign in and join" })).toBeVisible();
    await expect.element(name).not.toBeInTheDocument();
    await expect.element(password).toHaveValue("a-long-secret");
    await expect.element(password).toHaveFocus();

    await page.getByRole("button", { name: "Create an account" }).click();
    await expect.element(name).toHaveValue("Ada");
    await expect.element(password).toHaveValue("a-long-secret");
    // The name is there, so the first box that needs the cursor is the password.
    await expect.element(password).toHaveFocus();
    // The switches are plain buttons and never send the form.
    expect(sent("POST")).toEqual([]);
  });

  test("back to making an account with no name, the cursor goes to Name", async () => {
    await draw(<AuthForm mode="register" invite={invite} />);
    await page.getByLabelText("Your password").fill("a-long-secret");
    await page.getByRole("button", { name: "Sign in instead" }).click();
    await page.getByRole("button", { name: "Create an account" }).click();
    await expect.element(page.getByLabelText("Your name")).toHaveFocus();
    await expect.element(page.getByLabelText("Your password")).toHaveValue("a-long-secret");
  });

  test("an email with an account offers sign in on the box, and keeps the password", async () => {
    // A phone, where the error and its button have the least room.
    await page.viewport(390, 844);
    await renderWithBoard(<AuthForm mode="register" invite={invite} />, newProject(), ({ path }) =>
      path === "/api/auth/register"
        ? { status: 409, body: { error: "An account with that email already exists." } }
        : undefined,
    );
    await page.getByLabelText("Your name").fill("Ada");
    await page.getByLabelText("Your password").fill("a-long-secret");
    await page.getByRole("button", { name: "Create account and join" }).click();

    const alert = page.getByRole("alert");
    await expect
      .element(alert)
      .toHaveTextContent("An account with that email already exists. Sign in instead");
    const signIn = alert.getByRole("button", { name: "Sign in instead" });
    await expect.element(signIn).toHaveFocus();
    await expect.element(signIn).toHaveAttribute("type", "button");
    const card = (page.getByRole("heading").element() as HTMLElement).closest("section")!;
    const inside = card.getBoundingClientRect();
    const said = (alert.element() as HTMLElement).getBoundingClientRect();
    expect(said.right).toBeLessThanOrEqual(inside.right);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    await seen();
    await page.viewport(1440, 900);

    await signIn.click();
    const password = page.getByLabelText("Your password");
    await expect.element(page.getByRole("button", { name: "Sign in and join" })).toBeVisible();
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    await expect.element(password).toHaveFocus();
    await expect.element(password).toHaveValue("a-long-secret");
    const box = password.element() as HTMLInputElement;
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, "a-long-secret".length]);
  });

  test("without an invite, a taken email stays on the email box", async () => {
    await renderWithBoard(<AuthForm mode="register" />, newProject(), ({ path }) =>
      path === "/api/auth/register"
        ? { status: 409, body: { error: "An account with that email already exists." } }
        : undefined,
    );
    await page.getByLabelText("Your name").fill("Ada");
    await page.getByLabelText("Your email").fill("ada@example.com");
    await page.getByLabelText("Your password").fill("a-long-secret");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect
      .element(page.getByText("An account with that email already exists.", { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Sign in instead" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByLabelText("Your email")).toHaveFocus();
  });
});

describe("Where a sign-in goes after", () => {
  async function signIn(ui: React.ReactNode, joined: string | null = null) {
    replaced.length = 0;
    await renderWithBoard(ui, newProject(), ({ path }) =>
      path === "/api/auth/login" || path === "/api/auth/register"
        ? { body: { joined } }
        : undefined,
    );
    if (page.getByLabelText("Your name").query()) {
      await page.getByLabelText("Your name").fill("Ann");
    }
    const email = page.getByLabelText("Your email").query() as HTMLInputElement | null;
    // An invite's email is the one it was for, and is not typed.
    if (email && !email.readOnly && !email.disabled) {
      await page.getByLabelText("Your email").fill("ann@example.com");
    }
    await page.getByLabelText("Your password").fill("a-long-secret");
    await page.getByRole("button", { name: /^(Sign in|Create account)/ }).click();
    await expect.poll(() => replaced.length).toBe(1);
    return replaced[0];
  }

  test("goes back to the board it was given", async () => {
    expect(await signIn(<AuthForm mode="login" next="/p/abc?task=X-1" />)).toBe("/p/abc?task=X-1");
  });

  test("goes to the list with no path", async () => {
    expect(await signIn(<AuthForm mode="login" />)).toBe("/projects");
  });

  test("refuses a path to another site", async () => {
    expect(await signIn(<AuthForm mode="login" next="//evil.example" />)).toBe("/projects");
  });

  test("an invite's project still wins", async () => {
    const invite = { token: "t", email: "ann@example.com", project: "Moon" };
    expect(await signIn(<AuthForm mode="login" invite={invite} next="/p/abc" />, "moon")).toBe(
      "/p/moon",
    );
  });

  test("a register goes where it always went", async () => {
    expect(await signIn(<AuthForm mode="register" next="/p/abc" />)).toBe("/projects");
  });
});
