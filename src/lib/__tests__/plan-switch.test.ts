import { describe, expect, it } from "vitest";
import { offQuestion } from "../plan-switch";

const sprint = { id: "p-s", name: "Sprint", options: [{}, {}] as never[] };

describe("offQuestion", () => {
  it("names what stays in real numbers", () => {
    const views = [
      { groupById: "p-status", filters: { rules: [{ propertyId: "p-s" }] } },
      { groupById: null, filters: { rules: [{ propertyId: "p-s" }] } },
      { groupById: "p-status", filters: { rules: [] } },
    ] as never[];
    expect(offQuestion("sprint", sprint, 2, views)).toBe(
      "Turn sprints off? Nothing is deleted: Sprint keeps its 2 sprints, 2 tasks keep their sprint, and 2 views stay.",
    );
  });

  it("says one as one, and none as none", () => {
    const release = { id: "p-r", name: "Release", options: [{}] as never[] };
    const views = [{ groupById: "p-r", filters: { rules: [] } }] as never[];
    expect(offQuestion("release", release, 0, views)).toBe(
      "Turn releases off? Nothing is deleted: Release keeps its 1 release, no task holds a release, and 1 view stays.",
    );
  });

  it("names no task number until the count is known", () => {
    expect(offQuestion("sprint", sprint, null, [])).toBe(
      "Turn sprints off? Nothing is deleted: Sprint keeps its 2 sprints, and 0 views stay.",
    );
  });

  it("names the count it is given, not a preview's", () => {
    const release = { id: "p-r", name: "Release", options: [{}] as never[] };
    expect(offQuestion("release", release, 10, [])).toBe(
      "Turn releases off? Nothing is deleted: Release keeps its 1 release, 10 tasks keep their release, and 0 views stay.",
    );
  });
});
