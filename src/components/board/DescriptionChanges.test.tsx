import { describe, expect, it } from "vitest";
import { putBackQuestion } from "./DescriptionChanges";

describe("The put-back question", () => {
  const reis = { id: "u2", name: "Reis" };
  const tail = "What is there now stays in the history.";

  it("counts what goes and what comes back on the newest edit", () => {
    expect(putBackQuestion({ gone: 2, added: 5 }, true, reis, "u1")).toBe(
      `Put the description back as it was before this edit? The 5 lines Reis added go, and the 2 lines come back. ${tail}`,
    );
  });

  it("says everything written since goes when later edits exist", () => {
    expect(putBackQuestion({ gone: 2, added: 5 }, false, reis, "u1")).toBe(
      `Put the description back as it was before this edit? Everything written since goes too. ${tail}`,
    );
  });

  it("speaks to the person about their own edit", () => {
    expect(putBackQuestion({ gone: 0, added: 1 }, true, reis, "u2")).toBe(
      `Put the description back as it was before this edit? The 1 line you added goes. ${tail}`,
    );
  });
});
