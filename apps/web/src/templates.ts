import { H, W, type Color, type Dir, type Node, type Rect, type Style } from "./board";
import type { PlainNode } from "./boardFile";

// The ready-made templates. Each is a layout: lines and titles, no writing.

export interface Template {
  id: string;
  name: string;
  /** What it is for, in a few words. The ones people save don't have it. */
  about?: string;
  board: PlainNode;
}

type Part = (r: Rect) => PlainNode;

/** An empty space, with a title if it is given one. */
const space =
  (title?: string, color: Color = "black", style?: Style): Part =>
  () => ({ title: title ? { text: title, color } : undefined, style });

/** Parts side by side (v) or below each other (h). A part takes as much of the room as its share. */
const split =
  (dir: Dir, parts: Part[], shares: number[] = parts.map(() => 1), color: Color = "black"): Part =>
  (r) => {
    if (parts.length === 1) return parts[0](r);
    const part = shares[0] / shares.reduce((a, b) => a + b);
    const rest = split(dir, parts.slice(1), shares.slice(1), color);
    if (dir === "v") {
      const pos = Math.round(r.x + r.w * part);
      return { dir, pos, color, a: parts[0]({ ...r, w: pos - r.x }), b: rest({ ...r, x: pos, w: r.x + r.w - pos }) };
    }
    const pos = Math.round(r.y + r.h * part);
    return { dir, pos, color, a: parts[0]({ ...r, h: pos - r.y }), b: rest({ ...r, y: pos, h: r.y + r.h - pos }) };
  };
const across = (parts: Part[], shares?: number[]) => split("v", parts, shares);
const down = (parts: Part[], shares?: number[]) => split("h", parts, shares);
const times = (n: number, part: Part) => Array.from({ length: n }, () => part);

/** A row of headings above five rows. */
const GRID = [140, 172, 172, 172, 172, 172];
const HEAD: Style = { titleSize: 48, align: "center", valign: "middle" };
const head = (title: string, color: Color = "blue") => space(title, color, HEAD);
const mark = space(undefined, "black", { textSize: 60, align: "center", valign: "middle" });
const day = (title: string, color: Color = "blue") => space(title, color, { titleSize: 54, textSize: 40 });

const make = (id: string, name: string, about: string, part: Part): Template => ({
  id,
  name,
  about,
  board: part({ x: 0, y: 0, w: W, h: H }),
});

export const READY_MADE: Template[] = [
  make(
    "week",
    "Week",
    "A column for each day, with the weekend sharing the last one.",
    across([
      ...["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((d) => day(d)),
      down([day("Saturday", "red"), day("Sunday", "red")]),
    ]),
  ),
  make(
    "tasks",
    "Tasks",
    "Move work from left to right until it’s done.",
    across([space("To do", "red"), space("Doing", "blue"), space("Done", "green")]),
  ),
  make(
    "month",
    "Month",
    "Seven days across, five weeks down. Write the dates in.",
    across(
      ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) =>
        down([head(d, i > 4 ? "red" : "blue"), ...times(5, space(undefined, "black", { textSize: 34 }))], GRID),
      ),
    ),
  ),
  make(
    "day",
    "Day",
    "Three parts of the day, next to what matters most.",
    across(
      [down([space("Morning", "blue"), space("Afternoon", "blue"), space("Evening", "blue")]), down([space("Top 3", "red"), space("Notes")])],
      [3, 2],
    ),
  ),
  make(
    "priorities",
    "Priorities",
    "Sort tasks by how urgent and how important they are.",
    down([
      across([space("Urgent and important", "red"), space("Important, not urgent", "blue")]),
      across([space("Urgent, not important", "green"), space("Neither")]),
    ]),
  ),
  make(
    "standup",
    "Daily standup",
    "One line per person: yesterday, today and what’s in the way.",
    down(
      [
        across([head("Who", "black"), head("Yesterday"), head("Today"), head("Blocked by", "red")], [2, 3, 3, 3]),
        ...times(5, across(times(4, space(undefined, "black", { textSize: 40 })), [2, 3, 3, 3])),
      ],
      GRID,
    ),
  ),
  make(
    "retro",
    "Retrospective",
    "Look back as a team and pick what to change.",
    down(
      [across([space("Went well", "green"), space("Went badly", "red"), space("Ideas", "blue")]), space("What we’ll change")],
      [2, 1],
    ),
  ),
  make(
    "meeting",
    "Meeting notes",
    "Agenda, notes, and who does what afterwards.",
    across([space("Agenda", "blue"), space("Notes"), down([space("Decisions", "green"), space("Who does what", "red")])], [3, 5, 4]),
  ),
  make(
    "roadmap",
    "Roadmap",
    "The goal on top, then what comes now, next and later.",
    down([space("Goal", "red"), across([space("Now", "green"), space("Next", "blue"), space("Later")])], [1, 3]),
  ),
  make(
    "decision",
    "Pros and cons",
    "Weigh up one question and write down the answer.",
    down([space("Question", "blue"), across([space("For", "green"), space("Against", "red")]), space("Decision")], [2, 5, 2]),
  ),
  make(
    "swot",
    "SWOT",
    "What helps and what hurts, inside and outside.",
    down([
      across([space("Strengths", "green"), space("Weaknesses", "red")]),
      across([space("Opportunities", "blue"), space("Threats")]),
    ]),
  ),
  make(
    "habits",
    "Habits",
    "Tick off five habits every day of the week.",
    across(
      ["Habit", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) =>
        down([head(d, i ? "blue" : "black"), ...times(5, i ? mark : space(undefined, "black", { valign: "middle" }))], GRID),
      ),
      [460, ...Array<number>(7).fill(220)],
    ),
  ),
];

/** The layout as the board's own nodes, for drawing it. Each gets an id from where it sits. */
export const withIds = (n: PlainNode, id = "t"): Node =>
  "dir" in n ? { ...n, id, a: withIds(n.a, `${id}a`), b: withIds(n.b, `${id}b`) } : { ...n, id };
