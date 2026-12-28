import { UserRound } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { lookUp, realName } from "./player-lookup";

interface Props {
  name: string;
  /** Database of the game that the name stands in. */
  source?: string;
  className?: string;
}

function useLookUp({ name, source }: Props) {
  const { t } = useI18n();
  return {
    title: t("playerLookup.lookUp", { name }),
    onClick: (e: MouseEvent) => {
      // The row around it opens a game.
      e.stopPropagation();
      void lookUp(name, source);
    },
  };
}

/** A name that opens the player. Engines and missing names stay plain text. */
export function PlayerLink({ children, className, ...who }: Props & { children?: ReactNode }) {
  const action = useLookUp(who);
  const shown = children ?? who.name;
  if (!realName(who.name)) return <span className={cn("truncate", className)}>{shown}</span>;
  return (
    <button type="button" {...action} className={cn("min-w-0 cursor-pointer truncate rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring", className)}>
      {shown}
    </button>
  );
}

/** The same as a small button, for rows in which a click on the name already means something else. */
export function PlayerButton({ className, tabIndex, ...who }: Props & { tabIndex?: number }) {
  const action = useLookUp(who);
  return (
    <button
      type="button"
      {...action}
      aria-label={action.title}
      tabIndex={tabIndex}
      // The list around it would open the game.
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.stopPropagation()}
      className={cn("grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground outline-none hover:bg-border hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", className)}
    >
      <UserRound aria-hidden="true" className="size-3.5" />
    </button>
  );
}
