"use client";

import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { api } from "@/lib/client";
import { isPhone, notPhone, subscribePhone } from "@/lib/phone";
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

/** A page of the project, which the board hands the menu for a phone. */
export type ProjectLink = { href: string; label: string; title: string };

/**
 * The project's own ways off the board. A phone's bar has no room for them, so
 * from 560 px down they move here, above the account's part and under the
 * project's name, so Settings is not read as the person's settings.
 */
export type MenuProject = { name: string; links: ProjectLink[] };

export function UserMenu({ user, project }: { user: SessionUser; project?: MenuProject }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const { trigger, menu, wrap, close, walk } = useMenu(open, setOpen);
  /* The menu says its own failure: it sits on pages that keep no toasts. */
  const { toasts, notify } = useToasts();
  const [leaving, setLeaving] = useState(false);
  /* Drawn only on a phone, and not hidden by CSS: the menu walks every item
     in it and gives the first the focus, whether it is seen or not. */
  const phone = useSyncExternalStore(subscribePhone, isPhone, notPhone);
  const links = phone ? (project?.links ?? []) : [];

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
        data-testid="user-menu"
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
          {links.length > 0 && project && (
            <>
              <div className={styles.group} role="group" aria-label={project.name}>
                <div className={styles.email} aria-hidden="true">
                  {project.name}
                </div>
                {links.map((link) => (
                  <Link
                    key={link.href}
                    className={styles.item}
                    role="menuitem"
                    href={link.href}
                    tabIndex={-1}
                    onClick={() => setOpen(false)}
                  >
                    {link.label}
                  </Link>
                ))}
              </div>
              <div className={styles.rule} role="separator" />
            </>
          )}
          {/* A menu holds only items, separators and groups, so the address
              names the group it heads instead of standing in it as text. */}
          <div className={styles.group} role="group" aria-label={user.email}>
            <div className={styles.email} aria-hidden="true">
              {user.email}
            </div>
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
