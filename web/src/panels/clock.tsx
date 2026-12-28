// The clocks beside a board: running in a game against the computer, otherwise as they stood after the move shown.
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { formatTime, timesAt } from "@/lib/clock";
import { useI18n } from "@/lib/i18n";
import type { Board } from "@/lib/state";
import { type Side, look } from "./play-rules";
import { checkFlag, matches, onClock, timeLeft } from "./play-session";

const LOW = 10_000;

function Face({ side, ms, tenths, active, className }: { side: Side; ms: number; tenths?: boolean; active: boolean; className?: string }) {
  const { t } = useI18n();
  return (
    <span
      role="timer"
      aria-label={t("play.clockOf", { side: t(`common.${side}`) })}
      className={cn("shrink-0 rounded-sm px-1.5 font-display text-base leading-5.5 font-semibold tabular-nums", active ? "bg-primary text-primary-foreground" : "bg-muted", ms < LOW && !active && "text-destructive", className)}
    >
      {formatTime(ms, tenths)}
    </span>
  );
}

/** The clock of a game against the computer. */
export function LiveClock({ number, side, active, className }: { number: number; side: Side; active: boolean; className?: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      checkFlag(number);
      tick((n) => n + 1);
    }, 100);
    return () => clearInterval(timer);
  }, [number, active]);
  return <Face side={side} ms={timeLeft(number, side)} tenths active={active} className={className} />;
}

/** Gives the clock of a side, or nothing if the game has no times. `turn` is the side to move, if the game goes on. */
export function useClocks(id: number, board: Board, turn: Side | undefined) {
  const session = matches.use((s) => s.games[id]);
  const { tree, path, book } = board;
  // The moves of a repertoire may come from games with times, which mean nothing there.
  const times = useMemo(() => (book === undefined ? timesAt(tree, path) : null), [tree, path, book]);
  const at = session?.clock && look(session, board).at;
  // While the game runs its clocks matter, also when the user looks at an earlier move.
  if (session && at && at !== "gone" && (!session.over || at === "tip")) return (side: Side) => <LiveClock number={id} side={side} active={onClock(session) === side} />;
  return (side: Side) => {
    const ms = times?.[side];
    return ms === undefined ? null : <Face side={side} ms={ms} active={turn === side} />;
  };
}
