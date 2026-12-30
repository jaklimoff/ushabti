"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiError, api } from "@/lib/client";
import { readNextPath } from "@/lib/next-path";
import { tellNobody } from "@/lib/mounted";
import { pageAddress, signInWillNotStay } from "@/lib/plain-http";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Form";
import { OutsideBrand, OutsideFrame, outsideCard } from "@/components/ui/OutsideFrame";
import { PasswordRow, RevealButton } from "@/components/ui/RevealButton";
import styles from "./AuthForm.module.css";
import { errorText } from "@/lib/error-text";

type Mode = "login" | "register";

/** What each box is missing, said on the box itself. */
type Wrong = { name?: string; email?: string; password?: string };

/** Where the cursor goes once the form has drawn what changed. */
type Aim = "name" | "password" | "kept" | "signIn";

/** The shortest password the server takes. */
export const PASSWORD_MIN = 8;

export const TOO_SHORT = `Use at least ${PASSWORD_MIN} characters.`;

/** The first thing wrong with an email, or nothing. The server has the last word. */
export function emailWrong(email: string): string | undefined {
  if (email.trim() === "") return "Type your email.";
  if (!email.includes("@")) return "Type a whole email, like you@example.com.";
  return undefined;
}

export function AuthForm({
  mode: startMode,
  signupOpen = true,
  forgotOn = false,
  invite,
  next,
  secureCookie = false,
}: {
  /** The form it opens on. An invite opens on making an account, for every email. */
  mode: Mode;
  signupOpen?: boolean;
  /** Whether this board can email a reset link, which the server alone knows. */
  forgotOn?: boolean;
  /** A live invite link this page was opened from. Its email is the only one it takes. */
  invite?: { token: string; email: string; project: string };
  /** Where a sign-in goes back to, as the login page read it. */
  next?: string;
  /** Whether the server sets the session cookie Secure, which the browser cannot know. */
  secureCookie?: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState(invite?.email ?? "");
  // The password is read from the box, never kept in state. A password
  // manager can write the box with no event React hears, and a controlled box
  // then empties itself on the next render and sends nothing.
  const passwordBox = useRef<HTMLInputElement>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  const emailBox = useRef<HTMLInputElement>(null);
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wrong, setWrong] = useState<Wrong>({});
  /* A refused sign-in cannot say which box was wrong without saying whether
     the account exists, so it marks both. */
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  /* Read after the mount, so the server's paint and the browser's first one
     agree: the server cannot see which address the page was opened on. */
  const plainHttp = useSyncExternalStore(
    tellNobody,
    () => signInWillNotStay(secureCookie, pageAddress()),
    () => false,
  );

  /* An invite page opens on making an account for every email and lets the
     person switch, because a page that opened on sign in for some emails
     would tell the inviter, who holds the link too, whether the email has an
     account. The second person of a new team has none, so it opens there. */
  const [mode, setMode] = useState<Mode>(startMode);
  const register = mode === "register";
  /* The email of an invite was refused for having an account. Its box is
     read-only, so the error offers the way on instead of the box. */
  const [taken, setTaken] = useState(false);
  /* Once the person has switched, a box that comes back takes no autofocus:
     the cursor goes where `aim` says. */
  const [switched, setSwitched] = useState(false);
  const aim = useRef<Aim | null>(null);
  const signInButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const at = aim.current;
    if (!at) return;
    aim.current = null;
    if (at === "signIn") signInButton.current?.focus();
    else if (at === "name") nameBox.current?.focus();
    else {
      passwordBox.current?.focus();
      // A kept password may be right, so Enter sends it, or freshly made up,
      // so typing replaces it.
      if (at === "kept") passwordBox.current?.select();
    }
  });

  function switchTo(next: Mode, to?: Aim) {
    setMode(next);
    setSwitched(true);
    setWrong({});
    setTaken(false);
    setRefused(false);
    setError(null);
    aim.current = to ?? (next === "login" ? "password" : name.trim() === "" ? "name" : "password");
  }

  /** Checked here so the page never shows the browser's own pale bubble. */
  function check(password: string): Wrong {
    const found: Wrong = {};
    if (register && name.trim() === "") found.name = "Type your name.";
    if (!invite) found.email = emailWrong(email);
    if (password === "") found.password = "Type your password.";
    else if (register && password.length < PASSWORD_MIN) found.password = TOO_SHORT;
    return found;
  }

  function fix(field: keyof Wrong) {
    setRefused(false);
    if (wrong[field]) setWrong((w) => ({ ...w, [field]: undefined }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const password = passwordBox.current?.value ?? "";
    const found = check(password);
    setWrong(found);
    setTaken(false);
    setRefused(false);
    setError(null);
    if (found.name || found.email || found.password) {
      (found.name ? nameBox : found.email ? emailBox : passwordBox).current?.focus();
      return;
    }
    setBusy(true);
    try {
      const answer = await api.post<{ joined?: string | null }>(
        register ? "/api/auth/register" : "/api/auth/login",
        {
          name,
          email,
          password,
          ...(invite ? { invite: invite.token } : {}),
        },
      );
      // An invite opens the project it was for, not the list.
      // A sign-in goes back to where the person was; a register goes to the list.
      const back = !register ? readNextPath(next) : null;
      router.replace(answer?.joined ? `/p/${answer.joined}` : (back ?? "/projects"));
      router.refresh();
    } catch (err) {
      const said = errorText(err, "Something went wrong.");
      const status = err instanceof ApiError ? err.status : 0;
      if (register && status === 409 && invite) {
        // The invite's email has an account. Its box cannot change, so the
        // focus goes to the way on and Enter takes it.
        setWrong({ email: said });
        setTaken(true);
        aim.current = "signIn";
      } else if (register && status === 409) {
        // The email is taken: that belongs on the email box.
        setWrong({ email: said });
        emailBox.current?.focus();
      } else {
        setRefused(!register && status === 401);
        setError(said);
      }
      setBusy(false);
    }
  }

  return (
    <AuthCard
      title={invite ? `Join ${invite.project}` : register ? "Create an account" : "Sign in"}
      below={
        invite ? (
          register ? (
            <>
              Have an account?{" "}
              <button type="button" className={styles.switch} onClick={() => switchTo("login")}>
                Sign in instead
              </button>
            </>
          ) : (
            <>
              No account yet?{" "}
              <button type="button" className={styles.switch} onClick={() => switchTo("register")}>
                Create an account
              </button>
            </>
          )
        ) : register ? (
          <>
            Already have an account? <Link href="/login">Sign in</Link>
          </>
        ) : signupOpen ? (
          <>
            New here? <Link href="/register">Create an account</Link>
          </>
        ) : (
          // A closed board offers no page that would only say it is closed.
          <>New here? Open the invite link an admin sent you.</>
        )
      }
    >
      {/* A closed board keeps the form: an invited email still gets in, and
          the server refuses the rest. What is about you reads as a notice,
          so it is not mistaken for the pitch above. */}
      {invite && (
        <p className={styles.notice} data-testid="invite-tagline">
          {register
            ? `Invited as ${invite.email}. Your account opens ${invite.project} at once.`
            : `Invited as ${invite.email}. Sign in to join ${invite.project}.`}
        </p>
      )}
      {register && !invite && !signupOpen && (
        <p className={styles.notice}>
          This board is closed. It takes a new account only from an invite link, so open the one an
          admin of your project sent you.
        </p>
      )}

      {plainHttp && (
        <p className={styles.notice}>
          A sign-in cannot stay on plain http: the browser drops it. Open this board over https
          instead.
        </p>
      )}

      {/* Above the boxes, so it is read first and never lands under the
          pointer that pressed the button. */}
      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}

      <form className={styles.form} onSubmit={submit} noValidate>
        {register && (
          <Field label="Name" error={wrong.name}>
            <Input
              size="xl"
              block
              autoFocus={!switched}
              ref={nameBox}
              value={name}
              aria-label="Your name"
              onChange={(e) => {
                setName(e.target.value);
                fix("name");
              }}
              placeholder="Ada Lovelace"
              autoComplete="name"
              required
            />
          </Field>
        )}
        <Field
          label="Email"
          error={
            taken && wrong.email ? (
              <>
                {wrong.email}{" "}
                <button
                  type="button"
                  ref={signInButton}
                  className={styles.switch}
                  onClick={() => switchTo("login", "kept")}
                >
                  Sign in instead
                </button>
              </>
            ) : (
              wrong.email
            )
          }
        >
          <Input
            size="xl"
            block
            autoFocus={!switched && !register && !invite}
            ref={emailBox}
            type="email"
            value={email}
            readOnly={invite !== undefined}
            invalid={refused}
            aria-label="Your email"
            onChange={(e) => {
              setEmail(e.target.value);
              fix("email");
            }}
            placeholder="you@example.com"
            autoComplete="email"
            required
          />
        </Field>
        <div className={styles.passwordField}>
          <Field
            label="Password"
            error={wrong.password}
            note={register ? passwordNote(forgotOn) : undefined}
          >
            <PasswordRow>
              <Input
                size="xl"
                block
                ref={passwordBox}
                autoFocus={!switched && !register && invite !== undefined}
                type={show ? "text" : "password"}
                invalid={refused}
                aria-label="Your password"
                onChange={() => fix("password")}
                autoComplete={register ? "new-password" : "current-password"}
                required
              />
              {/*
               * A reveal rather than a second field. A typo here means asking
               * an admin of a project for a way back in, which is a person's
               * afternoon rather than a second field's.
               */}
              <RevealButton size="xl" shown={show} onToggle={() => setShow((v) => !v)} />
            </PasswordRow>
          </Field>
          {/* Always there, because /forgot says what to do when mail is off.
              It comes after the box in the page, so Tab reaches the password
              first, and sits on the label's line, next to what it is about. */}
          {!register && (
            <Link href="/forgot" className={styles.forgot}>
              Forgot password?
            </Link>
          )}
        </div>

        <Button size="xl" block type="submit" busy={busy}>
          {busy
            ? "One moment…"
            : invite
              ? register
                ? "Create account and join"
                : "Sign in and join"
              : register
                ? "Create account"
                : "Sign in"}
        </Button>
      </form>
    </AuthCard>
  );
}

function passwordNote(forgotOn: boolean) {
  return forgotOn
    ? `At least ${PASSWORD_MIN} characters. If you forget it, use Forgot password? on the sign-in page.`
    : `At least ${PASSWORD_MIN} characters. If you forget it, an admin of your project can make you a reset link.`;
}

/**
 * The shell every page outside the board shares: the mark, the name, what
 * Ushabti is, and one card. Sign in, sign up, forgot, an invite and a reset
 * link all wear it, so none of them declares this geometry again.
 *
 * The block hangs from a fixed height and grows down, so the brand stays put
 * from page to page and an error never moves what is above it.
 */
export function AuthCard({
  title,
  below,
  children,
}: {
  title?: string;
  /** The one line under the card: the other page, or the way back. */
  below?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <OutsideFrame>
      <OutsideBrand />
      <section className={`${outsideCard} ${styles.card}`}>
        {title && <h1 className={styles.h1}>{title}</h1>}
        {children}
      </section>
      {below && <div className={styles.below}>{below}</div>}
    </OutsideFrame>
  );
}
