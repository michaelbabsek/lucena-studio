import { Fragment } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { San } from "@/ui/san";
import { type Gap, type Move, linePgn, moveLabel, percentText, slot, splitSlots } from "./repertoire-data";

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

/** Points in the reference as three parts, like in the explorer. */
export function ResultBar({ results }: { results: [number, number, number] }) {
  const { num } = useI18n();
  const total = results[0] + results[1] + results[2];
  if (!total) return <span className="text-muted-foreground">–</span>;
  const ink = ["#2a0a0e", "#2a0a0e", "#f3ecdf"];
  return (
    <span className="flex h-4 overflow-hidden rounded-[4px] border border-border text-[10.5px] leading-[14px]">
      {results.map((n, i) => {
        const share = Math.round((n / total) * 100);
        return (
          <span key={i} className="overflow-hidden text-center" style={{ width: `${(n / total) * 100}%`, background: `var(--${["win", "draw", "loss"][i]})`, color: ink[i] }}>
            {share >= 14 ? num(share) : ""}
          </span>
        );
      })}
    </span>
  );
}

/** Why the position is in the list, in one or two sentences. `name` is missing if the games are the user's own. */
export function Why({ gap, name }: { gap: Gap; name?: string }) {
  const { t, num } = useI18n();
  const who = name ? "other" : "you";
  const last = gap.line.at(-1);
  const before = gap.line.slice(0, -1);
  const ply = gap.line.length;
  const share = percentText(gap.share, num);
  const percent = (n: number | null) => num(Math.round((n ?? 0) * 100));
  const answer = gap.reason === "strayed" ? gap.answer : gap.moves[0];
  const slots = { line: slot("line"), move: slot("move"), own: slot("own"), name: name ?? "" };
  const shown: Record<string, Move[]> = { line: before, move: last ? [last] : [], own: answer ? [answer] : [] };
  const first = gap.share < 0.01 ? t("repertoire.rare", slots) : before.length ? t("repertoire.after", { ...slots, share }) : t("repertoire.opens", { ...slots, share });
  const values = { ...slots, games: gap.games, count: gap.moves.length, score: percent(gap.score), expected: percent(gap.expected) };
  const second =
    gap.reason === "missing"
      ? t(`repertoire.missing${Math.min(gap.games, 2) as 0 | 1 | 2}.${who}`, values)
      : gap.reason === "strayed"
        ? t(`repertoire.strayed.${who}`, { ...values, games: gap.strayed[0], strayed: gap.strayed[1] })
        : t(`repertoire.${gap.reason}.${who}`, values);
  return (
    <p className="text-[15px] leading-[22px] text-pretty">
      {splitSlots(`${first} ${second}`).map((part, i) =>
        i % 2 ? (
          <span key={i} className="font-semibold">
            <Moves moves={shown[part] ?? []} ply={part === "line" ? 0 : part === "move" ? ply - 1 : ply} />
          </span>
        ) : (
          part
        ),
      )}
    </p>
  );
}

/** Like `Line`, without a trailing space, for use inside a sentence. */
export function Moves({ moves, ply }: { moves: Move[]; ply: number }) {
  return moves.map((m, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span className="whitespace-nowrap">
        {moveLabel(ply + i, i === 0)}
        <San san={m.san} />
      </span>
    </Fragment>
  ));
}
