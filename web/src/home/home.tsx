import { ArrowRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Squares, Wordmark } from "@/brand/logo";
import type { EngineInfo } from "@/lib/api";
import { useCollections, useEngines, useRemote, useSources } from "@/lib/data";
import { fenAt, header, nodeAt } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { openDialog, state, useBoard } from "@/lib/state";
import { openTable } from "@/workspace/dock";
import { session } from "@/workspace/session";
import { Button } from "@/ui/button";
import { MiniBoard } from "@/ui/chessboard";
import { Chip } from "@/ui/chip";
import { San } from "@/ui/san";
import { enter, lastBoard, resume } from "./home-actions";
import { Classics } from "./home-classics";
import { PositionOfTheDay } from "./home-day";
import { dayNumber } from "./home-endgames";
import { loadShelf, moveLabel, surname } from "./home-games";
import { Recent } from "./home-recent";
import { Replay } from "./home-replay";
import "./home.css";

export default function Home() {
  const { t } = useI18n();
  const revision = state.use((s) => s.revision);
  const shelf = useRemote(`home ${revision}`, loadShelf);
  const sources = useSources();
  const reference = sources.data?.find((s) => s.id !== "mine" && s.games > 0);
  const [today] = useState(() => new Date());
  const { data } = shelf;
  return (
    <div className="home min-h-full text-bar-foreground">
      <div className="home-page">
        <h1 className="sr-only">Lucena Trainer</h1>
        <div className="home-hero">
          <Doors />
          {data?.replay.length ? (
            <Replay key={data.replay[0]?.source} shows={data.replay} first={dayNumber(today)} source={reference} />
          ) : (
            <div className="home-plate place-content-center rounded-xl bg-card text-center text-muted-foreground">
              {shelf.error ? (
                <div className="col-span-full grid justify-items-center gap-3">
                  <p>{t("home.unreachable")}</p>
                  <Button onClick={() => (shelf.reload(), sources.reload())}>{t("common.retry")}</Button>
                </div>
              ) : (
                <p className="col-span-full">{t(data ? "home.noGames" : "common.loading")}</p>
              )}
            </div>
          )}
          <Numbers />
        </div>
        {data && (
          <>
            <div className="home-width grid gap-x-(--u) gap-y-10 pt-14 @min-[1000px]/home:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
              <PositionOfTheDay today={today} />
              <Recent rows={data.recent} />
            </div>
            {data.classics.length > 0 && <Classics shows={data.classics} lucena={data.lucena} />}
          </>
        )}
        <footer className="home-width flex items-center gap-4 pt-16 pb-10">
          <Wordmark height={40} />
          <Squares size={22} />
        </footer>
      </div>
    </div>
  );
}

const doors: { layout: string; title: Key; hint: Key }[] = [
  { layout: "analyse", title: "home.analyse", hint: "home.analyseHint" },
  { layout: "prepare", title: "home.prepare", hint: "home.prepareHint" },
  { layout: "train", title: "home.train", hint: "home.trainHint" },
  { layout: "practise", title: "home.practise", hint: "home.practiseHint" },
];

const MOD = /Mac/.test(navigator.platform) ? "⌥" : "Alt+";

