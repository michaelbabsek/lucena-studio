import { Pencil } from "lucide-react";
import type { ListedGame } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { openDialog } from "@/lib/state";
import { Button } from "@/ui/button";

/** Only games of the user can be changed. */
export function editGame(game: Pick<ListedGame, "source" | "id"> | undefined): boolean {
  if (game?.source !== "mine") return false;
  openDialog({ type: "edit", id: game.id });
  return true;
}

/** Takes the place of the date, as wide as `className` says, in a row that is pointed at. The key E does the same. */
export function EditButton({ game, className }: { game: ListedGame; className: string }) {
  const { t } = useI18n();
  if (game.source !== "mine") return null;
  return (
    <span className={cn("absolute inset-y-0 right-0 hidden items-center justify-end bg-inherit pr-1.5 group-hover/row:flex", className)}>
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        tabIndex={-1}
        aria-label={t("games.edit")}
        title={`${t("games.edit")} (E)`}
        onClick={(e) => {
          e.stopPropagation();
          editGame(game);
        }}
      >
        <Pencil />
      </Button>
    </span>
  );
}
