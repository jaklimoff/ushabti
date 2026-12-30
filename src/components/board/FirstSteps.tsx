"use client";

import Link from "next/link";
import { Button, ButtonPageLink } from "@/components/ui/Button";
import { firstSteps } from "@/lib/first-steps";
import { canManage } from "@/lib/roles";
import { NEW_TASK } from "./keys";
import { useBoard } from "./store";
import styles from "./board.module.css";

/**
 * How to start, on a board view that is new. It names the one idea the
 * columns are built on, and the three ways on from an empty board.
 */
export function FirstSteps() {
  const { data, groupProperty } = useBoard();
  const where = firstSteps(data);
  if (!where) return null;
  const settings = `/p/${data.project.id}/settings`;
  return (
    <div
      className={
        where === "desk" ? `${styles.firstHint} ${styles.firstHintDesk}` : styles.firstHint
      }
    >
      <div className={styles.firstHintInner} data-testid="first-steps">
        Each column is an option of <b>{groupProperty?.name ?? "Status"}</b>. Every field on a task
        is yours to change in <Link href={`${settings}/properties`}>Settings</Link>.
        <div className={styles.firstHintSteps}>
          <Button variant="text" onClick={() => window.dispatchEvent(new Event(NEW_TASK))}>
            Add a task
          </Button>
          {canManage(data.project.role) && (
            <>
              <ButtonPageLink variant="text" href={`${settings}/people`}>
                Invite a teammate
              </ButtonPageLink>
              <ButtonPageLink variant="text" href={`${settings}/people#agents`}>
                Connect an agent
              </ButtonPageLink>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
