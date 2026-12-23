"use client";

import { useRef, useState } from "react";
import { useBoard } from "@/components/board/store";
import { api } from "@/lib/client";
import { ruleAsked } from "@/lib/when";
import type { PropertyDTO, When } from "@/lib/types";

/**
 * The one way a page writes when a property shows.
 *
 * The Properties page ticks options and the types grid ticks a type, and
 * both are this: a rule that hides
 * values on tasks asks first, with the count, and the write drops them. The
 * count is the server's, because archived tasks lose theirs too. An answer
 * that lands after another write is dropped.
 *
 * It holds one question at a time, whichever property asked it, so a grid of
 * many properties asks in one place.
 */
export function useWhenWrites() {
  const { patchProperty, notify } = useBoard();
  const [asking, setAsking] = useState<{
    propertyId: string;
    when: When | null;
    question: string;
  } | null>(null);
  const asked = useRef(0);
  /* The rule a count is out for. A second press lands on it, not on the rule
     the board still draws, so two quick presses both count. */
  const counting = useRef<{ propertyId: string; when: When | null } | null>(null);

  /** The rule a press builds on, while one is out or asked about; else undefined. */
  function intended(propertyId: string): When | null | undefined {
    const out = counting.current ?? asking;
    return out?.propertyId === propertyId ? out.when : undefined;
  }

  /* A write that shows more and hides nothing goes without a count. */
  function save(property: PropertyDTO, when: When | null) {
    asked.current++;
    counting.current = null;
    setAsking(null);
    void patchProperty(property.id, { when });
  }

  /* Even no rule at all can hide: it may let a rule elsewhere out of a
     circle. So everything else is counted first. */
  async function write(property: PropertyDTO, when: When | null) {
    const mine = ++asked.current;
    counting.current = { propertyId: property.id, when };
    setAsking(null);
    try {
      const drops = await api.get<{ tasks: number; names: string[] }>(
        `/api/properties/${property.id}/count?when=${encodeURIComponent(JSON.stringify(when))}`,
      );
      if (asked.current !== mine) return;
      counting.current = null;
      if (drops.tasks === 0) return void patchProperty(property.id, { when });
      setAsking({ propertyId: property.id, when, question: `${ruleAsked(drops)}.` });
    } catch {
      if (asked.current !== mine) return;
      counting.current = null;
      notify("Could not count the values the rule hides.");
    }
  }

  function confirm() {
    if (!asking) return;
    const { propertyId, when } = asking;
    asked.current++;
    counting.current = null;
    setAsking(null);
    void patchProperty(propertyId, { when });
  }

  function cancel() {
    asked.current++;
    counting.current = null;
    setAsking(null);
  }

  return { asking, intended, save, write, confirm, cancel };
}

/** The writes of one property's rule. */
export function useWhenWrite(property: PropertyDTO) {
  const writes = useWhenWrites();
  const rule = property.config.when ?? null;

  /* Tick or untick one option of a select. */
  function toggle(select: PropertyDTO, id: string, on: boolean) {
    const out = writes.intended(property.id);
    const base = out === undefined ? rule : out;
    const ticked = base && base.propertyId === select.id ? base.optionIds : [];
    const next = on ? [...ticked.filter((t) => t !== id), id] : ticked.filter((t) => t !== id);
    const when = next.length ? { propertyId: select.id, optionIds: next } : null;
    /* One more option under the same rule shows more and hides nothing, but
       only on top of the rule the board holds: on top of one still being
       counted, it is counted with it. */
    if (on && out === undefined && rule?.propertyId === select.id) {
      return writes.save(property, when);
    }
    return write(when);
  }

  function write(when: When | null) {
    return writes.write(property, when);
  }

  return {
    rule,
    asking: writes.asking,
    toggle,
    write,
    confirm: writes.confirm,
    cancel: writes.cancel,
  };
}
