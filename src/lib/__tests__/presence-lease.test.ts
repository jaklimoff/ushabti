import { describe, expect, test } from "vitest";
import { withoutLease } from "@/lib/presence";
import type { MemberDTO } from "@/lib/types";

const agent = (listeningAt: string | null, name = "Reis"): MemberDTO => ({
  id: "a",
  name,
  email: null,
  color: "#8b6cd9",
  emoji: null,
  role: "member",
  kind: "agent",
  listeningAt,
});

describe("withoutLease", () => {
  test("takes the lease off", () => {
    expect(withoutLease(null, [agent("2026-12-12T10:00:00.000Z")])).toEqual([agent(null)]);
  });

  test("a moved lease hands back the members it was given", () => {
    const before = withoutLease(null, [agent("2026-12-12T10:00:00.000Z")]);
    expect(withoutLease(before, [agent("2026-12-12T10:00:25.000Z")])).toBe(before);
  });

  test("a rename is a new answer", () => {
    const before = withoutLease(null, [agent("2026-12-12T10:00:00.000Z")]);
    const after = withoutLease(before, [agent("2026-12-12T10:00:25.000Z", "Reis the builder")]);
    expect(after).not.toBe(before);
    expect(after[0].name).toBe("Reis the builder");
  });
});
