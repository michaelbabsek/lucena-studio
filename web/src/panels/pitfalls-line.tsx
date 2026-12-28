import { ArrowLeft, ChevronDown, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { San } from "@/ui/san";
import { Facts, Gain } from "./pitfalls-list";
import { type PitLine, type Place, labelled, progress, stepAt } from "./pitfalls-logic";
import { Figure, Moves, Replies, signed } from "./pitfalls-parts";

interface Props {
  place: Place;
  line: PitLine;
  /** Position in the list, counted from 0. */
  index: number;
  count: number;
  /** What the board shows. */
  now: Place;
  /** Plays these moves on the board, from the searched position on. */
  go: (ucis: string[]) => void;
  onBack: () => void;
  onOther: (by: 1 | -1) => void;
}

/** One line, move by move together with the board, and what opponents answer at every point. */
export function LineView({ place, line, index, count, now, go, onBack, onOther }: Props) {
  const { t, num, language } = useI18n();
  const ucis = line.moves.map((m) => m.uci);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => frame.current?.focus({ preventScroll: true }), []);

  // The board leads. If it shows something else, the place where it was last stays.
  const seen = progress(place, ucis, now);
  const last = useRef(1);
  if (seen) last.current = seen.at;
  const at = Math.min(last.current, ucis.length);
  const step = stepAt(line, at);
  const before = ucis.slice(0, step?.at ?? 0);
  const heading = before.length ? labelled(place.fen, before, before.length - 1)[0] : undefined;
  // One move back from an answer beside the line is the line again.
  const beside = !!seen?.reply;
  const back = beside ? at : at - 1;
  const to = (ply: number) => go(ucis.slice(0, Math.max(0, Math.min(ucis.length, ply))));

  const keys = (e: KeyboardEvent) => {
    const run = { ArrowLeft: () => to(back), ArrowRight: () => to(at + 1), ArrowUp: () => to(0), ArrowDown: () => to(ucis.length), Home: () => to(0), End: () => to(ucis.length), PageUp: () => index > 0 && onOther(-1), PageDown: () => index < count - 1 && onOther(1), Escape: onBack }[e.key];
    if (!run || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  const walk = [
    ["first", ChevronFirst, 0, at === 0 && !beside],
    ["backward", ChevronLeft, back, at === 0 && !beside],
    ["forward", ChevronRight, at + 1, at === ucis.length],
    ["last", ChevronLast, ucis.length, at === ucis.length && !beside],
  ] as const;
  // The answer on the board: the one with which the game left the line, or the next move of the line itself.
  const current = step && (seen?.reply && seen.at === step.at ? seen.reply : at > step.at ? ucis[step.at] : undefined);

  return (
    <div
      ref={frame}
      tabIndex={-1}
      role="group"
      aria-label={t("pitfalls.col.line")}
      className="flex min-h-48 flex-1 flex-col outline-none"
      onKeyDown={keys}
      onClick={(e) => {
        const moves = (e.target as Element).closest<HTMLElement>("[data-moves]")?.dataset.moves;
        if (moves) go(moves.split(" "));
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-1.5 py-1">
        <span className="flex items-center">
          <Button size="icon" variant="ghost" aria-label={t("pitfalls.list")} title={`${t("pitfalls.list")} (Esc)`} onClick={onBack}>
            <ArrowLeft />
          </Button>
          <Button size="icon" variant="ghost" disabled={index <= 0} aria-label={t("pitfalls.previous")} title={t("pitfalls.previous")} onClick={() => onOther(-1)}>
            <ChevronUp />
          </Button>
          <Button size="icon" variant="ghost" disabled={index >= count - 1} aria-label={t("pitfalls.next")} title={t("pitfalls.next")} onClick={() => onOther(1)}>
            <ChevronDown />
          </Button>
          <span className="px-1 text-muted-foreground tabular-nums">{t("pitfalls.place", { at: index + 1, count })}</span>
        </span>
        <span className="ml-auto flex items-center gap-x-3 pr-1">
          <Gain line={line} className="text-[15px] font-semibold" />
          <Facts line={line} />
        </span>
      </div>
      <div className="flex shrink-0 items-start gap-2 border-b border-border px-1.5 py-1">
        <span className="flex shrink-0">
          {walk.map(([name, Icon, ply, off]) => (
            <Button key={name} size="icon" variant="ghost" className="w-6" disabled={off} aria-label={t(`pitfalls.${name}`)} title={t(`pitfalls.${name}`)} onClick={() => to(ply)}>
              <Icon />
            </Button>
          ))}
        </span>
        <p className="min-w-0 py-1 leading-5">
          <Moves fen={place.fen} ucis={ucis} current={seen && !seen.reply ? at : undefined} />
        </p>
      </div>
      {step && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <h4 className="flex items-baseline gap-x-3 px-2.5 pt-1.5 pb-0.5">
            <span className="font-semibold">
              {heading ? (
                <>
                  {t("pitfalls.after")} {heading.label}
                  <San san={heading.san} />
                </>
              ) : (
                t("pitfalls.now")
              )}
            </span>
            <Figure shown label={t("pitfalls.mistakes")}>
              {t("pitfalls.percent", { percent: num(Math.round(step.mistake)) })}
            </Figure>
            <Figure shown label={t("pitfalls.given")} hint={t("pitfalls.givenHint")}>
              {signed(step.gain, language)}
            </Figure>
          </h4>
          <Replies fen={place.fen} before={before} replies={step.replies} next={ucis[step.at]} current={current} />
        </div>
      )}
    </div>
  );
}
