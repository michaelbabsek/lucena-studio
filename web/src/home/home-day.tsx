import { useState } from "react";
import { openPosition } from "@/lib/actions";
import { describeLine } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { MiniBoard } from "@/ui/chessboard";
import { San } from "@/ui/san";
import { enter, playOut } from "./home-actions";
import { type Endgame, dayNumber, endgames, pick } from "./home-endgames";

const link =
  "cursor-pointer rounded-sm underline decoration-bar-foreground/40 underline-offset-4 outline-none hover:decoration-bar-foreground focus-visible:ring-2 focus-visible:ring-bar-foreground";

export function PositionOfTheDay({ today }: { today: Date }) {
  const { t, language } = useI18n();
  const [skipped, setSkipped] = useState(0);
  const [open, setOpen] = useState(false);
  const { id, fen, goal, solution } = pick(endgames, dayNumber(today) + skipped) as Endgame;
  const side = t(fen.split(" ")[1] === "b" ? "common.black" : "common.white");
  const first = describeLine(fen, [solution])[0];
  return (
    <section aria-labelledby="home-day" className="grid gap-x-7 gap-y-5 @min-[620px]/home:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <MiniBoard fen={fen} className="overflow-hidden rounded-xl" />
      <div className="flex flex-col items-start">
        <p className="heading text-bar-foreground/75!">
          {skipped ? t("home.practicePosition") : `${t("home.day")} · ${today.toLocaleDateString(language, { day: "numeric", month: "long" })}`}
        </p>
        <h2 id="home-day" className="mt-2 font-display text-[clamp(28px,3cqw,52px)] leading-none font-extrabold tracking-[-0.035em] text-balance">
          {t(`home.endgame.${id}` as Key)}
        </h2>
        <p className="mt-3 text-[clamp(15px,1.15cqw,20px)] leading-[1.45] font-medium">{t(goal === "win" ? "home.toWin" : "home.toDraw", { side })}</p>
        <div className="mt-3 flex gap-5">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={link}>
            {t(open ? "home.hideIdea" : "home.showIdea")}
          </button>
          <button type="button" onClick={() => (setSkipped(skipped + 1), setOpen(false))} className={link}>
            {t("home.another")}
          </button>
        </div>
        <p className={cn("mt-2 max-w-[46ch] text-[clamp(14px,0.95cqw,17px)] leading-[1.5] text-bar-foreground/85", !open && "invisible")}>
          {first && (
            <strong className="mr-1.5 text-bar-foreground">
              {first.label}
              <San san={first.san} />
            </strong>
          )}
          {t(`home.endgame.${id}.idea` as Key)}
        </p>
        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          <button type="button" onClick={() => playOut(fen)} className="h-9 cursor-pointer rounded-md bg-bar-foreground px-4 text-sm font-semibold text-(--wine) outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-bar-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-(--wine)">
            {t("home.playOut")}
          </button>
          <Button variant="bar" size="large" onClick={() => enter("analyse", () => openPosition(fen, { newBoard: true }))}>
            {t("home.analysePosition")}
          </Button>
        </div>
      </div>
    </section>
  );
}
