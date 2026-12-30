"use client";

import { useRef, useState } from "react";
import { RuleChips } from "@/components/board/RuleChips";
import { api } from "@/lib/client";
import type { LeaveSend } from "@/lib/leave";
import type { SourceShape } from "@/lib/lists-load";
import type { FilterRule, NamedTaskDTO } from "@/lib/types";

/**
 * The rules of one source of a list, as the board's own chips.
 *
 * The page carries only the tasks the rules point at, so a chip is named at
 * once. The picker searches every task of the project, and a list may gather
 * twenty projects, so those are read when a panel opens and not before. Each
 * open reads them again: a task made since is one the person may look for.
 */
export function SourceRules({
  shape,
  rules,
  onRules,
  owed,
}: {
  shape: SourceShape;
  rules: FilterRule[];
  onRules: (rules: FilterRule[]) => void;
  owed: (rules: FilterRule[]) => LeaveSend | null;
}) {
  const [read, setRead] = useState<NamedTaskDTO[] | null>(null);
  const [failed, setFailed] = useState(false);
  const reading = useRef(false);

  async function readTasks() {
    if (reading.current) return;
    reading.current = true;
    setFailed(false);
    try {
      const { tasks } = await api.get<{ tasks: NamedTaskDTO[] }>(
        `/api/projects/${shape.projectId}/tasks/names`,
      );
      setRead(tasks);
    } catch {
      setFailed(true);
    } finally {
      reading.current = false;
    }
  }

  return (
    <RuleChips
      bare
      properties={shape.properties}
      members={shape.members}
      former={shape.former}
      tasks={read ?? shape.ruleTasks}
      noTasks={
        read
          ? undefined
          : failed
            ? "Could not read the tasks. Close this and open it again."
            : "Reading the tasks…"
      }
      onOpen={() => void readTasks()}
      rules={rules}
      onRules={onRules}
      owed={owed}
    />
  );
}
