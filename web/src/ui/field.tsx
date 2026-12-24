import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

const base = "rounded-md border border-border bg-card text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(base, "h-8 w-full min-w-0 px-2.5 placeholder:text-muted-foreground", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(base, "w-full resize-none p-2.5 placeholder:text-muted-foreground", className)} {...props} />;
}

/** The browser's own list: it also works in windows that were moved out of the page. */
export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(base, "h-7 cursor-pointer pr-1 pl-2", className)} {...props} />;
}

export function Checkbox({ className, ...props }: Omit<ComponentProps<"input">, "type">) {
  return <input type="checkbox" className={cn("size-3.5 cursor-pointer accent-primary outline-none focus-visible:ring-2 focus-visible:ring-ring", className)} {...props} />;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="font-semibold">{label}</span>
      {children}
      {hint && <span className="text-muted-foreground">{hint}</span>}
    </label>
  );
}
