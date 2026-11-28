import { afterEach, describe, expect, it } from "vitest";
import {
  DATE_WINDOWS,
  DEFAULT_TIME_ZONE,
  formatterFor,
  isDateWindow,
  isTimeZone,
  readTimeZone,
  todayIn,
  windowDays,
  zoneRefused,
  type DateWindow,
} from "../day";
import { matches } from "../filters";
import type { FilterRule, PropertyDTO, TaskDTO } from "../types";

/* 2026-09-21 is a Monday, and 2026-09-27 the Sunday that closes its week. */
const MONDAY = "2026-09-21";
const NONE: ReadonlySet<string> = new Set();
const SUNDAY = "2026-09-27";

describe("the day it is in a zone", () => {
  /*
   * The reason the zone is the project's and not the reader's: one instant is
   * two different days, so two people looking at one view would see two
   * boards if each read their own clock.
   */
  it("gives two days for one moment in two zones", () => {
    const moment = new Date("2026-09-21T23:00:00.000Z");
    expect(todayIn("UTC", moment)).toBe("2026-09-21");
    expect(todayIn("Pacific/Auckland", moment)).toBe("2026-09-22");
  });

  it("gives the day before in a zone behind", () => {
    const moment = new Date("2026-09-21T02:00:00.000Z");
    expect(todayIn("UTC", moment)).toBe("2026-09-21");
    expect(todayIn("America/Los_Angeles", moment)).toBe("2026-09-20");
  });

  it("writes the parts in one order, whatever the locale would say", () => {
    expect(todayIn("Europe/Berlin", new Date("2026-01-05T12:00:00.000Z"))).toBe("2026-01-05");
  });

  /*
   * The hour a zone skips when summer time starts. Berlin goes from 01:59 to
   * 03:00 on 2027-03-28, so 02:30 local never happens — and the day either
   * side of the hole is still the 28th. A day counted by adding an offset to
   * a clock would trip here; this one asks the formatter for the day itself.
   */
  it("keeps the day across an hour that does not exist", () => {
    expect(todayIn("Europe/Berlin", new Date("2027-03-27T22:59:00.000Z"))).toBe("2027-03-27");
    // 00:30 CET, before the jump.
    expect(todayIn("Europe/Berlin", new Date("2027-03-27T23:30:00.000Z"))).toBe("2027-03-28");
    // 01:30 CET, the last hour the old offset has.
    expect(todayIn("Europe/Berlin", new Date("2027-03-28T00:30:00.000Z"))).toBe("2027-03-28");
    // 03:30 CEST. The clock jumped over 02:30; the day did not move.
    expect(todayIn("Europe/Berlin", new Date("2027-03-28T01:30:00.000Z"))).toBe("2027-03-28");
  });

  /* Not every zone is a whole number of hours from UTC. Kathmandu is +5:45,
     so its day turns fifteen minutes off any hour. */
  it("counts a zone that is three quarters of an hour off the hour", () => {
    expect(todayIn("Asia/Kathmandu", new Date("2027-03-27T18:10:00.000Z"))).toBe("2027-03-27");
    expect(todayIn("Asia/Kathmandu", new Date("2027-03-27T18:20:00.000Z"))).toBe("2027-03-28");
  });
});

describe("the zone of a project", () => {
  it("knows a place and UTC", () => {
    expect(isTimeZone("Europe/Berlin")).toBe(true);
    expect(isTimeZone(DEFAULT_TIME_ZONE)).toBe(true);
  });

  /*
   * The names people actually type. `Intl.supportedValuesOf("timeZone")` is
   * CLDR's canonical set: it keeps `Asia/Calcutta` and `Europe/Kiev` and
   * leaves out the names those places are called now, along with `Etc/UTC`,
   * `GMT` and `UTC`. Asking the formatter — the thing that works the day out
   * — takes all of them, old and new alike.
   */
  it("takes the name a computer shows its owner, old spelling or new", () => {
    for (const name of [
      "Asia/Kolkata",
      "Asia/Calcutta",
      "Europe/Kyiv",
      "Europe/Kiev",
      "America/Argentina/Buenos_Aires",
      "Etc/UTC",
      "GMT",
    ]) {
      expect(isTimeZone(name)).toBe(true);
    }
  });

  /* A zone name is read without case, and the row keeps what was typed:
     rewriting somebody's spelling is a change nobody asked for. */
  it("reads a name without case and stores it as it was typed", () => {
    expect(isTimeZone("europe/berlin")).toBe(true);
    expect(readTimeZone("europe/berlin")).toBe("europe/berlin");
    expect(todayIn("europe/berlin", new Date("2026-01-05T12:00:00.000Z"))).toBe("2026-01-05");
  });

  it("does not know a name nobody has", () => {
    expect(isTimeZone("Europe/Atlantis")).toBe(false);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);
    expect(zoneRefused("Europe/Atlantis")).toContain("Europe/Atlantis");
  });

  /* Read afresh, never cleaned up: a board that cannot say which day it is
     draws nothing at all, so a name this runtime lost falls back. */
  it("falls back to UTC for anything it cannot read", () => {
    expect(readTimeZone("Europe/Berlin")).toBe("Europe/Berlin");
    expect(readTimeZone("Europe/Atlantis")).toBe(DEFAULT_TIME_ZONE);
    expect(readTimeZone(null)).toBe(DEFAULT_TIME_ZONE);
    expect(readTimeZone(7)).toBe(DEFAULT_TIME_ZONE);
  });
});

