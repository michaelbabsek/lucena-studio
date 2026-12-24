import { type ReactNode, useEffect, useState } from "react";
import { useCollections } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { Input, Select } from "@/ui/field";
import { type ExplorerFilter, MASTERS, MINE } from "./explorer-data";

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center gap-1.5">
      <span className="whitespace-nowrap text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** Reports a value shortly after typing ends, and only if it is complete. */
function Typed({ value, valid, commit, ...props }: { value: string; valid: (v: string) => boolean; commit: (v: string) => void; className?: string; placeholder?: string; inputMode?: "numeric" }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const wrong = draft !== "" && !valid(draft);
  useEffect(() => {
    if (draft === value || wrong) return;
    const timer = setTimeout(() => commit(draft), 400);
    return () => clearTimeout(timer);
    // `commit` is new on every render, the draft decides.
  }, [draft, value, wrong]);
  return <Input {...props} value={draft} aria-invalid={wrong} onChange={(e) => setDraft(e.target.value)} onBlur={() => wrong && setDraft(value)} />;
}

export function FilterRow({ source, name, filter, change }: { source: string; name: ReactNode; filter: ExplorerFilter; change: (change: ExplorerFilter) => void }) {
  const { t } = useI18n();
  const collections = useCollections().data ?? [];
  if (source === MASTERS) {
    return <p className="px-2.5 py-1.5 text-muted-foreground">{t("explorer.noFilter")}</p>;
  }
  const active = Object.keys(filter).length > 0;
  return (
    <div role="group" aria-label={t("explorer.filter")} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2.5 py-1.5">
      {name}
      {source === MINE && collections.length > 1 && (
        <Labelled label={t("explorer.collection")}>
          <Select className="max-w-40" value={filter.collection ?? ""} onChange={(e) => change({ collection: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">{t("explorer.all")}</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Labelled>
      )}
      <Labelled label={t("explorer.player")}>
        <Typed className="h-7 w-32" placeholder={t("explorer.playerHint")} value={filter.player ?? ""} valid={(v) => v.trim().length > 1} commit={(v) => change({ player: v.trim() || undefined, ...(v.trim() ? {} : { color: undefined }) })} />
      </Labelled>
      <Labelled label={t("explorer.color")}>
        <Select
          value={filter.color ?? ""}
          disabled={!filter.player}
          title={filter.player ? undefined : t("explorer.colorNeedsPlayer")}
          onChange={(e) => change({ color: (e.target.value || undefined) as ExplorerFilter["color"] })}
        >
          <option value="">{t("explorer.both")}</option>
          <option value="white">{t("common.white")}</option>
          <option value="black">{t("common.black")}</option>
        </Select>
      </Labelled>
      <Labelled label={t("explorer.eloFrom")}>
        <Typed className="h-7 w-14" inputMode="numeric" placeholder="2000" value={String(filter.minElo ?? "")} valid={(v) => /^\d{3,4}$/.test(v)} commit={(v) => change({ minElo: v ? Number(v) : undefined })} />
      </Labelled>
      <Labelled label={t("explorer.yearFrom")}>
        <Typed className="h-7 w-14" inputMode="numeric" placeholder="2020" value={filter.from ?? ""} valid={(v) => /^[12]\d{3}$/.test(v)} commit={(v) => change({ from: v || undefined })} />
      </Labelled>
      {active && (
        <Button variant="ghost" size="small" onClick={() => change({ collection: undefined, player: undefined, color: undefined, minElo: undefined, from: undefined })}>
          {t("explorer.reset")}
        </Button>
      )}
    </div>
  );
}
