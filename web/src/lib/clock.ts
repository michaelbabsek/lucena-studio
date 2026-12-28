// Clock times of a game, as PGN keeps them: "[%clk 0:02:59]" is the time left after a move, "[%emt 0:00:04]" the time spent on it.
import { type MoveNode, type Path, type Tree, header, mainlineEnd, nodesAlong } from "./game";

export type Times = Partial<Record<"white" | "black", number>>;

const read = (node: MoveNode, name: "clk" | "emt"): number | undefined => {
  const text = new RegExp(`\\[%${name}\\s+([\\d:.]+)\\]`).exec(node.commands ?? "")?.[1];
  const ms = text?.split(":").reduce((sum, part) => sum * 60 + Number(part) * 1000, 0);
  return Number.isFinite(ms) ? ms : undefined;
};
const mover = (node: MoveNode) => (node.fen.split(" ")[1] === "b" ? "white" : "black");

/** Time control in ms. Broadcasts write "90+30" in minutes, others "5400+30" in seconds: the first clock time tells. */
function control(tree: Tree, first: number | undefined): { base: number; increment: number } | undefined {
  const [, base, increment = "0"] = /^(?:\d+\/)?(\d+)(?:\+(\d+))?(?::.*)?$/.exec(header(tree, "TimeControl")) ?? [];
  if (!base || !Number(base)) return undefined;
  const added = Number(increment) * 1000;
  const fits = (ms: number) => (first === undefined ? ms >= 60_000 : first <= ms + added + 60_000);
  const start = [Number(base) * 1000, Number(base) * 60_000].find(fits);
  return start === undefined ? undefined : { base: start, increment: added };
}

/** The time both sides have left at `path`, or nothing for a game without times. In a variation the clocks stand still. */
export function timesAt(tree: Tree, path: Path): Times | null {
  const main = nodesAlong(tree, mainlineEnd(tree, []));
  const first = main.map((n) => read(n, "clk")).find((ms) => ms !== undefined);
  if (first === undefined && !main.some((n) => read(n, "emt") !== undefined)) return null;
  const start = control(tree, first);
  const times: Times = start ? { white: start.base, black: start.base } : {};
  for (const node of nodesAlong(tree, path)) {
    const side = mover(node);
    const [left, spent, before] = [read(node, "clk"), read(node, "emt"), times[side]];
    if (left !== undefined) times[side] = left;
    else if (first === undefined && spent !== undefined && start && before !== undefined) times[side] = Math.max(0, before - spent + start.increment);
  }
  return times;
}

const two = (n: number) => String(n).padStart(2, "0");

/** "1:30:56", "2:59", and with tenths "0:09.4". */
export function formatTime(ms: number, tenths = ms % 1000 > 0): string {
  const short = tenths && ms < 10_000;
  const all = short ? Math.ceil(ms / 100) / 10 : Math.floor(ms / 1000);
  const [hours, minutes] = [Math.floor(all / 3600), Math.floor(all / 60) % 60];
  const seconds = short ? (all % 60).toFixed(1).padStart(4, "0") : two(all % 60);
  return hours ? `${hours}:${two(minutes)}:${seconds}` : `${minutes}:${seconds}`;
}

/** The commands of a move with the given time left. */
export function withClock(commands: string | undefined, ms: number): string {
  const tenths = Math.floor(ms / 100);
  const s = Math.floor(tenths / 10);
  const time = `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}${tenths % 10 ? `.${tenths % 10}` : ""}`;
  return [`[%clk ${time}]`, commands?.replace(/\[%clk\s[^\]]*\]\s*/g, "").trim()].filter(Boolean).join(" ");
}
