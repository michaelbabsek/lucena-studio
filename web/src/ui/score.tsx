import { cn } from "@/lib/cn";
import { formatScore } from "@/lib/engine";

/** An evaluation from White's point of view, in the colour of the side that is better: white, black, or grey for equal. */
export function ScoreChip({ value, title, className }: { value: { cp: number | null; mate: number | null }; title?: string; className?: string }) {
  const lead = value.mate ?? value.cp ?? 0;
  const colours = lead > 0 ? "border-border bg-(--win) text-black" : lead < 0 ? "border-muted-foreground/60 bg-(--score-black) text-white" : "border-transparent bg-(--result-draw) text-(--result-draw-ink)";
  return (
    <span title={title} className={cn("inline-block min-w-12 rounded-[5px] border px-1 text-center leading-[18px] font-semibold", colours, className)}>
      {value.mate === 0 ? "#" : formatScore(value)}
    </span>
  );
}
