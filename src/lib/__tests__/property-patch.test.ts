import { describe, expect, test } from "vitest";
import { patchedProperty } from "@/lib/property-patch";
import type { PropertyDTO } from "@/lib/types";

const checkbox = {
  id: "p1",
  name: "Done",
  type: "checkbox",
  position: "a",
  options: [],
  config: { icon: "star", color: "#111111", reverseName: "Old" },
} as unknown as PropertyDTO;

describe("patchedProperty", () => {
  test("keeps every config key of one patch", () => {
    const next = patchedProperty(checkbox, {
      icon: "flag" as never,
      color: "#222222",
      reverseName: "Blocks",
    });
    expect(next.config).toEqual({ icon: "flag", color: "#222222", reverseName: "Blocks" });
  });

  test("a cadence and a dated flag in one patch both land", () => {
    const next = patchedProperty(
      { ...checkbox, config: { cadence: { length: 7 } } } as unknown as PropertyDTO,
      { dated: true, cadence: { length: 14 } },
    );
    expect(next.config).toMatchObject({ dated: true, cadence: { length: 14 } });
  });

  test("a rule and a name keep the keys around them", () => {
    const next = patchedProperty(checkbox, { name: "Shipped", when: null, color: null });
    expect(next.name).toBe("Shipped");
    expect(next.config).toEqual({ icon: "star", color: null, reverseName: "Old" });
  });

  test("a patch of nothing leaves the property as it was", () => {
    expect(patchedProperty(checkbox, {})).toEqual(checkbox);
    expect(patchedProperty(checkbox, {}).config).toBe(checkbox.config);
  });
});
