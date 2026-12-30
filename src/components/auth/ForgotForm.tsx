"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { api } from "@/lib/client";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Form";
import { FORGOT_OFF, FORGOT_SENT } from "@/lib/reset-link";
import { AuthCard, emailWrong } from "./AuthForm";
import styles from "./AuthForm.module.css";
import { errorText } from "@/lib/error-text";

/** The guide's section on `node scripts/reset-password.mjs`. */
export const FROM_THE_SERVER = "https://ushabti.dev/guides/people/#from-the-server";

/**
 * One field, and one answer for every email. The answer is fixed here and not
 * read from the route, so no word on this screen can change with the account.
 * Off, the page says who can make a link instead, and draws no field.
 */
export function ForgotForm({ on }: { on: boolean }) {
  const [email, setEmail] = useState("");
  const emailBox = useRef<HTMLInputElement>(null);
  const [wrong, setWrong] = useState<string | undefined>();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found = emailWrong(email);
    setWrong(found);
    setError(null);
    if (found) {
      emailBox.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await api.post("/api/auth/forgot", { email });
      setSent(true);
    } catch (err) {
      setError(errorText(err, "Something went wrong."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCard title="Forgot password" below={<Link href="/login">Back to sign in</Link>}>
      {!on && (
        <>
          <p className={styles.tagline}>{FORGOT_OFF}</p>
          {/* Not part of FORGOT_OFF, which the route answers too: an API
              caller has no command line to be pointed at. */}
          <p className={styles.tagline}>
            Do you run this server? You can{" "}
            <a className={styles.inline} href={FROM_THE_SERVER} target="_blank" rel="noreferrer">
              make a link from its command line
            </a>
            .
          </p>
        </>
      )}

      {on && sent && (
        <p className={styles.notice} role="status">
          {FORGOT_SENT}
        </p>
      )}

      {on && !sent && (
        <>
          <p className={styles.tagline}>
            Type the email of your account, and we email it a link to set a new password.
          </p>
          {error && (
            <div className={styles.error} role="alert">
              {error}
            </div>
          )}
          <form className={styles.form} onSubmit={submit} noValidate>
            <Field label="Email" error={wrong}>
              <Input
                size="xl"
                block
                autoFocus
                ref={emailBox}
                type="email"
                value={email}
                aria-label="Your email"
                onChange={(e) => {
                  setEmail(e.target.value);
                  setWrong(undefined);
                }}
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
            </Field>

            <Button size="xl" block type="submit" busy={busy}>
              {busy ? "One moment…" : "Email me a link"}
            </Button>
          </form>
        </>
      )}
    </AuthCard>
  );
}
