import { describe, expect, it } from "vitest";
import { errorText } from "../error-text";
import { ApiError } from "../client";

describe("errorText", () => {
  it("says the error's own words", () => {
    expect(errorText(new Error("The task is gone."), "Could not save.")).toBe("The task is gone.");
    expect(errorText(new ApiError(409, "Somebody changed it."), "Could not save.")).toBe(
      "Somebody changed it.",
    );
  });

  it("says the fallback for an error with no words, or for something that is no error", () => {
    expect(errorText(new Error(""), "Could not save.")).toBe("Could not save.");
    expect(errorText("boom", "Could not save.")).toBe("Could not save.");
    expect(errorText(undefined, "Could not save.")).toBe("Could not save.");
  });
});
