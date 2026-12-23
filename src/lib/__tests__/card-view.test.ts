import type { RowRanks } from "../row-order";
import { describe, expect, it } from "vitest";
import {
  buildCard,
  buildOne,
  drawOrder,
  buildPane,
  buildRow,
  cardAccent,
  cardStripe,
  cardItems,
  cardOrder,
  defaultCardView,
  mainBoardGroupById,
  ownCardView,
  PANE_LINES,
  PANE_ROOM,
  previewTasks,
  readCardView,
  sampleParent,
  setCardMode,
  setCardPlace,
  keepKeys,
  taskKeys,
  viewOf,
} from "../card-view";
import { listColumns } from "../list-view";
import type { CardChip, CardItem } from "../card-view";
import { PROPERTY_TYPES, type MemberDTO, type PropertyDTO, type TaskDTO } from "../types";

const STATUS: PropertyDTO = {
  id: "p-status",
  name: "Status",
  type: "select",
  position: "V",
  config: {},
  options: [
    {
      id: "o-todo",
      name: "Todo",
      color: "#9aa0aa",
      icon: null,
      position: "V",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
    {
      id: "o-done",
      name: "Done",
      color: "#4f8a5b",
      icon: null,
      position: "k",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
  ],
};

const PRIORITY: PropertyDTO = {
  id: "p-prio",
  name: "Priority",
  type: "select",
  position: "k",
  config: {},
  options: [
    {
      id: "o-urgent",
      name: "Urgent",
      color: "#e0574d",
      icon: null,
      position: "V",
      startAt: null,
      targetAt: null,
      shippedAt: null,
      note: null,
    },
  ],
};

const ASSIGNEE: PropertyDTO = {
  id: "p-who",
  name: "Assignee",
  type: "person",
  position: "s",
  config: {},
  options: [],
};

const DUE: PropertyDTO = {
  id: "p-due",
  name: "Due",
  type: "date",
  position: "u",
  config: {},
  options: [],
};

const PROPERTIES = [STATUS, PRIORITY, ASSIGNEE, DUE];

const ADA: MemberDTO = {
  id: "m-ada",
  name: "Ada Lovelace",
  email: "ada@example.com",
  color: "#6d5bd0",
  emoji: null,
  role: "owner",
  kind: "human",
  listeningAt: null,
};

function task(values: TaskDTO["values"] = {}, over: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id: "t1",
    number: 1,
    key: "USH-1",
    title: "Something to do",
    description: "The long version of it.",
    position: "V",
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    archivedAt: null,
    values,
    checklistTotal: 0,
    checklistDone: 0,
    commentCount: 0,
    blockedBy: [],
    parts: null,
    parentId: null,
    ...over,
  };
}

/** The whole card, resolved and joined to its properties. */
function items(saved: unknown, groupById: string | null = "p-status") {
  return cardItems(readCardView(saved, PROPERTIES, groupById), PROPERTIES);
}

function placeOf(saved: unknown, id: string, groupById: string | null = "p-status") {
  return items(saved, groupById).find((i) => i.id === id)?.place;
}

describe("the default card", () => {
  it("draws the card the board drew before this page existed", () => {
    const view = defaultCardView(PROPERTIES, "p-status");
    /* The columns already say the status, so the card never did. */
    expect(view.rows["p-status"].place).toBe("off");
    /* The first select that is not the columns leads with its colour. */
    expect(view.rows["p-prio"]).toEqual({ place: "headerL", mode: "colour" });
    expect(view.rows["p-who"]).toEqual({ place: "headerR", mode: "avatar" });
    expect(view.rows["p-due"].place).toBe("footerL");
    expect(view.rows._title).toEqual({ place: "title", mode: "fixed" });
    expect(view.rows._desc.place).toBe("off");
  });

  it("puts the lead colour before the key, so the square opens the row", () => {
    const card = buildCard(items(null), task({ "p-prio": "o-urgent" }), [ADA]);
    expect(card.headerL.map((c) => c.tip)).toEqual(["Priority · Urgent", "Task ID · USH-1"]);
  });

  it("takes the first select in the order of the properties as the lead", () => {
    const second: PropertyDTO = { ...PRIORITY, id: "p-size", name: "Size" };
    expect(defaultCardView([STATUS, second, PRIORITY], "p-status").rows["p-size"]).toEqual({
      place: "headerL",
      mode: "colour",
    });
  });

  it("shows a multi-select as dot and word, and leaves an arranged one as it was", () => {
    const labels: PropertyDTO = {
      id: "p-labels",
      name: "Labels",
      type: "multi_select",
      position: "z",
      config: {},
      options: [],
    };
    const all = [STATUS, PRIORITY, labels];
    expect(defaultCardView(all, "p-status").rows["p-labels"]).toEqual({
      place: "headerR",
      mode: "both",
    });
    const arranged = { rows: { "p-labels": { place: "headerR", mode: "colour" } } };
    expect(readCardView(arranged, all, "p-status").rows["p-labels"].mode).toBe("colour");
  });

  it("keeps a property that an older project took off the card off it", () => {
    const hidden = { ...DUE, config: { showOnCard: false } };
    const view = defaultCardView([STATUS, PRIORITY, hidden], "p-status");
    expect(view.rows["p-due"].place).toBe("off");
  });
});

describe("reading a saved card view", () => {
  it("throws away a row that names a property nobody can see any more", () => {
    const saved = {
      rows: {
        "p-gone": { place: "edge", mode: "colour" },
        _key: { place: "footerR", mode: "text" },
      },
    };
    const view = readCardView(saved, PROPERTIES, "p-status");
    expect(view.rows["p-gone"]).toBeUndefined();
    /* And what the row was holding is free again. */
    expect(Object.values(view.rows).filter((row) => row.place === "edge")).toHaveLength(0);
  });

  it("gives a property nobody has placed the home its kind belongs to", () => {
    const saved = { rows: { _title: { place: "title", mode: "fixed" } } };
    expect(placeOf(saved, "p-who")).toBe("headerR");
    expect(placeOf(saved, "p-due")).toBe("footerL");
  });

  it("never lets the title move or come off", () => {
    const saved = { rows: { _title: { place: "off", mode: "text" } } };
    const title = items(saved).find((i) => i.id === "_title");
    expect(title).toMatchObject({ place: "title", mode: "fixed", fixed: true });
  });

  it("hands the edge to one row only", () => {
    const saved = {
      rows: {
        "p-prio": { place: "edge", mode: "colour" },
        "p-who": { place: "edge", mode: "avatar" },
      },
    };
    const view = readCardView(saved, PROPERTIES, "p-status");
    expect(view.rows["p-prio"].place).toBe("edge");
    expect(view.rows["p-who"].place).not.toBe("edge");
  });

  it("keeps the edge off a row with no colours of its own", () => {
    const saved = { rows: { "p-due": { place: "edge", mode: "text" } } };
    expect(placeOf(saved, "p-due")).toBe("footerL");
  });

  it("swaps a mode the row cannot read for one it can", () => {
    const saved = { rows: { "p-due": { place: "footerR", mode: "avatar" } } };
    const due = items(saved).find((i) => i.id === "p-due");
    expect(due).toMatchObject({ place: "footerR", mode: "text" });
  });

  it("falls back to the default when the saved value is not a card view", () => {
    expect(readCardView(null, PROPERTIES, "p-status")).toEqual(
      defaultCardView(PROPERTIES, "p-status"),
    );
    expect(readCardView({ order: "no" }, PROPERTIES, null).rows._title).toBeDefined();
  });
});

describe("a view's own card view", () => {
  const project = { rows: { "p-due": { place: "headerR", mode: "text" } } };

  it("draws the project's while the view has none, and follows a change to it", () => {
    expect(readCardView(null, PROPERTIES, "p-status", project).rows["p-due"].place).toBe("headerR");
    const changed = { rows: { "p-due": { place: "off", mode: "text" } } };
    expect(readCardView(null, PROPERTIES, "p-status", changed).rows["p-due"].place).toBe("off");
  });

  it("draws its copy once it has one, whatever the project says", () => {
    const copy = { rows: { "p-due": { place: "footerR", mode: "text" } } };
    expect(readCardView(copy, PROPERTIES, "p-status", project).rows["p-due"].place).toBe("footerR");
  });

  it("reads a copy that is not a card view as no copy at all", () => {
    expect(readCardView({ order: [] }, PROPERTIES, "p-status", project).rows["p-due"].place).toBe(
      "headerR",
    );
    expect(ownCardView({ order: [] }, PROPERTIES)).toBeNull();
    expect(ownCardView(null, PROPERTIES)).toBeNull();
  });

  it("can put the grouping property on a list, because the copy says so", () => {
    const copy = { rows: { "p-status": { place: "footerL", mode: "text" } } };
    const view = ownCardView(copy, PROPERTIES)!;
    expect(view.rows["p-status"].place).toBe("footerL");
    expect(listColumns(cardItems(view, PROPERTIES)).map((c) => c.id)).toContain("p-status");
    /* The project's default leaves it off, because the columns say it. */
    expect(readCardView(null, PROPERTIES, "p-status").rows["p-status"].place).toBe("off");
  });
});

describe("a view that follows the project's card", () => {
  /* The project's card as it comes back from the project: never arranged,
     so the main board's columns, Status, are off it. */
  const project = readCardView(null, PROPERTIES, "p-status");
  const follow = (follower: { kind: string; groupById: string | null }, own: unknown = null) =>
    readCardView(own, PROPERTIES, "p-status", project, follower);

  it("puts the main board's columns on a list, at the home of their kind", () => {
    const view = follow({ kind: "list", groupById: "p-status" });
    expect(view.rows["p-status"]).toEqual({ place: "footerL", mode: "both" });
    expect(listColumns(cardItems(view, PROPERTIES)).map((c) => c.id)).toContain("p-status");
  });

  it("asks the main board, not the list's own grouping, which a list never reads", () => {
    const view = follow({ kind: "list", groupById: "p-prio" });
    expect(view.rows["p-status"].place).toBe("footerL");
    expect(view.rows["p-prio"]).toEqual(project.rows["p-prio"]);
  });

  it("takes a second board's own columns off its cards", () => {
    expect(project.rows["p-prio"].place).not.toBe("off");
    const view = follow({ kind: "board", groupById: "p-prio" });
    expect(view.rows["p-prio"].place).toBe("off");
    expect(view.rows["p-prio"].mode).toBe(project.rows["p-prio"].mode);
    // The main board's columns stay as the project's card has them.
    expect(view.rows["p-status"]).toEqual(project.rows["p-status"]);
  });

  it("changes nothing for a view with a copy of its own", () => {
    const copy = {
      rows: {
        "p-prio": { place: "headerR", mode: "text" },
        "p-status": { place: "off", mode: "both" },
      },
    };
    expect(follow({ kind: "board", groupById: "p-prio" }, copy).rows["p-prio"].place).toBe(
      "headerR",
    );
    expect(follow({ kind: "list", groupById: "p-status" }, copy).rows["p-status"].place).toBe(
      "off",
    );
  });

  it("leaves the project's own card alone, which is what Settings arranges", () => {
    expect(readCardView(null, PROPERTIES, "p-status", project).rows["p-status"].place).toBe("off");
  });

  it("is the card a first change copies, so the copy keeps what the view drew", () => {
    const drawn = follow({ kind: "board", groupById: "p-prio" });
    const copy = setCardPlace(viewOf(cardItems(drawn, PROPERTIES)), "p-due", "headerR");
    const own = ownCardView(copy, PROPERTIES)!;
    expect(own.rows["p-prio"].place).toBe("off");
    expect(own.rows["p-due"].place).toBe("headerR");
  });
});

describe("the order of the rows", () => {
  it("is the order of the properties, with the task's own parts fixed around them", () => {
    expect(items(null).map((i) => i.id)).toEqual([
      "_key",
      "_title",
      "_desc",
      "_parent",
      "p-status",
      "p-prio",
      "p-who",
      "p-due",
      "_checklist",
      "_parts",
      "_comments",
      "_created",
      "_updated",
    ]);
    expect(cardOrder(PROPERTIES)).toEqual(items(null).map((i) => i.id));
  });

  it("puts two chips in one place in the order of the properties", () => {
    const saved = {
      rows: {
        "p-prio": { place: "footerL", mode: "text" },
        "p-due": { place: "footerL", mode: "text" },
      },
    };
    const values = task({ "p-prio": "o-urgent", "p-due": "2026-08-29" });
    const tips = (properties: PropertyDTO[]) =>
      buildCard(
        cardItems(readCardView(saved, properties, null), properties),
        values,
        [],
      ).footerL.map((c) => c.tip);

    expect(tips([PRIORITY, DUE])).toEqual(["Priority · Urgent", "Due · Aug 29"]);
    /* A drag in Settings is the one thing that moves them. */
    expect(tips([DUE, PRIORITY])).toEqual(["Due · Aug 29", "Priority · Urgent"]);
  });

  it("opens a place with a square of colour, keyed off the mode", () => {
    const saved = (prio: string, who: string) => ({
      rows: {
        _key: { place: "footerL", mode: "text" },
        "p-prio": { place: "footerL", mode: prio },
        "p-who": { place: "footerL", mode: who },
        "p-due": { place: "footerL", mode: "text" },
      },
    });
    const values = task({ "p-prio": "o-urgent", "p-who": "m-ada", "p-due": "2026-08-29" });
    const tips = (view: unknown) => buildCard(items(view), values, [ADA]).footerL.map((c) => c.tip);

    /* A square comes first. A face follows the order, after the key. */
    expect(tips(saved("colour", "avatar"))).toEqual([
      "Priority · Urgent",
      "Task ID · USH-1",
      "Assignee · Ada Lovelace",
      "Due · Aug 29",
    ]);
    /* The same property with words is back in its order. */
    expect(tips(saved("text", "avatar"))).toEqual([
      "Task ID · USH-1",
      "Priority · Urgent",
      "Assignee · Ada Lovelace",
      "Due · Aug 29",
    ]);
    /* A face carries no words and still sits where the order puts it. */
    expect(tips(saved("text", "avatar"))).toEqual(tips(saved("text", "text")));
    expect(tips(saved("text", "text"))).toEqual([
      "Task ID · USH-1",
      "Priority · Urgent",
      "Assignee · Ada Lovelace",
      "Due · Aug 29",
    ]);
  });

  it("lets the order alone decide once somebody moves the key", () => {
    const saved = {
      rows: {
        _key: { place: "footerL", mode: "text" },
        "p-prio": { place: "footerL", mode: "colour" },
        "p-who": { place: "footerL", mode: "avatar" },
      },
    };
    const values = task({ "p-prio": "o-urgent", "p-who": "m-ada" });
    const tips = (ranks: RowRanks) =>
      buildCard(cardItems(readCardView(saved, PROPERTIES, "p-status"), PROPERTIES, ranks), values, [
        ADA,
      ]).footerL.map((c) => c.tip);

    /* Another part moved leaves the square where it was. */
    expect(tips({ _parent: "1" })).toEqual([
      "Priority · Urgent",
      "Task ID · USH-1",
      "Assignee · Ada Lovelace",
    ]);
    /* The key holds a rank, so it stands where it was put, before the square. */
    expect(tips({ _key: "1" })).toEqual([
      "Task ID · USH-1",
      "Priority · Urgent",
      "Assignee · Ada Lovelace",
    ]);
    /* Or after the face. */
    expect(tips({ _key: "t" })).toEqual([
      "Priority · Urgent",
      "Assignee · Ada Lovelace",
      "Task ID · USH-1",
    ]);
  });

  it("draws a face on the left of the header after the key, and a square before it", () => {
    const saved = {
      rows: {
        _key: { place: "headerL", mode: "text" },
        "p-prio": { place: "headerL", mode: "colour" },
        "p-who": { place: "headerL", mode: "avatar" },
      },
    };
    const card = buildCard(items(saved), task({ "p-prio": "o-urgent", "p-who": "m-ada" }), [ADA]);
    expect(card.headerL.map((c) => c.item)).toEqual(["p-prio", "_key", "p-who"]);
    /* Still no words: only the order changed. */
    expect(card.headerL[2]).toMatchObject({ text: null, tip: "Assignee · Ada Lovelace" });
  });

  it("does not read an order an older release saved, and does not write one", () => {
    const saved = {
      order: ["_comments", "p-due", "p-prio", "_title", "_key"],
      rows: {
        "p-prio": { place: "footerL", mode: "text" },
        "p-due": { place: "footerL", mode: "text" },
      },
    };
    const view = readCardView(saved, PROPERTIES, "p-status");
    expect(view).not.toHaveProperty("order");
    expect(cardItems(view, PROPERTIES).map((i) => i.id)).toEqual(cardOrder(PROPERTIES));
    /* The rows it saved still hold. */
    expect(view.rows["p-due"].place).toBe("footerL");
  });
});

describe("clicking a row", () => {
  const view = defaultCardView(PROPERTIES, "p-status");

  it("takes the edge off whoever had it", () => {
    const first = setCardPlace(view, "p-prio", "edge");
    const second = setCardPlace(first, "p-who", "edge");
    expect(second.rows["p-prio"].place).toBe("off");
    expect(second.rows["p-who"].place).toBe("edge");
  });

  it("moves a row off the edge when it is asked for words", () => {
    const edged = readCardView(setCardPlace(view, "p-prio", "edge"), PROPERTIES, "p-status");
    expect(edged.rows["p-prio"].mode).toBe("colour");
    const worded = setCardMode(edged, "p-prio", "both");
    expect(worded.rows["p-prio"]).toEqual({ place: "headerL", mode: "both" });
  });

  it("survives a round trip through the rows on screen", () => {
    expect(viewOf(cardItems(view, PROPERTIES))).toEqual(view);
  });
});

describe("drawing a card", () => {
  const saved = {
    rows: {
      "p-prio": { place: "edge", mode: "colour" },
      _key: { place: "headerL", mode: "text" },
      _title: { place: "title", mode: "fixed" },
      _desc: { place: "body", mode: "one" },
      "p-who": { place: "headerR", mode: "avatar" },
      "p-due": { place: "footerL", mode: "boxed" },
      _checklist: { place: "footerR", mode: "bar" },
      _comments: { place: "footerR", mode: "text" },
    },
  };

  const resolved = items(saved);

  it("puts every part where the row says", () => {
    const card = buildCard(
      resolved,
      task(
        { "p-prio": "o-urgent", "p-who": "m-ada", "p-due": "2026-08-29" },
        { checklistTotal: 4, checklistDone: 1, commentCount: 2 },
      ),
      [ADA],
    );

    expect(card.edge).toBe("#e0574d");
    expect(card.headerL.map((c) => c.text)).toEqual(["USH-1"]);
    expect(card.headerR[0].person?.name).toBe("Ada Lovelace");
    expect(card.body).toEqual({ text: "The long version of it.", lines: 1 });
    expect(card.footerL[0]).toMatchObject({ text: "Aug 29", boxed: true });
    expect(card.footerR[0].bar).toEqual({ done: 1, total: 4 });
    expect(card.footerR[1]).toMatchObject({ text: "2", bubble: true });
  });

  it("draws one row alone, as the card editor's chips do", () => {
    const due = resolved.find((i) => i.id === "p-due")!;
    const one = buildOne(resolved, due, task({ "p-due": "2026-08-29" }), [ADA]);
    expect(one.footerL.map((c) => c.item)).toEqual(["p-due"]);
    expect(one.headerL).toHaveLength(0);
    expect(one.body).toBeNull();

    // A row off the card draws in whatever place it is handed.
    const moved = buildOne(
      resolved,
      { ...due, place: "headerR", mode: "text" },
      task({ "p-due": "2026-08-29" }),
      [ADA],
    );
    expect(moved.headerR).toMatchObject([{ item: "p-due", boxed: false }]);
  });

  it("orders a place as the card does, a square of colour first", () => {
    const order = drawOrder(resolved).map((i) => i.id);
    expect(order.indexOf("p-prio")).toBeLessThan(order.indexOf("_key"));
    /* A face is no square, so it follows the order, after the key. */
    expect(order.indexOf("p-who")).toBeGreaterThan(order.indexOf("_key"));
  });

  it("draws only what the task holds", () => {
    const card = buildCard(resolved, task(), [ADA]);
    expect(card.edge).toBeNull();
    expect(card.headerR).toHaveLength(0);
    expect(card.footerL).toHaveLength(0);
    /* No checklist and no comments, so the footer is not there at all. */
    expect(card.footerR).toHaveLength(0);
  });

  it("gives a multi-select one part per value", () => {
    const labels: PropertyDTO = {
      id: "p-labels",
      name: "Labels",
      type: "multi_select",
      position: "z",
      config: {},
      options: [
        {
          id: "l-bug",
          name: "bug",
          color: "#e0574d",
          icon: null,
          position: "V",
          startAt: null,
          targetAt: null,
          shippedAt: null,
          note: null,
        },
        {
          id: "l-ux",
          name: "ux",
          color: "#c2557a",
          icon: null,
          position: "k",
          startAt: null,
          targetAt: null,
          shippedAt: null,
          note: null,
        },
      ],
    };
    const list = cardItems(
      readCardView({ rows: { "p-labels": { place: "footerL", mode: "both" } } }, [labels], null),
      [labels],
    );
    const card = buildCard(list, task({ "p-labels": ["l-bug", "l-ux"] }), []);
    expect(card.footerL.map((c) => c.text)).toEqual(["bug", "ux"]);
  });

  it("paints the colour behind the name when the row is filled", () => {
    const filled = items({
      rows: { "p-prio": { place: "footerL", mode: "fill" } },
    });
    const [chip] = buildCard(filled, task({ "p-prio": "o-urgent" }), []).footerL;
    expect(chip).toMatchObject({ text: "Urgent", fill: "#e0574d", boxed: false });
    /* The colour is behind the words, not beside them. */
    expect(chip.swatch).toBeNull();
  });

  it("takes the panel colour from a filled row too", () => {
    const filled = items({
      rows: { "p-prio": { place: "footerL", mode: "fill" } },
    });
    expect(cardAccent(filled, task({ "p-prio": "o-urgent" }), [])).toBe("#e0574d");
  });

  it("shows a checkbox by its name, and only when it is on", () => {
    const done: PropertyDTO = {
      id: "p-done",
      name: "Blocked",
      type: "checkbox",
      position: "z",
      config: {},
      options: [],
    };
    const list = cardItems(readCardView(null, [done], null), [done]);
    expect(buildCard(list, task({ "p-done": true }), []).footerL[0].text).toBe("Blocked");
    expect(buildCard(list, task({ "p-done": false }), []).footerL).toHaveLength(0);
  });

  describe("a checkbox in Icon mode", () => {
    const blocked = (icon: unknown): PropertyDTO => ({
      id: "p-blocked",
      name: "Blocked",
      type: "checkbox",
      position: "z",
      config: { icon: icon as string | null },
      options: [],
    });
    const view = {
      rows: {
        _key: { place: "footerL", mode: "text" },
        "p-blocked": { place: "footerL", mode: "icon" },
      },
    };
    const iconList = (icon: unknown) =>
      cardItems(readCardView(view, [blocked(icon)], null), [blocked(icon)]);

    it("draws its icon and no words, and is named on hover", () => {
      const chips = buildCard(iconList("Flag"), task({ "p-blocked": true }), []).footerL;
      const chip = chips.find((c) => c.item === "p-blocked")!;
      expect(chip.icon).toBe("Flag");
      expect(chip.text).toBeNull();
      expect(chip.tip).toBe("Blocked");
    });

    it("draws CheckSquare when nobody picked an icon, or the name left the list", () => {
      for (const icon of [undefined, null, "NotAnIcon"]) {
        const chip = buildCard(iconList(icon), task({ "p-blocked": true }), []).footerL.find(
          (c) => c.item === "p-blocked",
        )!;
        expect(chip.icon).toBe("CheckSquare");
      }
    });

    it("draws nothing for an unticked box, in every mode", () => {
      for (const mode of ["text", "boxed", "icon"]) {
        const v = { rows: { "p-blocked": { place: "footerL", mode } } };
        const list = cardItems(readCardView(v, [blocked("Flag")], null), [blocked("Flag")]);
        expect(
          buildCard(list, task({ "p-blocked": false }), []).footerL.filter(
            (c) => c.item === "p-blocked",
          ),
        ).toHaveLength(0);
      }
    });

    it("follows the order after the key, as a colour square does not", () => {
      const chips = buildCard(iconList("Flag"), task({ "p-blocked": true }), []).footerL;
      expect(chips.map((c) => c.item)).toEqual(["_key", "p-blocked"]);
    });

    it("wears the checkbox's colour, and the ink of words with none or a bad one", () => {
      const coloured = (color: unknown): PropertyDTO => ({
        ...blocked("Flag"),
        config: { icon: "Flag", color: color as string | null },
      });
      const drawn = (color: unknown) =>
        buildCard(
          cardItems(readCardView(view, [coloured(color)], null), [coloured(color)]),
          task({ "p-blocked": true }),
          [],
        ).footerL.find((c) => c.item === "p-blocked")!;
      expect(drawn("#e0574d").swatch).toEqual({ color: "#e0574d", round: false });
      for (const color of [undefined, null, "red"]) expect(drawn(color).swatch).toBeNull();
    });

    it("keeps the icon in a list cell", () => {
      const row = buildRow(iconList("Flag"), task({ "p-blocked": true }), []);
      expect(row.cells["p-blocked"][0].icon).toBe("Flag");
      expect(row.cells["p-blocked"][0].text).toBeNull();
    });
  });
});

describe("the preview", () => {
  it("draws a stand-in only while the project has no tasks", () => {
    const made = previewTasks([], PROPERTIES, [ADA], "USH");
    expect(made).toHaveLength(1);
    expect(made[0].values["p-status"]).toBe("o-todo");

    const real = [task({ "p-prio": "o-urgent" }, { id: "a" }), task({}, { id: "b" })];
    expect(previewTasks(real, PROPERTIES, [ADA], "USH").map((t) => t.id)).toEqual(["a", "b"]);
  });
});

describe("the colour a panel takes from a card", () => {
  const edged = items({
    rows: {
      "p-status": { place: "edge", mode: "colour" },
      "p-prio": { place: "headerL", mode: "colour" },
      _key: { place: "headerL", mode: "text" },
      _title: { place: "title", mode: "fixed" },
      "p-who": { place: "headerR", mode: "avatar" },
    },
  });

  it("is the stripe the card draws, whatever else has a colour", () => {
    expect(cardAccent(edged, task({ "p-status": "o-done", "p-prio": "o-urgent" }), [])).toBe(
      "#4f8a5b",
    );
  });

  it("names the value the stripe wears, for a timeline row", () => {
    expect(cardStripe(edged, task({ "p-status": "o-done" }), [])).toEqual({
      color: "#4f8a5b",
      word: "Done",
    });
    expect(cardStripe(items(null), task({ "p-who": "m-ada" }), [ADA])?.word).toBe(ADA.name);
    expect(cardStripe(edged, task(), [])).toBeNull();
  });

  it("is nothing when the task holds no value for the stripe", () => {
    expect(cardAccent(edged, task({ "p-prio": "o-urgent" }), [])).toBeNull();
  });

  it("falls back to the first colour on a card with no stripe", () => {
    const plain = items(null);
    expect(cardAccent(plain, task({ "p-prio": "o-urgent", "p-who": "m-ada" }), [ADA])).toBe(
      "#e0574d",
    );
    expect(cardAccent(plain, task({ "p-who": "m-ada" }), [ADA])).toBe("#6d5bd0");
    expect(cardAccent(plain, task(), [ADA])).toBeNull();
  });

  it("takes the first colour the card draws, a square before a face in its place", () => {
    // Assignee comes first in Settings, but a square opens its place.
    const faceFirst = [STATUS, { ...ASSIGNEE, position: "0" }, PRIORITY];
    const card = cardItems(
      readCardView(
        {
          rows: {
            "p-who": { place: "headerL", mode: "avatar" },
            "p-prio": { place: "headerL", mode: "colour" },
            _title: { place: "title", mode: "fixed" },
          },
        },
        faceFirst,
        "p-status",
      ),
      faceFirst,
    );
    const both = task({ "p-prio": "o-urgent", "p-who": "m-ada" });
    expect(buildCard(card, both, [ADA]).headerL.map((c) => c.item)).toEqual([
      "p-prio",
      "_key",
      "p-who",
    ]);
    expect(cardStripe(card, both, [ADA])).toEqual({ color: "#e0574d", word: "Urgent" });
  });

  it("reads the places as the card is read: the head before the foot", () => {
    const card = items({
      rows: {
        "p-prio": { place: "footerL", mode: "colour" },
        "p-who": { place: "headerL", mode: "avatar" },
        _title: { place: "title", mode: "fixed" },
      },
    });
    expect(cardAccent(card, task({ "p-prio": "o-urgent", "p-who": "m-ada" }), [ADA])).toBe(
      "#6d5bd0",
    );
  });

  it("takes no colour from a row that reads as words", () => {
    const words = items({
      rows: {
        "p-prio": { place: "headerL", mode: "text" },
        _title: { place: "title", mode: "fixed" },
      },
    });
    expect(cardAccent(words, task({ "p-prio": "o-urgent" }), [])).toBeNull();
  });
});

describe("a long Text value", () => {
  const NOTE: PropertyDTO = {
    id: "p-note",
    name: "Note",
    type: "text",
    position: "w",
    config: {},
    options: [],
  };
  const withNote = [...PROPERTIES, NOTE];
  const card = cardItems(
    readCardView(
      {
        rows: {
          "p-note": { place: "footerL", mode: "text" },
          _title: { place: "title", mode: "fixed" },
        },
      },
      withNote,
      "p-status",
    ),
    withNote,
  );
  const chipOf = (value: string) =>
    buildCard(card, task({ "p-note": value }), []).footerL.find((c) => c.item === "p-note")!;

  it("is cut with a mark, and its tooltip holds all of it", () => {
    const long = "The import reads every sub-issue and keeps its order on the board";
    const chip = chipOf(long);
    expect(chip.text).toBe(`${long.slice(0, 40).trimEnd()}…`);
    expect(chip.tip).toBe(`Note · ${long}`);
  });

  it("is drawn whole when it fits", () => {
    expect(chipOf("Short").text).toBe("Short");
    expect(chipOf("x".repeat(40)).text).toBe("x".repeat(40));
  });
});

describe("the parent a part names", () => {
  const PARENT = { id: "t-epic", key: "USH-40", title: "Import a project from GitHub" };
  const part = (over: Partial<TaskDTO> = {}) => task({}, { parentId: "t-epic", ...over });

  it("sits in the body by default, as plain words", () => {
    expect(defaultCardView(PROPERTIES, "p-status").rows._parent).toEqual({
      place: "body",
      mode: "text",
    });
  });

  it("sits in the body on a card view saved before it existed", () => {
    const older = { rows: { _checklist: { place: "footerR", mode: "bar" } } };
    expect(readCardView(older, PROPERTIES, "p-status").rows._parent).toEqual({
      place: "body",
      mode: "text",
    });
  });

  it("comes right after the description, before every property", () => {
    const order = cardOrder(PROPERTIES);
    expect(order.indexOf("_parent")).toBe(order.indexOf("_desc") + 1);
  });

  it("draws the parent's key and title under the title", () => {
    const card = buildCard(items(null), part(), [ADA], [], "UTC", undefined, PARENT);
    expect(card.bodyChips).toHaveLength(1);
    expect(card.bodyChips[0]).toMatchObject({
      item: "_parent",
      parent: PARENT,
      tip: "Parent · USH-40 Import a project from GitHub",
    });
  });

  it("draws nothing for a task with no parent", () => {
    const card = buildCard(items(null), task(), [ADA], [], "UTC", undefined, PARENT);
    expect(card.bodyChips).toHaveLength(0);
  });

  it("draws nothing for a parent the board does not carry", () => {
    const card = buildCard(items(null), part(), [ADA], [], "UTC", undefined, null);
    expect(card.bodyChips).toHaveLength(0);
  });

  it("can be moved or taken off", () => {
    const moved = { rows: { _parent: { place: "footerR", mode: "boxed" } } };
    const card = buildCard(items(moved), part(), [ADA], [], "UTC", undefined, PARENT);
    expect(card.footerR.map((c) => c.item)).toEqual(["_parent"]);
    expect(card.footerR[0].boxed).toBe(true);
    const off = { rows: { _parent: { place: "off", mode: "text" } } };
    const gone = buildCard(items(off), part(), [ADA], [], "UTC", undefined, PARENT);
    expect([...gone.bodyChips, ...gone.footerR, ...gone.footerL]).toHaveLength(0);
  });

  it("is a column of the list, right after the title", () => {
    const resolved = items(null);
    const ids = listColumns(resolved).map((c) => c.id);
    expect(ids.indexOf("_parent")).toBe(ids.indexOf("_title") + 1);
    const row = buildRow(resolved, part(), [ADA], [], "UTC", undefined, PARENT);
    expect(row.cells._parent.map((c) => c.parent)).toEqual([PARENT]);
  });
});

describe("how many parts are done", () => {
  it("sits in the footer by default, as a bar", () => {
    expect(defaultCardView(PROPERTIES, "p-status").rows._parts).toEqual({
      place: "footerL",
      mode: "bar",
    });
  });

  it("shows at its default place on a card view saved before it existed", () => {
    const older = { rows: { _checklist: { place: "footerR", mode: "bar" } } };
    expect(readCardView(older, PROPERTIES, "p-status").rows._parts).toEqual({
      place: "footerL",
      mode: "bar",
    });
  });

  it("can be moved, read as a count, or taken off", () => {
    const moved = { rows: { _parts: { place: "headerR", mode: "text" } } };
    expect(readCardView(moved, PROPERTIES, "p-status").rows._parts).toEqual({
      place: "headerR",
      mode: "text",
    });
    const off = { rows: { _parts: { place: "off", mode: "bar" } } };
    const card = buildCard(items(off), task({}, { parts: { done: 3, total: 5 } }), [ADA]);
    expect(card.footerL).toHaveLength(0);
  });

  it("draws 3/5 and a bar on a card", () => {
    const card = buildCard(items(null), task({}, { parts: { done: 3, total: 5 } }), [ADA]);
    expect(card.footerL).toHaveLength(1);
    expect(card.footerL[0]).toMatchObject({
      text: "3/5",
      tip: "Children · 3/5",
      bar: { done: 3, total: 5 },
    });
  });

  it("draws the count with no bar as a count", () => {
    const saved = { rows: { _parts: { place: "footerL", mode: "text" } } };
    const card = buildCard(items(saved), task({}, { parts: { done: 3, total: 5 } }), [ADA]);
    expect(card.footerL[0]).toMatchObject({ text: "3/5", bar: null });
  });

  it("draws nothing for a task with no parts", () => {
    const card = buildCard(items(null), task(), [ADA]);
    expect(card.footerL).toHaveLength(0);
  });

  it("is a column of the list, and reads there as it does on the card", () => {
    const resolved = items(null);
    expect(listColumns(resolved).map((c) => c.id)).toContain("_parts");
    const row = buildRow(resolved, task({}, { parts: { done: 3, total: 5 } }), [ADA]);
    expect(row.cells._parts.map((c) => c.text)).toEqual(["3/5"]);
  });

  it("is on the task the preview draws when the project has none", () => {
    expect(previewTasks([], PROPERTIES, [ADA], "USH")[0].parts).toEqual({ done: 3, total: 5 });
  });

  it("brings a parent into the preview", () => {
    const real = [
      task({}, { id: "a" }),
      task({}, { id: "b" }),
      task({}, { id: "c" }),
      task({}, { id: "p", parts: { done: 1, total: 2 } }),
    ];
    expect(previewTasks(real, PROPERTIES, [ADA], "USH").map((t) => t.id)).toContain("p");
  });

  it("keeps a parent in the preview when three tasks carry more values", () => {
    const full = { x: "1", y: "2", z: "3" };
    const real = [
      task(full, { id: "a" }),
      task(full, { id: "b" }),
      task(full, { id: "c" }),
      task({ x: "1" }, { id: "p", parts: { done: 1, total: 2 } }),
    ];
    const ids = previewTasks(real, PROPERTIES, [ADA], "USH").map((t) => t.id);
    expect(ids).toHaveLength(3);
    expect(ids).toContain("p");
  });
});

describe("a task laid out as a row", () => {
  it("keeps each row's chips under the row they came from", () => {
    /* A card merges every row of a place into one strip. A table has a cell
       for each, so the two cannot share `buildCard`. */
    const slots = buildRow(items(null), task({ "p-prio": "o-urgent", "p-who": ADA.id }), [ADA]);
    expect(slots.cells["p-prio"].map((c) => c.text)).toEqual(["Urgent"]);
    expect(slots.cells["p-who"][0].person?.name).toBe("Ada Lovelace");
    /* Empty is empty, exactly as on a card. */
    expect(slots.cells["p-due"]).toEqual([]);
  });

  it("gives a colour-only chip its name back", () => {
    /* On a card the title above carries the meaning and room is scarce. A
       column's heading names the property, never the value, so a row of bare
       squares under PRIORITY says only that the task has one. */
    const card = buildCard(items(null), task({ "p-prio": "o-urgent" }), [ADA]);
    expect(card.headerL.find((c) => c.tip.startsWith("Priority"))?.text).toBe(null);

    const row = buildRow(items(null), task({ "p-prio": "o-urgent" }), [ADA]);
    expect(row.cells["p-prio"][0].text).toBe("Urgent");
  });

  it("puts a name beside a face", () => {
    /* Two initials under ASSIGNEE name nobody to a newcomer. */
    const card = buildCard(items(null), task({ "p-who": ADA.id }), [ADA]);
    expect(card.headerR.find((c) => c.tip.startsWith("Assignee"))?.text).toBe(null);

    const row = buildRow(items(null), task({ "p-who": ADA.id }), [ADA]);
    expect(row.cells["p-who"][0]).toMatchObject({ text: "Ada Lovelace" });
    expect(row.cells["p-who"][0].person?.name).toBe("Ada Lovelace");
  });

  it("wears the same stripe the card wears, and only when the card wears one", () => {
    expect(buildRow(items(null), task({ "p-prio": "o-urgent" }), [ADA]).edge).toBe(null);

    const edged = {
      rows: { "p-prio": { place: "edge", mode: "colour" } },
    };
    const slots = buildRow(items(edged), task({ "p-prio": "o-urgent" }), [ADA]);
    expect(slots.edge).toBe("#e0574d");
    /* The stripe is not also a cell. */
    expect(slots.cells["p-prio"]).toBeUndefined();
  });

  it("puts the description beside the title, not in a column of its own", () => {
    const saved = {
      rows: { _desc: { place: "body", mode: "two" } },
    };
    const slots = buildRow(items(saved), task(), [ADA]);
    expect(slots.desc).toBe("The long version of it.");
    expect(slots.cells._desc).toBeUndefined();
  });
});

describe("a property shown only for some tasks", () => {
  /* Priority shows only while Status is Todo. */
  const ruled = PROPERTIES.map((p) =>
    p.id === "p-prio"
      ? { ...p, config: { when: { propertyId: "p-status", optionIds: ["o-todo"] } } }
      : p,
  );
  const ruledItems = (saved: unknown) => cardItems(readCardView(saved, ruled, "p-status"), ruled);

  it("draws its chip on a card and a row for a task it applies to", () => {
    const todo = task({ "p-status": "o-todo", "p-prio": "o-urgent" });
    expect(buildCard(ruledItems(null), todo, [ADA]).headerL.map((c) => c.tip)).toContain(
      "Priority · Urgent",
    );
    expect(buildRow(ruledItems(null), todo, [ADA]).cells["p-prio"]).toHaveLength(1);
  });

  it("draws no chip, no cell and no stripe for a task it does not apply to", () => {
    const done = task({ "p-status": "o-done", "p-prio": "o-urgent" });
    expect(buildCard(ruledItems(null), done, [ADA]).headerL.map((c) => c.tip)).not.toContain(
      "Priority · Urgent",
    );
    expect(buildRow(ruledItems(null), done, [ADA]).cells["p-prio"]).toEqual([]);
    const edged = { rows: { "p-prio": { place: "edge", mode: "colour" } } };
    expect(buildCard(ruledItems(edged), done, [ADA]).edge).toBeNull();
    expect(cardAccent(ruledItems(null), done, [])).toBeNull();
  });

  it("draws nothing at the end of a chain whose middle is hidden", () => {
    /* Who shows only while Priority is Urgent, and Priority only while Todo. */
    const chained = ruled.map((p) =>
      p.id === "p-who"
        ? { ...p, config: { when: { propertyId: "p-prio", optionIds: ["o-urgent"] } } }
        : p,
    );
    const list = cardItems(readCardView(null, chained, "p-status"), chained);
    const values = { "p-prio": "o-urgent", "p-who": ADA.id };
    expect(buildCard(list, task({ "p-status": "o-todo", ...values }), [ADA]).headerR).toHaveLength(
      1,
    );
    expect(buildCard(list, task({ "p-status": "o-done", ...values }), [ADA]).headerR).toEqual([]);
    expect(buildRow(list, task({ "p-status": "o-done", ...values }), [ADA]).cells["p-who"]).toEqual(
      [],
    );
  });
});

describe("mainBoardGroupById", () => {
  const board = (groupById: string, isDefault = false) => ({ kind: "board", isDefault, groupById });
  const list = (groupById: string, isDefault = false) => ({ kind: "list", isDefault, groupById });

  it("takes the main view when it is a board", () => {
    expect(mainBoardGroupById([board("a"), board("b", true)])).toBe("b");
  });

  it("passes over a main list, whose grouping nobody reads", () => {
    expect(mainBoardGroupById([list("x", true), board("a"), board("b")])).toBe("a");
  });

  it("takes a main roadmap, whose rows are the property's options", () => {
    const roadmap = { kind: "roadmap", isDefault: true, groupById: "r" };
    expect(mainBoardGroupById([board("a"), roadmap])).toBe("r");
  });

  it("answers null when there is no board", () => {
    expect(mainBoardGroupById([list("x", true)])).toBeNull();
    expect(mainBoardGroupById([])).toBeNull();
  });
});

describe("a Link property", () => {
  const PRS: PropertyDTO = {
    id: "p-prs",
    name: "Pull requests",
    type: "link",
    position: "z",
    config: {},
    options: [],
  };
  const WITH = [...PROPERTIES, PRS];
  const PR = "https://github.com/acme/shop/pull/12";
  const linkItems = (saved: unknown) => cardItems(readCardView(saved, WITH, "p-status"), WITH);

  it("starts off the card", () => {
    expect(defaultCardView(WITH, "p-status").rows["p-prs"]).toEqual({ place: "off", mode: "text" });
    /* A card arranged before the property came still leaves it off. */
    const arranged = { rows: { _key: { place: "headerL", mode: "text" } } };
    expect(readCardView(arranged, WITH, "p-status").rows["p-prs"].place).toBe("off");
    const card = buildCard(linkItems(arranged), task({ "p-prs": [PR] }), [ADA]);
    expect(card.footerL.concat(card.headerL, card.headerR, card.footerR)).toHaveLength(1);
  });

  it("offers Plain and Boxed", () => {
    const saved = { rows: { "p-prs": { place: "footerR", mode: "colour" } } };
    /* A mode the kind cannot read becomes the first one it can. */
    expect(readCardView(saved, WITH, "p-status").rows["p-prs"]).toEqual({
      place: "footerR",
      mode: "text",
    });
    const boxed = { rows: { "p-prs": { place: "footerR", mode: "boxed" } } };
    expect(readCardView(boxed, WITH, "p-status").rows["p-prs"].mode).toBe("boxed");
  });

  it("shows the first link and +N on the card, as words and not a link", () => {
    const saved = { rows: { "p-prs": { place: "footerR", mode: "text" } } };
    const one = buildCard(linkItems(saved), task({ "p-prs": [PR] }), [ADA]);
    expect(one.footerR.map((c) => c.text)).toEqual(["acme/shop#12"]);

    const three = buildCard(
      linkItems(saved),
      task({ "p-prs": [PR, "https://github.com/acme/shop/issues/3", "https://example.org/x"] }),
      [ADA],
    );
    expect(three.footerR.map((c) => c.text)).toEqual(["acme/shop#12 +2"]);
    expect(three.footerR[0].tip).toBe("Pull requests · acme/shop#12, acme/shop#3, example.org/x");
  });

  it("draws nothing for an empty list", () => {
    const saved = { rows: { "p-prs": { place: "footerR", mode: "text" } } };
    expect(buildCard(linkItems(saved), task({ "p-prs": [] }), [ADA]).footerR).toEqual([]);
  });

  it("reads in a list with the same words as on the card", () => {
    const saved = { rows: { "p-prs": { place: "footerR", mode: "boxed" } } };
    const value = { "p-prs": [PR, "https://example.org/x"] };
    const row = buildRow(linkItems(saved), task(value), [ADA]);
    const card = buildCard(linkItems(saved), task(value), [ADA]);
    expect(row.cells["p-prs"].map((c) => c.text)).toEqual(["acme/shop#12 +1"]);
    expect(row.cells["p-prs"]).toEqual(card.footerR);
  });
});

describe("a Tasks property", () => {
  const DUP: PropertyDTO = {
    id: "p-dup",
    name: "Duplicate of",
    type: "relation",
    position: "z",
    config: {},
    options: [],
  };
  const WITH = [...PROPERTIES, DUP];
  const ID = "0b9f3c2e-4a1d-4c55-9e1f-2d3c4b5a6978";

  const LIVE = "0b9f3c2e-4a1d-4c55-9e1f-2d3c4b5a0001";
  const OLD = "0b9f3c2e-4a1d-4c55-9e1f-2d3c4b5a0002";
  const MORE = "0b9f3c2e-4a1d-4c55-9e1f-2d3c4b5a0003";
  /* The board carries no deleted task, so ID is in no lookup: it was deleted. */
  const KEYS = taskKeys(
    [
      { id: LIVE, key: "SHOP-7" },
      { id: MORE, key: "SHOP-9" },
    ],
    [{ id: OLD, key: "SHOP-2" }],
  );
  const itemsOf = (mode: string) =>
    cardItems(
      readCardView({ rows: { "p-dup": { place: "footerR", mode } } }, WITH, "p-status"),
      WITH,
    );

  it("starts off, and reads Plain or Boxed when somebody puts it on", () => {
    expect(defaultCardView(WITH, "p-status").rows["p-dup"]).toEqual({ place: "off", mode: "text" });
    expect(itemsOf("boxed").find((i) => i.id === "p-dup")?.mode).toBe("boxed");
    expect(itemsOf("both").find((i) => i.id === "p-dup")?.mode).toBe("text");
  });

  it("draws a chip on the stand-in card of a project with no tasks", () => {
    const [sample] = previewTasks([], WITH, [ADA], "SHOP");
    const card = buildCard(
      itemsOf("text"),
      sample,
      [ADA],
      [],
      "UTC",
      taskKeys([]),
      sampleParent("SHOP"),
    );
    expect(card.footerR.map((c) => c.text)).toEqual(["SHOP-2"]);
  });

  it("shows the first key and +N on a card, as words and not a link", () => {
    const card = buildCard(
      itemsOf("text"),
      task({ "p-dup": [LIVE, OLD, MORE] }),
      [ADA],
      [],
      "UTC",
      KEYS,
    );
    expect(card.footerR.map((c) => c.text)).toEqual(["SHOP-7 +2"]);
    expect(card.footerR[0].tip).toBe("Duplicate of · SHOP-7, SHOP-2, SHOP-9");
    expect(card.footerR[0].boxed).toBe(false);
    const boxed = buildCard(itemsOf("boxed"), task({ "p-dup": [LIVE] }), [ADA], [], "UTC", KEYS);
    expect(boxed.footerR.map((c) => [c.text, c.boxed])).toEqual([["SHOP-7", true]]);
  });

  it("shows every key in a list, separated by commas", () => {
    const row = buildRow(
      itemsOf("text"),
      task({ "p-dup": [LIVE, OLD, MORE] }),
      [ADA],
      [],
      "UTC",
      KEYS,
    );
    expect(row.cells["p-dup"].map((c) => c.text)).toEqual(["SHOP-7, SHOP-2, SHOP-9"]);
    expect(listColumns(itemsOf("text")).map((c) => c.id)).toContain("p-dup");
  });

  it("leaves a deleted task out and shows an archived one by its key", () => {
    const value = { "p-dup": [ID, OLD] };
    const card = buildCard(itemsOf("text"), task(value), [ADA], [], "UTC", KEYS);
    expect(card.footerR.map((c) => c.text)).toEqual(["SHOP-2"]);
    const row = buildRow(itemsOf("text"), task(value), [ADA], [], "UTC", KEYS);
    expect(row.cells["p-dup"].map((c) => c.text)).toEqual(["SHOP-2"]);
    expect(JSON.stringify([card, row])).not.toContain(ID);
  });

  it("draws nothing when every task it names is gone, and never a raw id", () => {
    const card = buildCard(itemsOf("text"), task({ "p-dup": [ID] }), [ADA]);
    expect(card.footerR).toEqual([]);
    const row = buildRow(itemsOf("text"), task({ "p-dup": [ID] }), [ADA]);
    expect(row.cells["p-dup"]).toEqual([]);
  });
});

describe("an option that carries an icon", () => {
  const ICONED: PropertyDTO = {
    ...PRIORITY,
    options: [{ ...PRIORITY.options[0], icon: "ChevronsUp" }],
  };
  const ALL = [STATUS, ICONED, ASSIGNEE, DUE];
  const urgent = task({ "p-prio": "o-urgent" });

  function iconed(mode: string, place = "headerL") {
    const saved = { rows: { "p-prio": { place, mode } } };
    return cardItems(readCardView(saved, ALL, "p-status"), ALL);
  }

  const prio = (card: { headerL: CardChip[] }) => card.headerL.find((c) => c.item === "p-prio")!;

  it("shows the icon in the option's colour, then the name, in Both", () => {
    const chip = prio(buildCard(iconed("both"), urgent, [ADA]));
    expect(chip).toMatchObject({ icon: "ChevronsUp", text: "Urgent" });
    expect(chip.swatch?.color).toBe("#e0574d");
  });

  it("shows the icon alone in Colour, first in its place", () => {
    const card = buildCard(iconed("colour"), urgent, [ADA]);
    expect(card.headerL[0]).toMatchObject({ icon: "ChevronsUp", text: null });
    expect(card.headerL[0].swatch?.color).toBe("#e0574d");
    expect(card.headerL.map((c) => c.tip)).toEqual(["Priority · Urgent", "Task ID · USH-1"]);
  });

  it("sits in the fill, which the words' ink paints", () => {
    const chip = prio(buildCard(iconed("fill"), urgent, [ADA]));
    expect(chip).toMatchObject({ icon: "ChevronsUp", fill: "#e0574d", swatch: null });
  });

  it("is left off in Text", () => {
    const chip = prio(buildCard(iconed("text"), urgent, [ADA]));
    expect(chip).toMatchObject({ icon: null, text: "Urgent", swatch: null });
  });

  it("draws nothing new for an option without one", () => {
    for (const mode of ["both", "colour", "fill", "text"]) {
      const saved = { rows: { "p-prio": { place: "headerL", mode } } };
      const plain = buildCard(
        cardItems(readCardView(saved, PROPERTIES, "p-status"), PROPERTIES),
        urgent,
        [ADA],
      );
      expect(prio(plain).icon).toBe(null);
    }
  });

  it("shows on a list row as on the card", () => {
    const row = buildRow(iconed("both"), urgent, [ADA]);
    expect(row.cells["p-prio"]).toEqual([prio(buildCard(iconed("both"), urgent, [ADA]))]);
  });

  it("leaves the stripe and the accent the option's colour", () => {
    const edged = iconed("colour", "edge");
    expect(buildCard(edged, urgent, [ADA]).edge).toBe("#e0574d");
    expect(cardAccent(edged, urgent, [ADA])).toBe("#e0574d");
  });

  it("ignores a stored name that left the list", () => {
    const stale: PropertyDTO = {
      ...PRIORITY,
      options: [{ ...PRIORITY.options[0], icon: "NoSuchIcon" }],
    };
    const saved = { rows: { "p-prio": { place: "headerL", mode: "both" } } };
    const all = [STATUS, stale];
    const chip = prio(
      buildCard(cardItems(readCardView(saved, all, "p-status"), all), urgent, [ADA]),
    );
    expect(chip.icon).toBe(null);
    expect(chip.swatch?.round).toBe(true);
  });
});

describe("a thousand cards with the two days on", () => {
  /*
   * A stamp chip used to build a date formatter per card, which made a board
   * of a thousand cards fifty times slower to lay out with the days on. The
   * formatter is kept now, so the two days cost about what the other chips do.
   */
  it("build in a few times the cost of the same cards with them off", () => {
    const tasks = Array.from({ length: 1000 }, (_, i) =>
      task(
        {
          "p-status": i % 2 ? "o-todo" : "o-done",
          "p-prio": "o-urgent",
          "p-who": ADA.id,
          "p-due": "2026-12-01",
        },
        {
          id: `t${i}`,
          number: i,
          key: `USH-${i}`,
          checklistTotal: 4,
          checklistDone: i % 4,
          commentCount: i % 3,
          createdAt: new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString(),
          updatedAt: new Date(Date.UTC(2026, 6, 1) + i * 7_200_000).toISOString(),
        },
      ),
    );
    const plain = defaultCardView(PROPERTIES, "p-status");
    const off = cardItems(plain, PROPERTIES);
    let view = setCardPlace(plain, "_created", "footerR");
    view = setCardPlace(view, "_updated", "footerR");
    const on = cardItems(view, PROPERTIES);
    expect(buildCard(on, tasks[0], [ADA], [], "Europe/Berlin").footerR).toHaveLength(
      buildCard(off, tasks[0], [ADA], [], "Europe/Berlin").footerR.length + 2,
    );

    /* The best of several rounds, after a warm-up, so a busy machine and the
       first JIT pass do not decide the answer. */
    const time = (items: CardItem[]) => {
      let best = Infinity;
      for (let round = 0; round < 7; round++) {
        const start = performance.now();
        for (const one of tasks) buildCard(items, one, [ADA], [], "Europe/Berlin");
        best = Math.min(best, performance.now() - start);
      }
      return best;
    };
    time(on);
    time(off);
    const withDays = time(on);
    const without = time(off);
    /* About three times here; a fresh formatter per chip made it seventy.
       A loaded machine has measured six, so the line sits well clear of both. */
    expect(withDays).toBeLessThan(without * 15);
  });
});

describe("buildPane", () => {
  const LINKS: PropertyDTO = {
    id: "p-links",
    name: "Pull requests",
    type: "link",
    position: "w",
    config: {},
    options: [],
  };
  const SIGNED: PropertyDTO = {
    id: "p-signed",
    name: "Signed off",
    type: "checkbox",
    position: "x",
    config: {},
    options: [],
  };
  const ALL = [...PROPERTIES, LINKS, SIGNED];
  const all = () => cardItems(readCardView(null, ALL, "p-status"), ALL);

  it("says half or whole for every type there is", () => {
    expect(Object.keys(PANE_ROOM).sort()).toEqual([...PROPERTY_TYPES].sort());
  });

  it("draws every valued property, off the card or on, in the order of Settings", () => {
    const pane = buildPane(
      all(),
      task({ "p-status": "o-todo", "p-due": "2026-08-20", "p-who": "m-ada" }),
      [ADA],
    );
    // Status is the columns, so the card leaves it off; the pane does not ask.
    expect(pane.lines.map((line) => line.map((v) => v.name))).toEqual([
      ["Status", "Assignee"],
      ["Due"],
    ]);
    expect(pane.more).toBe(0);
  });

  it("gives a colour and a face their names back, and draws a ticked box alone", () => {
    const pane = buildPane(
      all(),
      task({ "p-prio": "o-urgent", "p-who": "m-ada", "p-signed": true }),
      [ADA],
    );
    const [prio, who] = pane.lines[0];
    expect(prio.chips[0].text).toBe("Urgent");
    expect(who.chips[0].text).toBe("Ada Lovelace");
    const signed = pane.lines[1][0];
    expect(signed.name).toBe("Signed off");
    expect(signed.chips[0].text).toBeNull();
  });

  it("leaves out an unticked box and an empty value", () => {
    const pane = buildPane(all(), task({ "p-signed": false, "p-due": "" }), [ADA]);
    expect(pane.lines).toEqual([]);
    expect(pane.more).toBe(0);
  });

  it("draws one chip a link, so a whole line can be cut after any of them", () => {
    const pane = buildPane(
      all(),
      task({ "p-links": ["https://github.com/a/b/pull/1", "https://github.com/a/b/pull/2"] }),
      [ADA],
    );
    expect(pane.lines[0][0].room).toBe("whole");
    expect(pane.lines[0][0].chips.map((c) => c.text)).toEqual(["a/b#1", "a/b#2"]);
  });

  it("gives each chip of a split value a key of its own", () => {
    const TASKS: PropertyDTO = {
      id: "p-waits",
      name: "Waits on",
      type: "relation",
      position: "z",
      config: {},
      options: [],
    };
    const props = [...ALL, TASKS];
    const pane = buildPane(
      cardItems(readCardView(null, props, "p-status"), props),
      task({
        "p-links": ["https://github.com/a/b/pull/1", "https://github.com/a/b/pull/2"],
        "p-waits": ["t2", "t3"],
      }),
      [ADA],
      [],
      "UTC",
      taskKeys([
        { id: "t2", key: "USH-2" },
        { id: "t3", key: "USH-3" },
      ]),
    );
    const [links, waits] = pane.lines.map((line) => line[0]);
    expect(waits.chips.map((c) => c.text)).toEqual(["USH-2", "USH-3"]);
    for (const value of [links, waits]) {
      const keys = value.chips.map((c) => c.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("stops after six lines and counts the rest", () => {
    const texts: PropertyDTO[] = Array.from({ length: PANE_LINES + 3 }, (_, i) => ({
      id: `p-text-${i}`,
      name: `Text ${i}`,
      type: "text",
      position: `y${i}`,
      config: {},
      options: [],
    }));
    const items = cardItems(readCardView(null, texts, null), texts);
    const values = Object.fromEntries(texts.map((p) => [p.id, "words"]));
    const pane = buildPane(items, task(values), [ADA]);
    expect(pane.lines).toHaveLength(PANE_LINES);
    expect(pane.more).toBe(3);
  });
});

describe("keepKeys", () => {
  const DUP: PropertyDTO = {
    id: "p-dup",
    name: "Duplicate of",
    type: "relation",
    position: "z",
    config: {},
    options: [],
  };
  const WITH = [...PROPERTIES, DUP];
  const A = { id: "a", key: "SHOP-1" };
  const B = { id: "b", key: "SHOP-2" };
  const C = { id: "c", key: "SHOP-3" };
  const on = (values: TaskDTO["values"] = {}) => ({ values });

  it("keeps the lookup when a task is made that no Tasks value names", () => {
    expect(keepKeys(taskKeys([A, B]), taskKeys([A, B, C]), [on(), on(), on()], WITH)).toBe(true);
  });

  it("keeps it when a task is deleted that no Tasks value names", () => {
    expect(
      keepKeys(taskKeys([A, B, C]), taskKeys([A, B]), [on(), on({ "p-dup": ["a"] })], WITH),
    ).toBe(true);
  });

  it("lets it go once a Tasks value names a task made since", () => {
    expect(keepKeys(taskKeys([A, B]), taskKeys([A, B, C]), [on({ "p-dup": ["c"] })], WITH)).toBe(
      false,
    );
  });

  it("lets it go when a Tasks value still names a task deleted since", () => {
    expect(keepKeys(taskKeys([A, B, C]), taskKeys([A, B]), [on({ "p-dup": ["c"] })], WITH)).toBe(
      false,
    );
  });

  it("does not read a value of a property that is not a Tasks one", () => {
    expect(keepKeys(taskKeys([A]), taskKeys([A, C]), [on({ "p-other": ["c"] })], WITH)).toBe(true);
  });

  it("lets it go when a key changes, as under a renamed project key", () => {
    const renamed = taskKeys([
      { id: "a", key: "MART-1" },
      { id: "b", key: "MART-2" },
    ]);
    expect(keepKeys(taskKeys([A, B]), renamed, [on(), on()], WITH)).toBe(false);
    expect(keepKeys(taskKeys([A, B]), renamed, [on(), on()], PROPERTIES)).toBe(false);
  });
});
