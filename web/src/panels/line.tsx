import { Fragment } from "react";
import { cn } from "@/lib/cn";
import { San } from "@/ui/san";
import { type Move, linePgn, moveLabel } from "./line-data";

/** Moves with numbers. `tail` shows only the last ones, `strong` emphasises the final move. */
export function Line({ moves, start = 0, tail, strong }: { moves: Move[]; start?: number; tail?: number; strong?: boolean }) {
  let from = tail && moves.length > tail ? moves.length - tail : 0;
  // Starting with a move of White reads better.
  if ((from + start) % 2) from++;
  return (
    <span title={from ? linePgn(moves).split("\n\n")[1]?.replace(" *", "") : undefined}>
      {from > 0 && <span className="text-muted-foreground">… </span>}
      {moves.slice(from).map((m, i, all) => (
        <Fragment key={i}>
          <span className={cn("whitespace-nowrap", strong && i === all.length - 1 && "font-bold")}>
            {moveLabel(start + from + i, i === 0)}
            <San san={m.san} />
          </span>{" "}
        </Fragment>
      ))}
    </span>
  );
}
