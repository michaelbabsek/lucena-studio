import { type ReactNode, useEffect, useState } from "react";
import { type Key, useI18n } from "@/lib/i18n";
import { OnlineError, mastersPause } from "@/lib/online";
import { Button } from "@/ui/button";

export function useProblem() {
  const { t } = useI18n();
  return (e: unknown) => {
    if (e instanceof OnlineError) return t(`explorer.online.${e.code}` as Key);
    return t("common.failed", { reason: e instanceof Error ? e.message : String(e) });
  };
}

export function State({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="grid min-h-full place-content-center justify-items-center gap-3 p-4 text-center text-muted-foreground">
      <p className="max-w-[46ch] text-balance">{children}</p>
      {actions && <div className="flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}

/** Explains an error. After a rate limit the button counts down until Lichess may be asked again. */
export function Problem({ error, retry }: { error: Error; retry: () => void }) {
  const { t } = useI18n();
  const problem = useProblem();
  const limited = error instanceof OnlineError && error.code === "limit";
  const [left, setLeft] = useState(() => (limited ? mastersPause() : 0));
  useEffect(() => {
    if (!limited) return;
    const timer = setInterval(() => setLeft(mastersPause()), 500);
    return () => clearInterval(timer);
  }, [limited]);
  const seconds = limited ? Math.ceil(left / 1000) : 0;
  return (
    <State
      actions={
        <Button disabled={seconds > 0} onClick={retry}>
          {seconds > 0 ? t("explorer.retryIn", { seconds }) : t("common.retry")}
        </Button>
      }
    >
      <span role="alert">{problem(error)}</span>
    </State>
  );
}
