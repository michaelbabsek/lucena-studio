import type { GameRow } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { openDialog } from "@/lib/state";
import { openPanel } from "@/workspace/dock";
import { Button } from "@/ui/button";
import { analyseGame, enter } from "./home-actions";
import { scoreText, surname } from "./home-games";

export function Recent({ rows }: { rows: GameRow[] }) {
  const { t, date } = useI18n();
  return (
    <section aria-labelledby="home-recent" className={cn("flex flex-col rounded-xl bg-card p-4 text-card-foreground", !rows.length && "self-start")}>
      <h2 id="home-recent" className="font-display text-xl leading-tight font-extrabold tracking-[-0.02em]">
        {t("home.recent")}
      </h2>
      {rows.length ? (
        <>
          <ul className="mt-2 -mx-2 grid">
            {rows.map((g) => (
              <li key={g.id}>
                <button type="button" onClick={() => analyseGame("mine", g.id)} className="grid w-full cursor-pointer grid-cols-[1fr_auto] gap-x-3 rounded-md px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="truncate font-semibold">
                    {surname(g.white)} – {surname(g.black)}
                  </span>
                  <span className="text-right font-semibold">{scoreText(g.result)}</span>
                  <span className="truncate text-muted-foreground">{g.event}</span>
                  <span className="text-right text-muted-foreground">{date(g.date)}</span>
                </button>
              </li>
            ))}
          </ul>
          <Button className="mt-auto self-start" onClick={() => enter("analyse", () => openPanel("games"))}>
            {t("home.allGames")}
          </Button>
        </>
      ) : (
        <div className="grid gap-5 pt-2">
          <p className="max-w-[44ch] text-[14px] leading-[21px] text-muted-foreground">{t("home.recentEmpty")}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="default" size="large" onClick={() => openDialog({ type: "account" })}>
              {t("home.account")}
            </Button>
            <Button size="large" onClick={() => openDialog({ type: "import" })}>
              {t("home.import")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
