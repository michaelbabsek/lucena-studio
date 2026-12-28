import { Swords } from "lucide-react";
import { boardInfo } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import type { Side } from "./play-rules";
import type { Line } from "./play-session";

/** "Continue from here", the same at every board: asks for an opponent, with this position chosen already. */
export function PlayOn({ fen, line, side, className }: { fen: string; line: () => Line; side: Side; className?: string }) {
  const { t } = useI18n();
  const label = t("play.fromHere");
  return (
    <Button variant="ghost" size="icon" className={className} aria-label={label} title={label} disabled={boardInfo(fen).over} onClick={() => openDialog({ type: "play", line: line(), side })}>
      <Swords />
    </Button>
  );
}
