import { ChevronRight, SquarePlus } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { openGame, openPgn } from "@/lib/actions";
import type { Explorer } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { mastersPgn } from "@/lib/online";
import { boardOf, notify } from "@/lib/state";
import { Button } from "@/ui/button";
import { useBoardNumber } from "@/workspace/dock";
import { MASTERS } from "./explorer-data";
import { useProblem } from "./explorer-empty";

type Game = Explorer["games"][number];
interface Target {
  board?: number;
  newBoard?: boolean;
  ply?: number;
}
interface Group {
  source: string;
  name: ReactNode;
  games: Game[];
}

const RESULTS: Record<string, string> = { "1-0": "1–0", "0-1": "0–1", "1/2-1/2": "½–½" };

function GameLine({ game, board, open }: { game: Game; board: number; open: (target: Target) => void }) {
  const { t, date } = useI18n();
  const number = useBoardNumber(board);
  const [asking, setAsking] = useState(false);
  useEffect(() => setAsking(false), [board]);
  if (asking) {
    return (
      <li className="flex flex-wrap items-center gap-2 border-t border-border bg-muted px-2.5 py-1.5">
        <span className="mr-auto">{t("explorer.unsaved", { number })}</span>
        <Button size="small" onClick={() => open({ newBoard: true })}>{t("explorer.newBoard")}</Button>
        <Button size="small" onClick={() => open({ board })}>{t("explorer.replace")}</Button>
        <Button size="small" variant="ghost" onClick={() => setAsking(false)}>{t("common.cancel")}</Button>
      </li>
    );
  }
  const player = (name: string, elo: number | null) => (
    <>
      {name || "?"} {elo && <span className="hidden text-muted-foreground @sm:inline">{elo}</span>}
    </>
  );
  return (
    <li className="flex items-center border-t border-border pr-1.5 hover:bg-muted">
      <button
        type="button"
        title={[t("explorer.openOn", { number }), game.event].filter(Boolean).join(" · ")}
        className="flex h-6.5 min-w-0 flex-1 cursor-pointer items-center gap-2 pl-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => (boardOf(board).dirty ? setAsking(true) : open({ board }))}
      >
        <span className="w-8 shrink-0 font-semibold whitespace-nowrap">{RESULTS[game.result] ?? "*"}</span>
        <span className="min-w-0 flex-1 truncate">
          {player(game.white, game.whiteElo)} – {player(game.black, game.blackElo)}
        </span>
        <span className="hidden max-w-[35%] truncate text-muted-foreground @xl:inline">{game.event}</span>
        <span className="shrink-0 text-right text-muted-foreground @md:w-24">
          <span className="@md:hidden">{game.date.slice(0, 4)}</span>
          <span className="hidden @md:inline">{date(game.date)}</span>
        </span>
      </button>
      <Button size="icon" variant="ghost" className="ml-1 size-6" aria-label={t("explorer.openNew")} title={t("explorer.openNew")} onClick={() => open({ newBoard: true })}>
        <SquarePlus />
      </Button>
    </li>
  );
}

/** Games in which the position occurred, folded away until wanted. */
export function Examples({ groups, board, ply, open, toggle }: { groups: Group[]; board: number; ply: number | undefined; open: boolean; toggle: () => void }) {
  const { t } = useI18n();
  const problem = useProblem();
  const count = groups.reduce((n, g) => n + g.games.length, 0);
  if (!count) return null;
  const show = async (source: string, id: Game["id"], target: Target) => {
    if (source !== MASTERS) return openGame(source, id, { ...target, ply });
    try {
      openPgn(await mastersPgn(String(id)), { ...target, ply });
    } catch (e) {
      notify(problem(e), true);
    }
  };
  return (
    <section className={cn("flex min-h-7 flex-col border-t border-border", open ? "max-h-2/5" : "shrink-0")}>
      <button type="button" aria-expanded={open} className="flex h-7 shrink-0 cursor-pointer items-center gap-1 px-2 font-semibold outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" onClick={toggle}>
        <ChevronRight aria-hidden="true" className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        {t("explorer.examples")}
        <span className="font-normal text-muted-foreground">{count}</span>
      </button>
      {open && (
        <div className="min-h-0 overflow-y-auto">
          {groups.map((g) => (
            <div key={g.source}>
              {groups.length > 1 && g.games.length > 0 && <h3 className="flex items-center gap-1.5 border-t border-border px-2.5 py-1 text-muted-foreground">{g.name}</h3>}
              <ul>
                {g.games.map((game) => (
                  <GameLine key={game.id} game={game} board={board} open={(target) => void show(g.source, game.id, target)} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
