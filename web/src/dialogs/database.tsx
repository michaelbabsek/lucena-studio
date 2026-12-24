import { useState } from "react";
import { api } from "@/lib/api";
import { useCollections } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { openDialog, refresh, state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Field, Input, Select } from "@/ui/field";
import { CollectionOptions, taken } from "./import-target";

export default function DatabaseDialog(_: object) {
  const { t } = useI18n();
  const { data: collections = [] } = useCollections();
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [error, setError] = useState("");
  const clash = taken(collections, name);
  const create = async () => {
    try {
      const { id } = await api.createCollection(name.trim(), parent ? Number(parent) : undefined);
      state.set({ selection: { source: "mine", filter: { collection: id } } });
      refresh();
      openDialog(null);
    } catch (e) {
      setError(t("common.failed", { reason: e instanceof Error ? e.message : String(e) }));
    }
  };
  return (
    <Dialog
      title={t("dialogs.database.title")}
      description={t("dialogs.database.description")}
      onClose={() => openDialog(null)}
      footer={
        <>
          <Button onClick={() => openDialog(null)}>{t("common.cancel")}</Button>
          <Button type="submit" form="database" variant="default" disabled={!name.trim() || clash}>{t("dialogs.database.create")}</Button>
        </>
      }
    >
      <form id="database" className="grid gap-4" onSubmit={(e) => (e.preventDefault(), void create())}>
        <Field label={t("dialogs.name")}>
          <Input autoFocus maxLength={80} value={name} placeholder={t("dialogs.database.example")} onChange={(e) => setName(e.target.value)} aria-invalid={clash} />
        </Field>
        <Field label={t("dialogs.database.parent")}>
          <Select className="h-8" value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">{t("dialogs.database.noParent")}</option>
            <CollectionOptions collections={collections} />
          </Select>
        </Field>
        {(clash || error) && <p role="alert" className="text-destructive">{clash ? t("dialogs.name.taken") : error}</p>}
      </form>
    </Dialog>
  );
}
