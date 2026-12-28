import { cn } from "@/lib/cn";
import type { Colour } from "./report-score";

export const Swatch = ({ colour }: { colour: Colour }) => (
  <i aria-hidden="true" className={cn("inline-block size-2.5 shrink-0 rounded-[3px] border border-muted-foreground/60", colour === "white" ? "bg-(--win)" : "bg-(--loss)")} />
);
