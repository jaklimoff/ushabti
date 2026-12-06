import { describe, expect, it, vi } from "vitest";
import { readUploadAsk } from "../attachments";
import { filtersTooBig, ME_KEY, readFilters, RULES_MAX, VALUES_MAX } from "../filters";
import { originOf } from "../origin";
import { NO_VALUE_KEY, type PropertyDTO } from "../types";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({}));

const { body, crossSite } = await import("../api");
const { coerceValue, tooMany, VALUE_LIST_MAX } = await import("../values");

const post = (text: string) =>
  new Request("http://localhost/api/x", { method: "POST", body: text });

describe("body", () => {
  it("answers 400 for anything that is not a plain object", async () => {
    for (const text of ["null", "3", '"words"', "[1,2]", "true"]) {
      await expect(body(post(text))).rejects.toMatchObject({
        status: 400,
        message: "The body must be a JSON object.",
      });
    }
  });

  it("still says when the body is not JSON at all", async () => {
    await expect(body(post("{"))).rejects.toMatchObject({ status: 400 });
  });

  it("hands an object through", async () => {
    expect(await body(post('{"a":1}'))).toEqual({ a: 1 });
  });
});

const at = (headers: Record<string, string>, method = "POST") =>
  new Request("http://localhost:3000/api/tasks/x", { method, headers });

describe("originOf", () => {
  it("takes the first of each comma-joined forwarded header, trimmed", () => {
    expect(
      originOf(
        at({
          "x-forwarded-host": " board.example.com , inner:3000",
          "x-forwarded-proto": "https, http",
        }),
      ),
    ).toBe("https://board.example.com");
  });

  it("refuses a forwarded proto that is not http or https", () => {
    for (const proto of ["javascript", "ftp", "file", "data"]) {
      expect(() =>
        originOf(at({ "x-forwarded-host": "board.example.com", "x-forwarded-proto": proto })),
      ).toThrow(expect.objectContaining({ status: 400 }));
    }
    expect(
      originOf(at({ "x-forwarded-host": "board.example.com", "x-forwarded-proto": "HTTPS" })),
    ).toBe("https://board.example.com");
  });

  it("refuses a forwarded host that is not a host", () => {
    for (const host of ["evil.example/path", "a@evil.example", "evil.example?x", "[bad"]) {
      expect(() =>
        originOf(at({ "x-forwarded-host": host, "x-forwarded-proto": "https" })),
      ).toThrow(expect.objectContaining({ status: 400 }));
    }
  });

  it("falls back to the host when the forwarded host is empty", () => {
    expect(originOf(at({ host: "board.example.com", "x-forwarded-host": " , x" }))).toBe(
      "http://board.example.com",
    );
  });
});

describe("crossSite", () => {
  it("reads a chained forwarded host as the first one", () => {
    expect(
      crossSite(
        at({
          "x-forwarded-host": "board.example.com, app:3000",
          origin: "https://board.example.com",
        }),
      ),
    ).toBe(false);
  });

  it("refuses a write whose own address cannot be read, and never throws", () => {
    const req = at({ "x-forwarded-host": "bad host", origin: "https://board.example.com" });
    expect(() => crossSite(req)).not.toThrow();
    expect(crossSite(req)).toBe(true);
  });
});

describe("readUploadAsk", () => {
  it("refuses a name that is empty once its control characters go", () => {
    const answer = readUploadAsk(
      { name: "\u0001\u0002", mime: "image/png", size: 10 },
      { maxBytes: 1000, mimes: ["image/png"] },
    );
    expect(answer).toEqual({ error: "A file needs a name." });
  });
});

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const prop = (id: string, type: PropertyDTO["type"], options: string[] = []) =>
  ({
    id,
    name: id,
    type,
    options: options.map((o, i) => ({ id: o, name: o, color: "gray", position: String(i) })),
  }) as unknown as PropertyDTO;

describe("readFilters caps", () => {
  const person = prop(ID(1), "person");
  const relation = prop(ID(2), "relation");
  const selects = Array.from({ length: RULES_MAX + 10 }, (_, i) =>
    prop(ID(100 + i), "select", [ID(900)]),
  );

  it("keeps at most RULES_MAX rules", () => {
    const rules = selects.map((p) => ({ propertyId: p.id, op: "is", values: [ID(900)] }));
    expect(readFilters({ rules }, selects).rules).toHaveLength(RULES_MAX);
    expect(filtersTooBig({ rules })).toMatch(/at most 50 rules/);
    expect(filtersTooBig({ rules: rules.slice(0, RULES_MAX) })).toBeNull();
  });

  it("keeps at most VALUES_MAX values a rule", () => {
    const values = Array.from({ length: VALUES_MAX + 50 }, (_, i) => ID(1000 + i));
    const rule = { propertyId: person.id, op: "is", values };
    const [read] = readFilters({ rules: [rule] }, [person]).rules;
    expect(read.values).toHaveLength(VALUES_MAX);
    expect(filtersTooBig({ rules: [rule] })).toMatch(/at most 200 values/);
  });

  it("keeps only ids and the type's own words where there is no list", () => {
    const junk = ["x".repeat(5000), "hello", ID(5)];
    const [p] = readFilters(
      { rules: [{ propertyId: person.id, op: "is", values: [...junk, NO_VALUE_KEY, ME_KEY] }] },
      [person],
    ).rules;
    expect(p.values).toEqual([ID(5), NO_VALUE_KEY, ME_KEY]);
    const [r] = readFilters(
      { rules: [{ propertyId: relation.id, op: "is", values: [...junk, NO_VALUE_KEY, ME_KEY] }] },
      [relation],
    ).rules;
    expect(r.values).toEqual([ID(5), NO_VALUE_KEY]);
  });
});

describe("value lists", () => {
  it("refuse more than VALUE_LIST_MAX entries", () => {
    expect(() => tooMany({ name: "Tags" }, new Array(VALUE_LIST_MAX).fill("a"))).not.toThrow();
    expect(() => tooMany({ name: "Tags" }, new Array(VALUE_LIST_MAX + 1).fill("a"))).toThrow(
      /Tags holds at most 200 entries/,
    );
  });

  it("refuse a long link value before reading one entry of it", async () => {
    const prop = { id: "p", name: "Pull requests", type: "link" } as Parameters<
      typeof coerceValue
    >[0];
    // Not one entry is a link, so a list that was read would fail on the first.
    await expect(coerceValue(prop, new Array(VALUE_LIST_MAX + 1).fill(7))).rejects.toMatchObject({
      status: 400,
      message: "Pull requests holds at most 200 entries.",
    });
  });
});
