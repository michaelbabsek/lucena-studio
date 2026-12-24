import { useState } from "react";
import { api } from "@/lib/api";
import { useCollections } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { openDialog, refresh } from "@/lib/state";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Field, Input } from "@/ui/field";
import { taken } from "./import-target";

export default function RenameDialog({ id, name: old }: { id: number; name: string }) {
  const { t } = useI18n();
  const { data: collections } = useCollections();
  const [name, setName] = useState(old);
  const [error, setError] = useState("");
  const clash = taken(collections, name, id);
  const rename = async () => {
    if (name.trim() === old) return openDialog(null);
    try {
      await api.renameCollection(id, name.trim());
      refresh();
      openDialog(null);
    } catch (e) {
      setError(t("common.failed", { reason: e instanceof Error ? e.message : String(e) }));
    }
  };
  return (
    <Dialog
      title={t("dialogs.rename.title")}
      onClose={() => openDialog(null)}
      footer={
        <>
          <Button onClick={() => openDialog(null)}>{t("common.cancel")}</Button>
          <Button type="submit" form="rename" variant="default" disabled={!name.trim() || clash}>{t("common.rename")}</Button>
        </>
      }
    >
      <form id="rename" className="grid gap-2" onSubmit={(e) => (e.preventDefault(), void rename())}>
        <Field label={t("dialogs.name")}>
          <Input autoFocus maxLength={80} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} aria-invalid={clash} />
        </Field>
        {(clash || error) && <p role="alert" className="text-destructive">{clash ? t("dialogs.name.taken") : error}</p>}
      </form>
    </Dialog>
  );
}
