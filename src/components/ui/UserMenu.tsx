"use client";

import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import { Avatar } from "./Avatar";
import { Chevron } from "./Marks";
import { Toasts, useToasts } from "./Toasts";
import { useMenu } from "./useMenu";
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
  const { trigger, menu, wrap, close, walk } = useMenu(open, setOpen);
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
    <div className={styles.wrap} ref={wrap}>
      <button
        ref={trigger}
        className={styles.button}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Avatar name={user.name} color={user.color} emoji={user.emoji} size={20} />
        <span className={styles.name} data-testid="user-name">
          {user.name}
        </span>
        <Chevron className={styles.caret} />
      </button>
      {open && (
        <div ref={menu} className={styles.menu} role="menu" aria-label="Account" onKeyDown={walk}>
          {/* A menu holds only items, separators and groups, so the address
              names the group it heads instead of standing in it as text. */}
          <div className={styles.group} role="group" aria-label={user.email}>
            <div className={styles.email} aria-hidden="true">
              {user.email}
            </div>
            {extra}
            <Link
              className={styles.item}
              role="menuitem"
              href="/account"
              tabIndex={-1}
              aria-current={pathname === "/account" ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              Account
            </Link>
          </div>
          <div className={styles.rule} role="separator" />
          <button
            className={styles.item}
            role="menuitem"
            data-testid="sign-out"
            tabIndex={-1}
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
