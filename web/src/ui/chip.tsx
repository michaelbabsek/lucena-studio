import { cn } from "@/lib/cn";

const CODES: Record<string, string> = { stockfish: "SF", maia: "MA", lc0: "LC", masters: "ME", broadcasts: "BR", lichess: "LI" };
const COLOURS: Record<string, string> = { broadcasts: "masters" };

/** Every engine and database keeps its colour and its two letters everywhere. */
export function Chip({ kind, className }: { kind: string; className?: string }) {
  const code = CODES[kind];
  if (!code) return null;
  const colour = COLOURS[kind] ?? kind;
  return (
    <span aria-hidden="true" className={cn("rounded-[4px] px-1 font-mono text-[10px] leading-4", className)} style={{ background: `var(--data-${colour})`, color: `var(--data-${colour}-ink)` }}>
      {code}
    </span>
  );
}