function Doors() {
  const { t } = useI18n();
  const layouts = session.use((s) => s.layouts);
  const { boards, active } = { boards: state.use((s) => s.boards), active: state.use((s) => s.active) };
  const last = lastBoard(boards, active);
  return (
    <nav aria-label={t("home.start")} className="home-doors">
      {last !== undefined && <Resume board={last} />}
      <ul>
        {doors.map(({ layout, title, hint }) => {
          const position = layouts.findIndex((l) => l.id === layout);
          if (position < 0) return null;
          return (
            <li key={layout}>
              <button type="button" onClick={() => enter(layout)} className="group w-full cursor-pointer rounded-lg px-3 py-1.5 text-left outline-none transition-colors hover:bg-bar-foreground/10 focus-visible:ring-2 focus-visible:ring-bar-foreground">
                <span className="flex items-baseline gap-2 font-display text-[clamp(19px,1.75cqw,34px)] leading-[1.1] font-extrabold tracking-[-0.025em]">
                  {t(title)}
                  <kbd className="ml-auto @max-[1279px]/home:hidden font-sans text-[12px] font-medium tracking-normal opacity-60">{position < 9 && `${MOD}${position + 1}`}</kbd>
                </span>
                <span className="mt-1 block text-[clamp(13px,0.85cqw,16px)] leading-[1.38] text-bar-foreground/75">{t(hint)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="home-fetch">
        <Button variant="bar" size="large" onClick={() => openDialog({ type: "import" })}>
          {t("home.import")}
        </Button>
        <Button variant="bar" size="large" onClick={() => openDialog({ type: "account" })}>
          {t("home.account")}
        </Button>
      </div>
    </nav>
  );
}

function Resume({ board }: { board: number }) {
  const { t } = useI18n();
  const { tree, path, flipped } = useBoard(board);
  const node = nodeAt(tree, path);
  const [white, black] = [header(tree, "White"), header(tree, "Black")];
  return (
    <button type="button" onClick={() => resume(board)} className="group flex w-full cursor-pointer items-stretch gap-4 rounded-xl bg-bar-foreground p-2 text-left text-(--wine) outline-none focus-visible:ring-2 focus-visible:ring-bar-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-(--wine)">
      <span className="w-[clamp(84px,7.5cqw,132px)] shrink-0">
        <MiniBoard fen={fenAt(tree, path)} flipped={flipped} lastMove={node?.uci} className="overflow-hidden rounded-md" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col py-1 pr-1">
        <span className="font-semibold">{t("home.resume")}</span>
        <span className="mt-1 line-clamp-2 font-display text-lg leading-tight font-bold">{white || black ? `${surname(white) || "?"} – ${surname(black) || "?"}` : t("common.board", { number: board })}</span>
        <span className="mt-auto flex items-center justify-between gap-2">
          <span>
            {node && (
              <>
                {path.every((i) => i === 0) && moveLabel(path.length)}
                <San san={node.san} />
              </>
            )}
          </span>
          <ArrowRight aria-hidden="true" className="size-5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </span>
    </button>
  );
}

/** How much there is to search, and which engines are ready. */
function Numbers() {
  const { t, num } = useI18n();
  const references = useSources().data;
  const mine = useCollections().data?.reduce((sum, c) => sum + c.games, 0);
  const sources = references && mine !== undefined ? [{ id: "mine", name: t("home.mine"), games: mine }, ...references.filter((s) => s.id !== "mine")] : [];
  const engines = useEngines().data ?? [];
  const show = (source: string) =>
    enter("analyse", () => {
      state.set({ selection: { source, filter: {} } });
      openTable();
    });
  const families = [...new Set(engines.map((e) => e.family))];
  return (
    <div className="home-numbers flex min-h-[132px] flex-wrap items-end gap-x-[calc(var(--u)*0.75)] gap-y-5 pt-6 pb-4">
      {sources.map(({ id, name, games }) => (
        <button key={id} type="button" onClick={() => show(id)} title={t("home.showGames")} className="group -mx-2 cursor-pointer rounded-lg px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-bar-foreground">
          <span className="block font-display text-[clamp(40px,4.6cqw,84px)] leading-[0.95] font-extrabold tracking-[-0.045em] proportional-nums">{num(games)}</span>
          <span className="mt-1.5 flex items-center gap-2 text-bar-foreground/80 underline-offset-4 group-hover:underline">
            <Chip kind={id} />
            {name}
          </span>
        </button>
      ))}
      <ul className="ml-auto grid gap-1.5 pb-0.5" aria-label={t("home.engines")}>
        {families.map((family) => (
          <Engine key={family} family={family}>
            {names(engines.filter((e) => e.family === family))}
          </Engine>
        ))}
      </ul>
    </div>
  );
}

function Engine({ family, children }: { family: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2 text-bar-foreground/85">
      <Chip kind={family} />
      {children}
    </li>
  );
}

/** "Maia 600–2600" for a family with several strengths. */
function names(list: EngineInfo[]): string {
  const ratings = list.flatMap((e) => e.elo ?? e.rating ?? []);
  const [first] = list;
  if (!first || ratings.length < 2) return first?.name ?? "";
  return `${first.name.replace(/(\s\d+M?)+$/, "")} ${Math.min(...ratings)}–${Math.max(...ratings)}`;
}
