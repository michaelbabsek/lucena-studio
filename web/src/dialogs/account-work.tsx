import { useState } from "react";
import { CloudError } from "@/cloud/error";
import { type Key, useI18n } from "@/lib/i18n";

/** Runs one thing at a time and keeps what went wrong. */
export function useWork() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (e) {
      if (!(e instanceof CloudError)) console.error(e);
      setError(e instanceof CloudError ? e.key : "cloud.error.other");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, forget: () => setError(null) };
}

export function Problem({ error }: { error: Key | null }) {
  const { t } = useI18n();
  return error && <p role="alert" className="text-destructive">{t(error)}</p>;
}
