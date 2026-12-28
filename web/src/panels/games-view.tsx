// How games ended, and the games of one player as that player against someone.
import type { GameTally, ListedGame, Sort } from "@/lib/api";
import { cn } from "@/lib/cn";
import { type Key, useI18n } from "@/lib/i18n";

export type Outcome = keyof GameTally;
/** One look for a result everywhere: a letter, a word for it, and colours. */
export const OUTCOMES: Record<Outcome, { letter: string; label: Key; look: string }> = {
  win: { letter: "W", label: "games.won", look: "bg-good text-card" },
  draw: { letter: "D", label: "games.drawn", look: "bg-(--result-draw) text-(--result-draw-ink)" },
  loss: { letter: "L", label: "games.lost", look: "bg-destructive text-destructive-foreground" },
};
/** Who won, for games that are not seen from anybody's side. */
export const SCORES: Record<Outcome, { score: string; label: Key; look: string }> = {
  win: { score: "1–0", label: "games.whiteWins", look: "border border-border bg-(--win) text-black" },
  draw: { score: "½", label: "games.drawn", look: "border border-transparent bg-(--result-draw) text-(--result-draw-ink)" },
  loss: { score: "0–1", label: "games.blackWins", look: "border border-muted-foreground/60 bg-(--score-black) text-white" },
};

/** From White's side. Null for games without a result. */
const ENDS: Record<string, Outcome> = { "1-0": "win", "1/2-1/2": "draw", "0-1": "loss" };
const TURNED: Record<Outcome, Outcome> = { win: "loss", draw: "draw", loss: "win" };

export interface SidedView {
  side: "white" | "black";
  opponent: string;
  opponentElo: number | null;
  ownElo: number | null;
  outcome: Outcome | null;
}

/** Null if the game is not about one player, for example studies. */
export function sidedView(game: ListedGame): SidedView | null {
  const { side } = game;
  if (!side) return null;
  const white = side === "white";
  const end = ENDS[game.result] ?? null;
  return {
    side,
    opponent: white ? game.black : game.white,
    opponentElo: white ? game.blackElo : game.whiteElo,
    ownElo: white ? game.whiteElo : game.blackElo,
    outcome: end && !white ? TURNED[end] : end,
  };
}

const OWN: Partial<Record<Sort, Sort>> = { white: "opponent", black: "opponent", whiteElo: "opponentElo", blackElo: "opponentElo", elo: "opponentElo" };
const ANY: Partial<Record<Sort, Sort>> = { opponent: "white", opponentElo: "whiteElo", ownElo: "whiteElo" };
/** The order that comes closest when the list changes between games of one player and those of all. */
export const sortFor = (sort: Sort, sided: boolean): Sort => (sided ? OWN : ANY)[sort] ?? sort;

export function PointsMark({ outcome }: { outcome: Outcome | null }) {
  const { t } = useI18n();
  if (!outcome) return <Unfinished className="w-5" />;
  const { letter, label, look } = OUTCOMES[outcome];
  return (
    <span title={t(label)} className={cn("grid h-4.5 w-5 shrink-0 place-items-center rounded-[5px] text-[11px] leading-none font-bold", look)}>
      <span aria-hidden="true">{letter}</span>
      <span className="sr-only">{t(label)}</span>
    </span>
  );
}

function Unfinished({ className }: { className: string }) {
  const { t } = useI18n();
  return (
    <span title={t("games.unfinished")} className={cn("inline-block shrink-0 text-center font-normal text-muted-foreground", className)}>
      <span aria-hidden="true">*</span>
      <span className="sr-only">{t("games.unfinished")}</span>
    </span>
  );
}

/** How a game ended: for the player the list is about, otherwise as a score. */
export function ResultMark({ game }: { game: ListedGame }) {
  const { t } = useI18n();
  const sided = sidedView(game);
  if (sided) return <PointsMark outcome={sided.outcome} />;
  const end = ENDS[game.result];
  if (!end) return <Unfinished className="w-8" />;
  const { score, label, look } = SCORES[end];
  return (
    <span title={t(label)} className={cn("grid h-4.5 w-8 shrink-0 place-items-center rounded-[5px] text-[11px] leading-none font-semibold", look)}>
      {score}
    </span>
  );
}

/** White or black pieces, with a border so that both show on every background. */
export function SideMark({ side }: { side: "white" | "black" }) {
  const { t } = useI18n();
  return <SideDot side={side} label={t(side === "white" ? "games.withWhite" : "games.withBlack")} />;
}

export function SideDot({ side, label }: { side: "white" | "black"; label: string }) {
  return (
    <span title={label} className={cn("inline-block size-2.5 shrink-0 rounded-full border border-muted-foreground", side === "white" ? "bg-white" : "bg-(--loss)")}>
      <span className="sr-only">{label}</span>
    </span>
  );
}
