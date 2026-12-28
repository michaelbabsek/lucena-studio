// Pitfalls in a game that was played: where another move would have set the opponent more problems.
import { Play, Square } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { type Tree, header } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { boards, useBoard } from "@/lib/state";
import { DEFAULT_ELO, atStrength } from "@/lib/strength";
import { Button } from "@/ui/button";
import { type Decision, decisionsIn, useBookSearch } from "./pitfalls-book-logic";
import { Sliders, useSettings } from "./pitfalls-controls";
import { Detail, type Find, FindList, Progress, findsOf } from "./pitfalls-finds";
import { sameSettings } from "./pitfalls-logic";
import type { Mainline } from "./report-data";
import { Swatch } from "./report-parts";
import type { Colour } from "./report-score";
import type { PanelProps } from "./types";

/** The lowest number that can be a rating; some files have 0 for an unknown one. */
const LEAST_RATING = 100;
const COLOURS: Colour[] = ["white", "black"];

/** The search belongs to the window and not to its section, which makes room for a find that is open. */
export function useGamePitfalls({ params, update }: PanelProps, tree: Tree, mainline: Mainline) {
  const number = params.board ?? 1;
  const { key, moves } = mainline;
  const { flipped } = useBoard(number);
  const { search, running, error, run, stop } = useBookSearch();
  const [open, setOpen] = useState<Find | null>(null);
  // Side and strength belong to one game: the next one has another opponent.
  const [choice, setChoice] = useState<{ key: string; side?: Colour; elo?: number }>({ key });
  const chosen = choice.key === key ? choice : { key };

  const side = chosen.side ?? (flipped ? "black" : "white");
  const rating = Number(header(tree, side === "white" ? "BlackElo" : "WhiteElo"));
  const wanted = chosen.elo ?? (rating >= LEAST_RATING ? Math.round(rating / 50) * 50 : DEFAULT_ELO);
  const { settings, model, engines } = useSettings({ ...params, options: { ...params.options, elo: wanted } });

  const decisions = useMemo(() => decisionsIn(tree.start, moves, side), [key, side]);
  // The finds of another game or of the other side mean nothing here.
  const mine = search?.book.id === key && search.book.side === side ? search : null;
  useEffect(() => {
    if (running && !mine) stop();
  }, [running, mine, stop]);
  useEffect(() => setOpen(null), [key, side]);

  const finds = findsOf(mine);
  return {
    number,
    side,
    engines,
    settings,
    model,
    elo: model && atStrength(model, wanted).elo,
    ready: !!model && decisions.length > 0,
    search: mine,
    running: running && !!mine,
    error,
    finds,
    // What is being read stays, even if the search has dropped it.
    open: open && (finds.find((f) => f.key === open.key) ?? open),
    setOpen,
    setSide: (to: Colour) => setChoice({ key, side: to }),
    set: ({ elo, ...options }: Record<string, string | number>) => {
      if (elo !== undefined) setChoice({ ...chosen, elo: Number(elo) });
      if (Object.keys(options).length) update({ options: { ...params.options, ...options } });
    },
    start: () => {
      setOpen(null);
      run({ book: { id: key, side, certain: true }, settings, decisions });
    },
    stop,
    go: (decision: Decision, ucis: string[]) => {
      boards.go(number, decision.path);
      if (ucis.length) boards.play(number, ...ucis);
      boards.activate(number);
    },
  };
}
export type GamePitfalls = ReturnType<typeof useGamePitfalls>;

/** The open find, in the place of the report. */
export function PitfallDetail({ pitfalls: { open, number, go, setOpen } }: { pitfalls: GamePitfalls }) {
  return open && <Detail key={open.key} game find={open} board={number} onGo={go} onBack={() => setOpen(null)} />;
}

export function PitfallsSection({ pitfalls: p, names, busy }: { pitfalls: GamePitfalls; names: Record<Colour, string>; /** The report itself needs the engine. */ busy?: boolean }) {
  const { t } = useI18n();
  if (!p.model) return null;
  return (
    <section aria-label={t("pitfallsGame.title")} className="mt-4 border-t border-border pt-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pb-1">
        <h3 className="heading" title={t("pitfallsBook.intro")}>
          {t("pitfallsGame.title")}
        </h3>
        <div role="group" aria-label={t("pitfallsGame.side")} title={t("pitfallsGame.side")} className="flex min-w-0">
          {COLOURS.map((c, i) => (
            <Button key={c} size="small" aria-pressed={p.side === c} title={names[c]} className={i ? "-ml-px min-w-0 rounded-l-none" : "min-w-0 rounded-r-none"} onClick={() => p.setSide(c)}>
              <Swatch colour={c} />
              <span className="max-w-32 truncate">{names[c].split(",")[0]}</span>
            </Button>
          ))}
        </div>
        <Button size="small" variant={p.running ? "outline" : "default"} disabled={!p.running && (busy || !p.ready)} onClick={p.running ? p.stop : p.start}>
          {p.running ? <Square aria-hidden="true" className="size-2.5! fill-current" /> : <Play aria-hidden="true" className="fill-current" />}
          {t(p.running ? "pitfallsGame.stop" : "pitfallsGame.search")}
        </Button>
      </div>
      <Sliders className="py-0.5" engines={p.engines} settings={p.settings} elo={p.elo} hint={t("pitfallsGame.maxCostHint")} onChange={p.set} />
      {p.search && (
        <div className="mt-1.5 overflow-hidden rounded-md border border-border">
          <Progress search={p.search} running={p.running} error={p.error} changed={!sameSettings(p.search.settings, p.settings)} />
          {p.finds.length ? (
            <FindList
              game
              className="-mb-px"
              finds={p.finds}
              onOpen={(find) => {
                p.setOpen(find);
                p.go(find.decision, []);
              }}
            />
          ) : (
            <p className="px-2.5 py-1.5 text-muted-foreground">{t(p.search.done ? "pitfallsBook.nothing" : "pitfallsBook.starting")}</p>
          )}
        </div>
      )}
    </section>
  );
}
