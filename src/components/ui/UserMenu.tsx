"use client";

import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import { Avatar } from "./Avatar";
import { Chevron } from "./Marks";
import { Toasts, useToasts } from "./Toasts";
import { useDismiss } from "./useDismiss";
import styles from "./UserMenu.module.css";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  color: string;
  emoji: string | null;
};

export function UserMenu({ user, extra }: { user: SessionUser; extra?: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const ref = useDismiss<HTMLDivElement>(() => setOpen(false), open);
  /* The menu says its own failure: it sits on pages that keep no toasts. */
  const { toasts, notify } = useToasts();
  const [leaving, setLeaving] = useState(false);

  async function signOut() {
    if (leaving) return;
    setLeaving(true);
    try {
      await api.post("/api/auth/logout");
    } catch {
      setLeaving(false);
      notify("Could not sign out. You are still signed in.");
      return;
    }
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className={styles.wrap} ref={ref}>
      <button
        className={styles.button}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar name={user.name} color={user.color} emoji={user.emoji} size={20} />
        <span className={styles.name} data-testid="user-name">
          {user.name}
        </span>
        <Chevron className={styles.caret} />
      </button>
      {open && (
        <div className={styles.menu} role="menu">
          <div className={styles.email}>{user.email}</div>
          {extra}
          <Link
            className={styles.item}
            role="menuitem"
            href="/account"
            aria-current={pathname === "/account" ? "page" : undefined}
            onClick={() => setOpen(false)}
          >
            Account
          </Link>
          <div className={styles.rule} />
          <button
            className={styles.item}
            role="menuitem"
            data-testid="sign-out"
            disabled={leaving}
            onClick={() => void signOut()}
          >
            Sign out
          </button>
        </div>
      )}
      <Toasts toasts={toasts} />
    </div>
  );
}
