"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "@/lib/client";
import { headerFileLines } from "@/lib/gateway";
import { tokenAgo, tokenExpiry } from "@/lib/token-dates";
import type { PersonalTokenDTO } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { CopyField } from "@/components/ui/CopyField";
import { Field, Input, Label, Select } from "@/components/ui/Form";
import {
  Card,
  EmptyState,
  Foot,
  FootNote,
  Note,
  ReadFailed,
  Section,
} from "@/components/ui/Layout";
import type { Toast } from "@/components/ui/Toasts";
import { TokenRow } from "@/components/ui/TokenRow";
import styles from "./account.module.css";
import { errorText } from "@/lib/error-text";

const EXPIRIES = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "never", label: "Never" },
];

/**
 * Tokens a script uses to act as you. The secret is shown once, right after
 * it is made, and only its digest is kept.
 */
export function PersonalTokens({
  notify,
  revoked = 0,
  gateway = [],
}: {
  notify: (text: string, kind?: Toast["kind"]) => void;
  /** Goes up each time the page revoked every token, so the list is read again. */
  revoked?: number;
  /** The header names a gateway in front of the board asks for. */
  gateway?: readonly string[];
}) {
  const [tokens, setTokens] = useState<PersonalTokenDTO[] | null>(null);
  /* When the list was read, so every row of one answer counts from the same
     moment and a render never reads the clock. */
  const [now, setNow] = useState(0);
  const [name, setName] = useState("");
  const [expiresIn, setExpiresIn] = useState("90");
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  const [made, setMade] = useState<{ id: string; secret: string } | null>(null);

  /* Whether the last read of the list failed. A failed read is said as one,
     never drawn as "no tokens yet". */
  const [failed, setFailed] = useState(false);

  /* Never throws: a failed read is said beside the list, not as a failure of
     the make or the revoke that came before it. */
  const load = useCallback(async () => {
    try {
      const res = await api.get<{ tokens: PersonalTokenDTO[] }>("/api/auth/tokens");
      setTokens(res.tokens);
      setNow(Date.now());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void api
      .get<{ tokens: PersonalTokenDTO[] }>("/api/auth/tokens")
      .then((res) => {
        if (!alive) return;
        setTokens(res.tokens);
        setNow(Date.now());
        setFailed(false);
        // A secret just made is dead too once every token is revoked.
        if (revoked > 0) setMade(null);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [revoked]);

  async function create() {
    if (busy) return;
    const trimmed = name.trim();
    /* The button is never dead while the box is empty: a press says what is
       missing, under the box, and puts the cursor there. */
    if (!trimmed) {
      setNameError("Name the token, so you know what to revoke later.");
      nameBox.current?.focus();
      return;
    }
    setBusy(true);
    let res: { token: PersonalTokenDTO; secret: string };
    try {
      res = await api.post<{ token: PersonalTokenDTO; secret: string }>("/api/auth/tokens", {
        name: trimmed,
        days: expiresIn === "never" ? null : Number(expiresIn),
      });
    } catch (err) {
      notify(errorText(err, "Could not make the token."));
      setBusy(false);
      return;
    }
    /* The token is made. It goes on the list from the answer, newest first as
       the list reads, so its secret is on screen even if the read after it
       fails: the secret is never shown again. */
    const token = res.token;
    setName("");
    setMade({ id: token.id, secret: res.secret });
    setTokens((current) => [token, ...(current ?? []).filter((t) => t.id !== token.id)]);
    setNow(Date.now());
    await load();
    setBusy(false);
  }

  async function revoke(token: PersonalTokenDTO) {
    try {
      await api.del(`/api/auth/tokens/${token.id}`);
    } catch (err) {
      notify(errorText(err, "Could not revoke the token."));
      return;
    }
    if (made?.id === token.id) setMade(null);
    setTokens((current) => current && current.filter((t) => t.id !== token.id));
    await load();
  }

  return (
    <Section title="Personal tokens">
      <Card>
        {tokens && tokens.length > 0 && (
          <div className={styles.tokens}>
            {tokens.map((token) => (
              <PersonalTokenRow
                key={token.id}
                token={token}
                now={now}
                secret={made?.id === token.id ? made.secret : undefined}
                onRevoke={() => void revoke(token)}
                gateway={gateway}
              />
            ))}
          </div>
        )}
        {failed && <ReadFailed retry={() => void load()}>Could not read your tokens.</ReadFailed>}
        {tokens?.length === 0 && !failed && (
          <EmptyState title="No personal tokens yet.">
            Make one below for a script or an agent that should act as you.
          </EmptyState>
        )}
        <Foot>
          <form
            className={styles.tokenForm}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <div className={styles.tokenName}>
              <Field label="Token name" error={nameError}>
                <Input
                  ref={nameBox}
                  block
                  aria-label="Token name"
                  placeholder="e.g. CI release script"
                  value={name}
                  maxLength={80}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameError(null);
                  }}
                />
              </Field>
            </div>
            <Field label="Expires after">
              <Select
                aria-label="Expires after"
                value={expiresIn}
                onChange={setExpiresIn}
                options={EXPIRIES}
              />
            </Field>
            {/* An empty label above the button, so it sits on the line of the
                boxes and not on the line of their labels. */}
            <div className={styles.tokenGo}>
              <Label aria-hidden="true">&nbsp;</Label>
              <Button type="submit" busy={busy}>
                {busy ? "Making…" : "Make token"}
              </Button>
            </div>
          </form>
          <FootNote>
            <Note>
              A script or an agent with a token acts as you, on every project you are in. Everything
              it does is signed with your name. It cannot add people, agents or tokens.
            </Note>
          </FootNote>
        </Foot>
      </Card>
    </Section>
  );
}

function PersonalTokenRow({
  token,
  now,
  secret,
  onRevoke,
  gateway,
}: {
  token: PersonalTokenDTO;
  now: number;
  /** Only on the row just made, and only until the page is left. */
  secret?: string;
  onRevoke: () => void;
  gateway: readonly string[];
}) {
  const shown = useRef<HTMLDivElement>(null);

  /* A keyboard lands on Copy, the one thing to do next. */
  useEffect(() => {
    if (secret) shown.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [secret]);

  const ends = tokenExpiry(token.expiresAt, now);
  // The board knows its own address, so the recipe says it. Read through a
  // store so the server render stays empty, as Connect in Settings does.
  const origin = useSyncExternalStore(
    subscribeNothing,
    () => window.location.origin,
    () => "",
  );
  const host = useSyncExternalStore(
    subscribeNothing,
    () => window.location.hostname,
    () => "",
  );
  /* Behind a gateway a script needs its headers file as well, so the recipe
     makes one; the rest of the screen stays as it is. */
  const headers = gateway.length > 0 ? `${headerFileLines(host, gateway)}\n` : "";

  return (
    <TokenRow
      name={token.name}
      prefix={token.prefix}
      testId="personal-token-row"
      fresh={Boolean(secret)}
      question={`Revoke the token “${token.name}”? Whatever uses it stops working within one request.`}
      onRevoke={onRevoke}
      meta={
        <>
          made {tokenAgo(token.createdAt, now)} ·{" "}
          <span className={ends.soon ? styles.tokenSoon : undefined}>{ends.text}</span> ·{" "}
          {token.lastUsedAt ? `last used ${tokenAgo(token.lastUsedAt, now)}` : "never used"}
        </>
      }
    >
      {secret && (
        <div ref={shown} className={styles.secret} data-testid="personal-secret">
          <CopyField value={secret} label="the token" loud />
          <Label className={styles.secretHead}>Use it</Label>
          <CopyField
            value={`${headers}export USHABTI_URL=${origin}\nexport USHABTI_TOKEN=${secret}`}
            label="the environment"
          />
          <span className={styles.secretSay}>
            Or send it in a header: <code>Authorization: Bearer {"<token>"}</code>
          </span>
          <span className={styles.secretNote}>
            Copy it now. It is not shown again; a lost one is revoked and made anew.
          </span>
        </div>
      )}
    </TokenRow>
  );
}

/** window.location never changes under us, so there is nothing to subscribe to. */
function subscribeNothing() {
  return () => {};
}
