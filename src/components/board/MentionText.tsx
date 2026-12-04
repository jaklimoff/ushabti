"use client";

import { useEffect } from "react";
import { facePaint } from "@/lib/colors";
import {
  copyMentionsAsWritten,
  faceOf,
  LEFT_TIP,
  mentionPieces,
  type MentionPeople,
} from "@/lib/mention-chips";

/**
 * A line of words with every `@Name` of a member drawn as a chip: a card
 * title, a list row and the panel title while its editor loads.
 * `mentionPieces()` decides; this only draws.
 */
export function MentionText({ text, people }: { text: string; people: MentionPeople | null }) {
  useEffect(copyMentionsAsWritten, []);
  const pieces = mentionPieces(text, people);
  if (pieces.length <= 1 && typeof pieces[0] !== "object") return <>{text}</>;
  return (
    <>
      {pieces.map((p, i) =>
        typeof p === "string" ? (
          p
        ) : (
          <span
            key={i}
            data-mention={p.id}
            data-tone={p.tone}
            data-written={p.written}
            title={p.tone === "former" ? LEFT_TIP : p.name}
            style={{ ["--mention-c" as string]: p.color }}
          >
            <span data-mention-face="" aria-hidden style={facePaint(p.color, Boolean(p.emoji))}>
              {faceOf(p)}
            </span>
            {p.name}
          </span>
        ),
      )}
    </>
  );
}