describe("the words a window is made of", () => {
  it("is a closed list", () => {
    expect(isDateWindow("this_week")).toBe(true);
    expect(isDateWindow("this_quarter")).toBe(false);
    expect(isDateWindow(null)).toBe(false);
  });

  it("answers every word on the list", () => {
    for (const word of DATE_WINDOWS) expect(windowDays(word, MONDAY)).not.toBeNull();
  });

  it("answers nothing for a day that is not one", () => {
    expect(windowDays("today", "not a day")).toBeNull();
    expect(windowDays("today", "2026-13-40")).toBeNull();
  });
});

describe("the days a window covers, from a Monday", () => {
  const days = (word: DateWindow) => windowDays(word, MONDAY);

  it("today and tomorrow are one day each", () => {
    expect(days("today")).toEqual({ from: "2026-09-21", to: "2026-09-21" });
    expect(days("tomorrow")).toEqual({ from: "2026-09-22", to: "2026-09-22" });
  });

  it("a week runs Monday to Sunday", () => {
    expect(days("this_week")).toEqual({ from: "2026-09-21", to: "2026-09-27" });
    expect(days("next_week")).toEqual({ from: "2026-09-28", to: "2026-10-04" });
  });

  it("the last days end today and the next days start today", () => {
    expect(days("last_7")).toEqual({ from: "2026-09-15", to: "2026-09-21" });
    expect(days("last_30")).toEqual({ from: "2026-08-23", to: "2026-09-21" });
    expect(days("next_7")).toEqual({ from: "2026-09-21", to: "2026-09-27" });
    expect(days("next_30")).toEqual({ from: "2026-09-21", to: "2026-10-20" });
  });

  it("overdue is before today and has no start", () => {
    expect(days("overdue")).toEqual({ from: null, to: "2026-09-20" });
  });
});

/*
 * The week starts on Monday, written out and never asked of a locale. A
 * Sunday is the end of the week it is in, not the start of the next one.
 */
describe("the days a window covers, from a Sunday", () => {
  it("keeps the Sunday in the week that started on Monday", () => {
    expect(windowDays("this_week", SUNDAY)).toEqual({ from: "2026-09-21", to: "2026-09-27" });
    expect(windowDays("next_week", SUNDAY)).toEqual({ from: "2026-09-28", to: "2026-10-04" });
  });

  it("steps over the turn of a month and a year", () => {
    expect(windowDays("this_week", "2027-01-01")).toEqual({
      from: "2026-12-28",
      to: "2027-01-03",
    });
    expect(windowDays("tomorrow", "2026-12-31")).toEqual({
      from: "2027-01-01",
      to: "2027-01-01",
    });
  });

  it("counts the extra day of a leap year", () => {
    expect(windowDays("tomorrow", "2028-02-28")).toEqual({
      from: "2028-02-29",
      to: "2028-02-29",
    });
  });
});

/* ------------------------------------------------------------------ */
/* The same answer wherever the process runs                           */
/* ------------------------------------------------------------------ */

const due: PropertyDTO = {
  id: "p-due",
  name: "Due",
  type: "date",
  position: "V",
  config: {},
  options: [],
};

