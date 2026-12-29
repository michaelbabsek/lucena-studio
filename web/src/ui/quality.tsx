import { Check, Star } from "lucide-react";
import { cn } from "@/lib/cn";
import { type Quality, SYMBOLS } from "@/lib/quality";

/** The quality of a move as a coloured disc. Its symbol says the same without the colour; `label` names it where no text does. */
export function QualityMark({ quality, label, className }: { quality: Quality; label?: string; className?: string }) {
  const Icon = quality === "best" ? Star : Check;
  return (
    <span
      {...(label ? { role: "img", "aria-label": label, title: label } : { "aria-hidden": true })}
      data-quality={quality}
      className={cn("inline-flex size-4 shrink-0 items-center justify-center rounded-full align-[-2px] text-[10px] leading-none font-bold ring-1 ring-foreground/20", className)}
      style={{ background: `var(--move-${quality})`, color: `var(--move-${quality}-ink)` }}
    >
      {SYMBOLS[quality]?.text ?? <Icon aria-hidden="true" className="size-[68%]" strokeWidth={3.5} fill={quality === "best" ? "currentColor" : "none"} />}
    </span>
  );
}
