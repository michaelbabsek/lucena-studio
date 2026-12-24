import { type Collection, api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { refresh, state } from "@/lib/state";
import { Input, Select } from "@/ui/field";

/** An existing database, or the name of one that is created when the import starts. */
export type Target = number | { create: string };

/** Children follow their parent. */
export function nested(collections: Collection[]): (Collection & { depth: number })[] {
  const under = (parent: number | null, depth: number): (Collection & { depth: number })[] =>
    collections.filter((c) => c.parent === parent).flatMap((c) => [{ ...c, depth }, ...under(c.id, depth + 1)]);
  return under(null, 0);
}

export function CollectionOptions({ collections }: { collections: Collection[] }) {
  const { num } = useI18n();
  return nested(collections).map((c) => (
    <option key={c.id} value={c.id}>
      {`${"\u2003".repeat(c.depth)}${c.name} (${num(c.games)})`}
    </option>
  ));
}

export const taken = (collections: Collection[] | undefined, name: string, except?: number) =>
  !!collections?.some((c) => c.name.toLowerCase() === name.trim().toLowerCase() && c.id !== except);

/** The database that is open in the game list, otherwise the first one. */
export function defaultTarget(collections: Collection[], suggestion: string): Target {
  const { source, filter } = state.get().selection;
  const open = source === "mine" ? collections.find((c) => c.id === filter.collection) : undefined;
  return open?.id ?? collections[0]?.id ?? { create: suggestion };
}

export async function resolveTarget(target: Target): Promise<number> {
  if (typeof target === "number") return target;
  const { id } = await api.createCollection(target.create.trim());
  refresh();
  return id;
}

export function TargetPicker({ target, onChange, collections, suggestion }: { target: Target; onChange: (t: Target) => void; collections: Collection[]; suggestion: string }) {
  const { t } = useI18n();
  const create = typeof target === "object";
  const clash = create && taken(collections, target.create);
  return (
    <div className="grid gap-1.5">
      <label htmlFor="import-target" className="font-semibold">{t("dialogs.target")}</label>
      <div className="grid gap-2 sm:grid-cols-2">
        <Select id="import-target" className="h-8 w-full" value={create ? "new" : target} onChange={(e) => onChange(e.target.value === "new" ? { create: suggestion } : Number(e.target.value))}>
          <CollectionOptions collections={collections} />
          <option value="new">{t("dialogs.target.new")}</option>
        </Select>
        {create && (
          <Input autoFocus aria-label={t("dialogs.name")} placeholder={t("dialogs.name")} maxLength={80} value={target.create} onFocus={(e) => e.target.select()} onChange={(e) => onChange({ create: e.target.value })} aria-invalid={clash} />
        )}
      </div>
      {clash && <p role="alert" className="text-destructive">{t("dialogs.name.taken")}</p>}
    </div>
  );
}