function task(value: string): TaskDTO {
  return {
    id: "t",
    number: 1,
    key: "USH-1",
    title: "t",
    description: "",
    position: "V",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    archivedAt: null,
    values: { "p-due": value },
    checklistTotal: 0,
    checklistDone: 0,
    commentCount: 0,
    blockedBy: [],
    parts: null,
    parentId: null,
  };
}

describe("a window is read the same wherever the process runs", () => {
  const was = process.env.TZ;
  afterEach(() => {
    process.env.TZ = was;
  });

  /*
   * This is the fault the whole design exists to stop. The board is drawn on
   * the server and again in the browser, and the two machines are rarely in
   * one zone. Given the same day, the same rule has to keep the same cards.
   */
  it("keeps the same cards under four zones", () => {
    const rule: FilterRule = { propertyId: due.id, op: "within", text: "this_week" };
    for (const zone of ["UTC", "Pacific/Auckland", "America/Los_Angeles", "Asia/Kolkata"]) {
      process.env.TZ = zone;
      expect(matches(task("2026-09-27"), rule, due, MONDAY, null, NONE, "UTC")).toBe(true);
      expect(matches(task("2026-09-28"), rule, due, MONDAY, null, NONE, "UTC")).toBe(false);
      expect(matches(task("2026-09-20"), rule, due, MONDAY, null, NONE, "UTC")).toBe(false);
    }
  });
});

describe("the formatters behind the day", () => {
  it("are built once per zone and shape, and kept", () => {
    const shape = { year: "numeric", month: "2-digit" } as const;
    const berlin = formatterFor("en-GB", "Europe/Berlin", shape);
    expect(formatterFor("en-GB", "Europe/Berlin", { ...shape })).toBe(berlin);
    expect(formatterFor("en-GB", "Asia/Tokyo", shape)).not.toBe(berlin);
    expect(formatterFor("en-GB", "Europe/Berlin", { year: "numeric" })).not.toBe(berlin);
    expect(berlin.resolvedOptions().timeZone).toBe("Europe/Berlin");
  });

  it("keeps no zone nobody knows", () => {
    expect(() => formatterFor("en", "Mars/Olympus", {})).toThrow();
    expect(() => todayIn("Mars/Olympus")).toThrow();
  });

  /*
   * The kept formatter must answer what a fresh one did. Walk every half hour
   * across a spring and an autumn change and a new year, in zones that change
   * at different hours, by half hours, or not at all.
   */
  it("answers as a fresh formatter does across changes of clock and year", () => {
    /* One formatter of the test's own per zone, made apart from the kept one.
       Making one per half hour took over five seconds on CI. */
    const own = new Map<string, Intl.DateTimeFormat>();
    const fresh = (zone: string, at: Date) => {
      let format = own.get(zone);
      if (!format) {
        format = new Intl.DateTimeFormat("en-US-u-ca-gregory", {
          timeZone: zone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        });
        own.set(zone, format);
      }
      const parts = format.formatToParts(at);
      const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
      return `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}`;
    };
    const zones = [
      "UTC",
      "Europe/Berlin",
      "America/New_York",
      "Australia/Lord_Howe",
      "Pacific/Auckland",
      "Pacific/Kiritimati",
      "America/St_Johns",
    ];
    const spans = [
      ["2026-03-07T00:00:00Z", "2026-04-07T00:00:00Z"],
      ["2026-09-25T00:00:00Z", "2026-11-03T00:00:00Z"],
      ["2026-12-30T00:00:00Z", "2027-01-02T12:00:00Z"],
    ];
    let checked = 0;
    for (const zone of zones) {
      for (const [from, to] of spans) {
        for (let t = Date.parse(from); t <= Date.parse(to); t += 30 * 60_000) {
          const at = new Date(t);
          expect(todayIn(zone, at)).toBe(fresh(zone, at));
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(10_000);
    /* Years of fewer and of more than four digits, which read another way. */
    for (const zone of zones) {
      for (const at of ["0099-06-01T12:00:00Z", "+010000-06-01T12:00:00Z"]) {
        expect(todayIn(zone, new Date(at))).toBe(fresh(zone, new Date(at)));
      }
    }
    expect(todayIn("UTC", new Date("0099-06-01T12:00:00Z"))).toBe("0099-06-01");
    /* The new year arrives first in Kiritimati and last in New York. */
    const midnight = new Date("2026-12-31T23:30:00Z");
    expect(todayIn("Pacific/Kiritimati", midnight)).toBe("2027-01-01");
    expect(todayIn("America/New_York", midnight)).toBe("2026-12-31");
  });
});
