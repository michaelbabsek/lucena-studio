import { Search } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useCollections, useRemote, useSources } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { useMe } from "@/lib/me";
import { Button } from "@/ui/button";
import { Field, Input, Select } from "@/ui/field";
import { namesOf, repertoire, withName } from "./repertoire-data";
import { Message } from "./shared";

export interface Choice {
  source: string;
  collection?: number;
  player: string;
}

/** Chooses whose games are analysed. In the user's own games that is the user, so the name then counts everywhere. */
export function Setup({ choice, onChoose, children }: { choice: Choice; onChoose: (choice: Choice) => void; children?: ReactNode }) {
  const { t } = useI18n();
  const sources = useSources();
  const collections = useCollections();
  const [place, setPlace] = useState(choice.collection === undefined ? choice.source : `mine:${choice.collection}`);
  const [text, setText] = useState(choice.player);
  const [search, setSearch] = useState("");
  useEffect(() => {
    // The text that was there at the beginning is the current player, not a search.
    const timer = setTimeout(() => setSearch(text === choice.player ? "" : (text.split(";").at(-1) ?? "").trim()), 200);
    return () => clearTimeout(timer);
  }, [text, choice.player]);
  const [source = "mine", collection] = place.split(":");
  const names = useRemote(`${source} ${search}`, (signal) => repertoire.players(source, search, signal));
  // Without own games there is still something to look at.
  const example = source === "mine" ? sources.data?.[0] : undefined;
  const examples = useRemote(example ? example.id : null, (signal) => repertoire.players(example?.id ?? "", "", signal));
  const choose = (player: string) => onChoose({ source, collection: collection ? Number(collection) : undefined, player });
  const mine = source === "mine";
  const known = useMe().length > 0;
  // One click must not replace the names the user already has.
  const click = (name: string) => (mine && known ? setText(withName(text, name, text !== choice.player)) : choose(name));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <form
        className="mx-auto grid max-w-[560px] gap-4 px-4 py-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (namesOf(text).length) choose(namesOf(text).join("; "));
        }}
      >
        <div className="grid gap-1.5">
          <h2 className="font-display text-xl font-bold tracking-tight">{t("repertoire.whose")}</h2>
          <p className="max-w-[56ch] text-muted-foreground">{t("repertoire.intro")}</p>
        </div>
        <div className="grid gap-3 @md:grid-cols-2">
          <Field label={t("repertoire.source")}>
            <Select className="h-8 w-full" value={place} onChange={(e) => setPlace(e.target.value)}>
              <optgroup label={t("repertoire.mine")}>
                <option value="mine">{t("repertoire.allMine")}</option>
                {collections.data?.map((c) => (
                  <option key={c.id} value={`mine:${c.id}`}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t("repertoire.public")}>
                {sources.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            </Select>
          </Field>
          <Field label={t("repertoire.name")}>
            <span className="relative">
              <Search aria-hidden="true" className="absolute top-2 left-2.5 size-4 text-muted-foreground" />
              <Input className="pl-8" value={text} placeholder={t("repertoire.namePlaceholder")} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} />
            </span>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="default" disabled={!namesOf(text).length}>
            {t(mine ? "repertoire.thisIsMe" : "repertoire.use")}
          </Button>
          <span className="min-w-48 flex-1 text-pretty text-muted-foreground">
            {mine && `${t("repertoire.nameMine")} `}
            {t("repertoire.nameHint")}
          </span>
        </div>
        {children}
        <section>
          <h3 className="heading mb-1">{t(search ? "repertoire.matching" : "repertoire.frequent")}</h3>
          {names.data?.length === 0 && !names.loading ? (
            <p className="py-2 text-muted-foreground">{t("repertoire.noNames")}</p>
          ) : (
            <Names players={names.data} busy={names.loading} onChoose={click} />
          )}
        </section>
        {example && !search && (
          <section>
            <h3 className="heading mb-1">{t("repertoire.examples", { name: example.name })}</h3>
            <Names players={examples.data?.slice(0, 4)} busy={examples.loading} onChoose={(player) => onChoose({ source: example.id, player })} />
          </section>
        )}
        {names.error && <Message action={{ label: t("common.retry"), run: names.reload }}>{t("common.failed", { reason: names.error.message })}</Message>}
      </form>
    </div>
  );
}

function Names({ players, busy, onChoose }: { players?: { name: string; games: number }[]; busy: boolean; onChoose: (name: string) => void }) {
  const { t, num } = useI18n();
  if (!players) return <p className="py-2 text-muted-foreground">{t("common.loading")}</p>;
  return (
    <ul className="grid @md:grid-cols-2 @md:gap-x-6" aria-busy={busy}>
      {players.map((p) => (
        <li key={p.name} className="border-b border-border">
          <button
            type="button"
            onClick={() => onChoose(p.name)}
            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-sm px-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
            <span className="text-muted-foreground">{num(p.games)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
