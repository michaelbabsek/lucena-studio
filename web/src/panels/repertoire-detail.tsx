import { ChevronLeft, ExternalLink } from "lucide-react";
import { useState } from "react";
import { openGame, openPgn } from "@/lib/actions";
import { type Explorer, api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useRemote } from "@/lib/data";
import { emptyTree, play } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { Chessboard } from "@/ui/chessboard";
import { San } from "@/ui/san";
import { type Gap, type Move, type Query, candidates, linePgn, moveLabel, percentText, suggestion } from "./repertoire-data";
import { Line, ResultBar, Why } from "./repertoire-parts";

interface Props {
  gap: Gap;
  query: Query;
  name?: string;
  busy: boolean;
  /** Saves the answer, or marks the position as not important. */
  onAnswer: (gap: Gap, answer: Move | null) => void;
  /** Narrow windows show the list in the same place. */
  onBack?: () => void;
}

/** One gap: the position, why it matters and the possible answers. Use a new `key` for every gap. */
export function Detail({ gap, query, name, busy, onAnswer, onBack }: Props) {
  const { t, num } = useI18n();
  const { color: side, reference } = query;
  const explorer = useRemote(`${reference} ${gap.fen}`, (signal) => api.explorer(reference, gap.fen, {}, signal));
  const [picked, setPicked] = useState<Move | null>(null);

  const moves = explorer.data?.moves;
  const list = candidates(moves ?? [], gap.moves, side);
  const chosen = picked ?? (moves && suggestion(gap, list));
  const label = (m: Move) => (
    <>
      {moveLabel(gap.line.length, true)}
      <San san={m.san} />
    </>
  );
  const pick = (uci: string) => {
    const next = play(emptyTree(gap.fen), [], uci);
    const node = next?.tree.children[0];
    if (node) setPicked({ san: node.san, uci: node.uci });
    return false;
  };

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="grid gap-4 p-3 @xl:grid-cols-[minmax(240px,340px)_minmax(0,1fr)] @xl:p-4">
        <div className="@xl:col-span-2">
          {onBack && (
            <Button variant="ghost" size="small" className="mb-2 -ml-2" onClick={onBack}>
              <ChevronLeft aria-hidden="true" />
              {t("repertoire.back")}
            </Button>
          )}
          {gap.opening && (
            <p className="heading mb-1">
              {gap.opening.eco} {gap.opening.name}
            </p>
          )}
          <h3 className="mb-2 font-display text-lg leading-6 font-bold tracking-tight">
            <Line moves={gap.line} />
          </h3>
          <Why gap={gap} name={name} />
        </div>
        <div className="mx-auto w-full max-w-[340px]">
          <Chessboard
            fen={gap.fen}
            flipped={side === "black"}
            lastMove={gap.line.at(-1)?.uci}
            color={side}
            onMove={pick}
            shapes={chosen ? [{ from: chosen.uci.slice(0, 2), to: chosen.uci.slice(2, 4), brush: "var(--wine)" }] : []}
          />
        </div>
        <div className="grid min-w-0 content-start gap-3">
          <table className="w-full table-fixed border-collapse text-right">
            <caption className="heading pb-1 text-left">{t("repertoire.candidates")}</caption>
            <thead>
              <tr className="border-y border-border [&>th]:heading [&>th]:h-6 [&>th]:pl-2">
                <th className="w-[84px] !pl-1 text-left">{t("repertoire.move")}</th>
                <th className="w-[56px]">{t("repertoire.share")}</th>
                <th className="truncate text-left">{t("repertoire.results")}</th>
                <th className="hidden w-[62px] @md:table-cell" title={t("repertoire.pointsTitle")}>
                  {t("repertoire.points")}
                </th>
                <th className="w-[58px] pr-1" title={t("repertoire.ownTitle")}>
                  {t("repertoire.own")}
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((m) => (
                <tr
                  key={m.uci}
                  className={cn("h-7 cursor-pointer border-b border-border hover:bg-muted [&>td]:pl-2", chosen?.uci === m.uci && "bg-selected hover:bg-selected")}
                  onClick={() => setPicked(m)}
                >
                  <td className="!pl-0 text-left">
                    <button type="button" aria-pressed={chosen?.uci === m.uci} className="w-full cursor-pointer rounded-sm px-1 text-left font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {label(m)}
                    </button>
                  </td>
                  <td>{m.total ? `${percentText(m.share, num)} %` : "–"}</td>
                  <td>
                    <ResultBar results={m.results} />
                  </td>
                  <td className="hidden @md:table-cell">{m.points === null ? "–" : `${num(Math.round(m.points * 100))} %`}</td>
                  <td className={cn("pr-1", !m.own && "text-muted-foreground")}>{num(m.own)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {explorer.error ? (
            <p role="alert" className="text-destructive">
              {t("common.failed", { reason: explorer.error.message })}
            </p>
          ) : (
            <p className="text-muted-foreground">{moves ? t("repertoire.boardHint") : t("common.loading")}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="default" disabled={!chosen || busy} onClick={() => chosen && onAnswer(gap, chosen)}>
              {chosen ? <SetLabel move={label(chosen)} /> : t("repertoire.answer")}
            </Button>
            <Button onClick={() => openPgn(linePgn(gap.line, chosen), { ply: gap.line.length, flipped: side === "black" })}>
              <ExternalLink aria-hidden="true" />
              {t("repertoire.open")}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => onAnswer(gap, null)}>
              {t("repertoire.dismiss")}
            </Button>
          </div>
          <Games gap={gap} query={query} name={name} examples={explorer.data?.games} />
        </div>
      </div>
    </div>
  );
}

/** Own games with the position, or examples from the reference if there are none. */
function Games({ gap, query, name, examples }: { gap: Gap; query: Query; name?: string; examples?: Explorer["games"] }) {
  const { t, date } = useI18n();
  const { source, collection, player, color, reference } = query;
  const filter = { fen: gap.fen, collection, player, color };
  const own = useRemote(gap.games ? JSON.stringify([source, filter]) : null, (signal) =>
    api.games({ source, filter, sort: "date", descending: true, limit: 8, offset: 0 }, signal),
  );
  const games = gap.games ? own.data?.games : examples;
  if (!games?.length) return null;
  return (
    <section className="mt-1">
      <h4 className="heading border-b border-border pb-1">{!gap.games ? t("repertoire.exampleGames") : name ? t("repertoire.ownGames.other", { name }) : t("repertoire.ownGames.you")}</h4>
      <ul>
        {games.map((g) => (
          <li key={g.id} className="border-b border-border">
            <button
              type="button"
              title={g.event}
              onClick={() => void openGame(gap.games ? source : reference, g.id, { ply: gap.line.length })}
              className="grid h-7 w-full cursor-pointer grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-2 rounded-sm px-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="font-semibold">{g.result === "1/2-1/2" ? "½–½" : g.result.replace("-", "–")}</span>
              <span className="truncate">
                {g.white} – {g.black}
              </span>
              <span className="text-muted-foreground">{date(g.date)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SetLabel({ move }: { move: React.ReactNode }) {
  const { t } = useI18n();
  const [before, after] = t("repertoire.set", { move: "\u0001" }).split("\u0001");
  return (
    <span>
      {before}
      {move}
      {after}
    </span>
  );
}
