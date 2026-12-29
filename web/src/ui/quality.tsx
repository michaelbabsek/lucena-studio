import { Check, CheckCheck } from "lucide-react";
import { cn } from "@/lib/cn";
import { type Quality, SYMBOLS } from "@/lib/quality";

interface Props {
  quality: Quality;
  /** Names it where no text does. */
  label?: string;
  /** Without the colour, for a background that is not that of a card. */
  plain?: boolean;
  className?: string;
}

/** The quality of a move as a coloured symbol, which says the same without its colour. */
export function QualityMark({ quality, label, plain, className }: Props) {
  const Icon = quality === "best" ? CheckCheck : Check;
  return (
    <span
      {...(label ? { role: "img", "aria-label": label, title: label } : {})}
      data-quality={quality}
      className={cn("inline-block shrink-0 font-bold", className)}
      style={plain ? undefined : { color: `var(--move-${quality})` }}
    >
      {SYMBOLS[quality]?.text ?? <Icon aria-hidden="true" className="inline size-4 align-[-3px]" strokeWidth={2.75} />}
    </span>
  );
}
