import { useI18n } from "@/lib/i18n";
import { MiniBoard } from "@/ui/chessboard";
import { San } from "@/ui/san";
import { analyseGame } from "./home-actions";
import { type Show, moveLabel, place, scoreText, surname } from "./home-games";
import { header } from "@/lib/game";

const pair = "home-pair group cursor-pointer text-left outline-none focus-visible:z-10 focus-visible:ring-3 focus-visible:ring-(--active)";

/** Every classic at its famous moment. Boards and captions form a checkerboard. */
export function Classics({ shows, lucena }: { shows: Show[]; lucena: Show | undefined }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="home-classics" className="home-width pt-16">
      <h2 id="home-classics" className="font-display text-[clamp(26px,2.6cqw,44px)] leading-none font-extrabold tracking-[-0.03em]">
        {t("home.classics")}
      </h2>
      <p className="mt-2.5 mb-6 text-bar-foreground/75">{t("home.classicsHint")}</p>
      <div className="home-checker overflow-hidden rounded-xl">
        {shows.map((show) => {
          const { row, moves, key, source, tree } = show;
          const move = moves[key - 1];
          return (
            <button key={row.id} type="button" className={pair} onClick={() => analyseGame(source, row.id, key)}>
              <MiniBoard fen={move?.fen ?? tree.start} lastMove={move?.uci} />
              <span className="flex flex-col bg-[#4c0008] p-[7%] transition-colors group-hover:bg-[#3d0007]">
                <span className="font-display text-[clamp(14px,1.25cqw,21px)] leading-[1.15] font-bold">
                  <span className="line-clamp-1">{surname(row.white)}</span>
                  <span className="line-clamp-2">{surname(row.black)}</span>
                </span>
                <span className="mt-1.5 line-clamp-1 text-bar-foreground/70">
                  {place(header(tree, "Site"))} {row.date.slice(0, 4)}
                </span>
                <span className="mt-auto flex items-baseline justify-between font-medium">
                  <span>
                    {moveLabel(key)}
                    {move && <San san={move.san} />}
                  </span>
                  <span className="text-bar-foreground/70">{scoreText(row.result)}</span>
                </span>
              </span>
            </button>
          );
        })}
        {lucena && (
          <button type="button" className={pair} onClick={() => analyseGame(lucena.source, lucena.row.id)}>
            <MiniBoard fen={lucena.tree.start} />
            <span className="flex flex-col bg-bar-foreground p-[7%] text-(--wine)">
              <span className="font-display text-[clamp(14px,1.25cqw,21px)] leading-[1.15] font-bold">{t("home.lucena")}</span>
              <span className="mt-1.5 text-[clamp(11px,0.92cqw,15px)] leading-[1.35]">{t("home.lucenaStory")}</span>
            </span>
          </button>
        )}
      </div>
    </section>
  );
}
