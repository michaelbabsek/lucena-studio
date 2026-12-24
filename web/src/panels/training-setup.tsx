import { useState } from "react";
import { api } from "@/lib/api";
import { fail } from "@/lib/actions";
import { useI18n } from "@/lib/i18n";
import { openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import { Checkbox, Input, Select } from "@/ui/field";
import type { Deck, Overview } from "./training-api";

const AMOUNTS = [20, 50, 200, 1000];

interface Props {
  deck: Deck;
  data: Overview;
  running: boolean;
  onStart: (deck: Deck, games: number) => void;
  onSaved: () => void;
}

/** Explains the idea, asks who the user is and starts the search. */
export function TrainingSetup({ deck, data, running, onStart, onSaved }: Props) {
  const { t, num } = useI18n();
  const known = data.suggestions.map((s) => s.name);
  const own = data.names.length ? data.names : known.slice(0, 1);
  const [names, setNames] = useState<string[]>(own);
  const [extra, setExtra] = useState("");
  const [amount, setAmount] = useState(50);
  const list = [...data.names.filter((n) => !known.includes(n)).map((name) => ({ name, games: undefined })), ...data.suggestions];
  const wanted = [...new Set([...names, extra.trim()].filter(Boolean))];
  const saved = wanted.length === data.names.length && wanted.every((n) => data.names.includes(n));
  const open = data.games - data.searched;
  const hasGames = known.length > 0;

  const start = async () => {
    try {
      if (!saved) {
        await api.saveSetting("player", wanted);
        onSaved();
      }
      onStart("mine", amount);
    } catch (e) {
      fail(e);
    }
  };
  const classics = data.classics > 0 && (
    <Button variant={deck === "classics" || !hasGames ? "default" : "outline"} disabled={running} onClick={() => onStart("classics", 100)}>
      {t("training.tryClassics")}
    </Button>
  );

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="mx-auto grid max-w-[460px] gap-5 p-5 @lg:py-10">
        <div className="grid gap-2">
          <h2 className="font-display text-2xl leading-tight font-extrabold tracking-tight text-balance">{t("training.setupTitle")}</h2>
          <p className="text-muted-foreground">{t("training.setupText")}</p>
        </div>
        {deck === "classics" ? (
          <div className="grid justify-items-start gap-2">
            <p>{t(data.searched > 0 && data.searched === data.games ? "training.classicsEmpty" : "training.classicsText", { count: data.classics })}</p>
            {data.searched < data.games && classics}
          </div>
        ) : hasGames ? (
          <>
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 font-semibold">{t("training.whoAreYou")}</legend>
              <div className="grid max-h-48 overflow-auto rounded-md border border-border py-1">
                {list.map(({ name, games }) => (
                  <label key={name} className="flex cursor-pointer items-center gap-2 px-2.5 py-1 hover:bg-muted">
                    <Checkbox checked={names.includes(name)} onChange={(e) => setNames((n) => (e.target.checked ? [...n, name] : n.filter((x) => x !== name)))} />
                    <span className="min-w-0 truncate">{name}</span>
                    {games !== undefined && <span className="ml-auto text-muted-foreground">{num(games)}</span>}
                  </label>
                ))}
              </div>
              <Input aria-label={t("training.otherName")} placeholder={t("training.otherName")} value={extra} maxLength={80} onChange={(e) => setExtra(e.target.value)} />
            </fieldset>
            <div className="flex flex-wrap items-center gap-2">
              <Select className="h-8" aria-label={t("training.amount")} value={amount} onChange={(e) => setAmount(Number(e.target.value))}>
                {AMOUNTS.map((n) => (
                  <option key={n} value={n}>
                    {t("training.newest", { count: n })}
                  </option>
                ))}
              </Select>
              <Button className="h-8" variant="default" disabled={running || wanted.length === 0 || (saved && open === 0)} onClick={() => void start()}>
                {t("training.create")}
              </Button>
            </div>
            {saved && data.games > 0 && <p className="text-muted-foreground">{open === 0 ? t("training.allSearched", { games: data.games }) : t("training.searched", { count: data.searched, games: data.games })}</p>}
            {classics && (
              <div className="grid justify-items-start gap-2 border-t border-border pt-4">
                <p className="text-muted-foreground">{t("training.classicsText", { count: data.classics })}</p>
                {classics}
              </div>
            )}
          </>
        ) : (
          <div className="grid gap-3">
            <p>{t("training.noGames")}</p>
            <div className="flex flex-wrap gap-2">
              {classics}
              <Button onClick={() => openDialog({ type: "import" })}>{t("training.import")}</Button>
              <Button onClick={() => openDialog({ type: "account" })}>{t("training.account")}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
