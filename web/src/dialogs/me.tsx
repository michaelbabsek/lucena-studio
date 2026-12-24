import { useState } from "react";
import { fail } from "@/lib/actions";
import { useRemote } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { saveMe, useMe } from "@/lib/me";
import { openDialog, state } from "@/lib/state";
import { training } from "@/panels/training-api";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Checkbox, Field, Input } from "@/ui/field";

const SHOWN = 6;

/** The names that occur most often in the user's games; the first one is nearly always the user. */
export function useFrequentNames(wanted: boolean) {
  const revision = state.use((s) => s.revision);
  return useRemote(wanted ? `names ${revision}` : null, async (signal) => (await training.overview({ deck: "mine", threshold: 15 }, signal)).suggestions).data ?? [];
}

/** Asks once under which names the user plays. */
export default function MeDialog() {
  const { t, num } = useI18n();
  const known = useMe();
  const frequent = useFrequentNames(true);
  const [names, setNames] = useState<readonly string[]>(known);
  const [extra, setExtra] = useState("");
  const list = [...known.filter((name) => !frequent.some((f) => f.name === name)).map((name) => ({ name, games: undefined })), ...frequent.slice(0, SHOWN)];
  const save = async () => {
    try {
      await saveMe([...names, extra]);
      openDialog(null);
    } catch (e) {
      fail(e);
    }
  };
  return (
    <Dialog
      title={t("dialogs.me.title")}
      description={t("dialogs.me.text")}
      onClose={() => openDialog(null)}
      footer={
        <>
          <Button onClick={() => openDialog(null)}>{t("common.cancel")}</Button>
          <Button type="submit" form="me" variant="default">
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="me" className="grid gap-4" onSubmit={(e) => (e.preventDefault(), void save())}>
        {list.length > 0 && (
          <fieldset className="grid gap-0.5">
            <legend className="heading pb-1.5">{t("dialogs.me.frequent")}</legend>
            {list.map(({ name, games }) => (
              <label key={name} className="flex min-h-7 cursor-pointer items-center gap-2 rounded-md px-1.5 hover:bg-muted">
                <Checkbox checked={names.includes(name)} onChange={(e) => setNames(e.target.checked ? [...names, name] : names.filter((n) => n !== name))} />
                <span className="truncate">{name}</span>
                {games !== undefined && <span className="ml-auto text-muted-foreground">{num(games)}</span>}
              </label>
            ))}
          </fieldset>
        )}
        <Field label={t(list.length ? "dialogs.me.other" : "dialogs.me.yours")}>
          <Input maxLength={80} value={extra} placeholder={t("dialogs.me.example")} onChange={(e) => setExtra(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}
