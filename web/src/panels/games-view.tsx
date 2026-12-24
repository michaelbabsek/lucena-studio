// Games as the user sees them: "me against someone" instead of White against Black.
import type { GameRow, Sort } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { mySide } from "@/lib/me";

export interface OwnView {
  side: "white" | "black";
  opponent: string;
  opponentElo: number | null;
  ownElo: number | null;
  points: Points | null;
}
type Points = "1" | "½" | "0";

/** Null for games of other people, for example studies the user keeps among the own games. */
export function ownView(game: GameRow, names: readonly string[]): OwnView | null {
  const side = mySide(game, names);
  if (!side) return null;
  const white = side === "white";
  const points = game.result === "1/2-1/2" ? "½" : game.result === "*" ? null : (game.result === "1-0") === white ? "1" : "0";
  return {
    side,
    opponent: white ? game.black : game.white,
    opponentElo: white ? game.blackElo : game.whiteElo,
    ownElo: white ? game.whiteElo : game.blackElo,
    points,
  };
}

const OWN: Partial<Record<Sort, Sort>> = { white: "opponent", black: "opponent", whiteElo: "opponentElo", blackElo: "opponentElo", elo: "opponentElo" };
const ANY: Partial<Record<Sort, Sort>> = { opponent: "white", opponentElo: "whiteElo", ownElo: "whiteElo" };
/** The order that comes closest when the list changes between own games and those of others. */
export const sortFor = (sort: Sort, own: boolean): Sort => (own ? OWN : ANY)[sort] ?? sort;

const LOOK: Record<Points, string> = { "1": "bg-good text-card", "0": "bg-destructive text-destructive-foreground", "½": "bg-border text-foreground" };
export function PointsMark({ points }: { points: Points | null }) {
  const { t } = useI18n();
  if (!points) return <span className="text-center text-muted-foreground">*</span>;
  const label = t(points === "1" ? "games.won" : points === "0" ? "games.lost" : "games.drawn");
  return (
    <span title={label} className={cn("grid h-4.5 w-5 place-items-center rounded-[5px] text-[11px] leading-none font-bold", LOOK[points])}>
      <span aria-hidden="true">{points}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** White or black pieces, with a border so that both show on every background. */
export function SideMark({ side }: { side: "white" | "black" }) {
  const { t } = useI18n();
  const label = t(side === "white" ? "games.withWhite" : "games.withBlack");
  return (
    <span title={label} className={cn("inline-block size-2.5 rounded-full border border-[#7a6a60]", side === "white" ? "bg-white" : "bg-[#1f1315]")}>
      <span className="sr-only">{label}</span>
    </span>
  );
}
