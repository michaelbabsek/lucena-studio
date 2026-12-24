import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Select } from "@/ui/field";

/** Outer frame of every window: a column whose middle part scrolls. */
export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("@container flex h-full min-h-0 flex-col bg-card text-card-foreground", className)}>{children}</div>;
}

export function Toolbar({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b border-border px-2.5 py-1.5", className)}>{children}</div>;
}

export function Footer({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("flex min-h-9 shrink-0 items-center gap-2 border-t border-border px-2.5 py-1.5 text-muted-foreground", className)}>{children}</div>;
}

/** Chooses the linked board. Belongs at the right end of the toolbar. */
export function BoardSelect({ value, onChange }: { value: number; onChange: (board: number) => void }) {
  const { t } = useI18n();
  const boards = state.use((s) => s.boards);
  const numbers = [...new Set([...Object.keys(boards).map(Number), value])].sort((a, b) => a - b);
  return (
    <Select className="ml-auto" aria-label={t("common.boardOf")} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {numbers.map((n) => (
        <option key={n} value={n}>
          {t("common.board", { number: n })}
        </option>
      ))}
    </Select>
  );
}

/** Empty and error states: one sentence and what to do next. */
export function Message({ children, action }: { children: ReactNode; action?: { label: string; run: () => void } }) {
  return (
    <div className="grid flex-1 place-content-center justify-items-center gap-3 p-6 text-center text-muted-foreground">
      <p className="max-w-[42ch] text-balance">{children}</p>
      {action && <Button onClick={action.run}>{action.label}</Button>}
    </div>
  );
}
