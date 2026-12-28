import { type ComponentProps, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { Input } from "@/ui/field";

interface DraftProps extends Omit<ComponentProps<"input">, "value" | "onChange"> {
  value: string;
  onCommit: (value: string) => void;
  /** Returns null for text that is not usable yet. */
  parse?: (text: string) => string | null;
}

/** A text field that applies itself shortly after typing stops. */
export function DraftInput({ value, onCommit, parse = (t) => t.trim(), className, ...props }: DraftProps) {
  const [draft, setDraft] = useState(value);
  const sent = useRef(value);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  const parsed = draft.trim() ? parse(draft) : "";
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setDraft(value);
  }, [value]);
  useEffect(() => {
    if (parsed === null || parsed === sent.current) return;
    const timer = setTimeout(() => {
      sent.current = parsed;
      commit.current(parsed);
    }, 250);
    return () => clearTimeout(timer);
  }, [parsed]);
  return <Input className={cn("h-7 px-2", parsed === null && "border-destructive", className)} aria-invalid={parsed === null || undefined} value={draft} onChange={(e) => setDraft(e.target.value)} {...props} />;
}
