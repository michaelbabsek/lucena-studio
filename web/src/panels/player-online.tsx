import { RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { type Account, SERVICES, accounts, keyOfAccount, loadAccounts } from "@/dialogs/import-accounts";
import { Bar } from "@/dialogs/import-progress";
import { api } from "@/lib/api";
import { useRemote } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { type Service, validName } from "@/lib/online";
import { ONLINE, type Who, labelOf, loadPeople, people, personOf, sameMember } from "@/lib/people";
import { notify, state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Checkbox, Input, Select } from "@/ui/field";
import { cancel, dismiss, keyOnline, lookUp, lookupOf, lookups, memberOf, removeAccount, updateAccount, watch } from "./player-online-data";

const BOTH: Service[] = ["lichess", "chesscom"];
const PERIODS = [
  { months: 3, label: "playerOnline.months3" },
  { months: 12, label: "playerOnline.months12" },
  { months: 0, label: "playerOnline.everything" },
] as const;

/** An account while its games arrive, and how that ended. */
function Progress({ service, name }: { service: Service; name: string }) {
  const { t, date } = useI18n();
  const key = keyOnline(service, name);
  const running = accounts.use((s) => s.running[key]);
  const outcome = accounts.use((s) => s.outcome[key]);
  const job = state.use((s) => s.jobs.find((j) => j.id === running?.job));
  const fetched = job ? job.imported + job.duplicates + job.failed : 0;
  if (!running) return outcome?.text ? <p role={outcome.error ? "alert" : "status"} className={outcome.error ? "text-destructive" : "text-muted-foreground"}>{outcome.text}</p> : null;
  const stopping = running.abort.signal.aborted;
  return (
    <div className="grid gap-1.5">
      <Bar label={`${SERVICES[service]}: ${name}`} value={fetched && job ? job.progress : null} />
      <p role="status" className="text-muted-foreground">
        {stopping ? t("dialogs.account.stopping") : fetched ? t("dialogs.account.progress", { count: fetched, date: date(running.day.slice(0, 7)) }) : t("dialogs.account.asking", { service: SERVICES[service] })}
      </p>
    </div>
  );
}

function CancelButton({ service, name }: { service: Service; name: string }) {
  const { t } = useI18n();
  const running = accounts.use((s) => s.running[keyOnline(service, name)]);
  return running ? <Button disabled={running.abort.signal.aborted} onClick={() => cancel([service], name)}>{t("common.cancel")}</Button> : null;
}

function AccountRow({ account, games, onShow }: { account: Account; games: number; onShow?: () => void }) {
  const { t, date } = useI18n();
  const { service, name } = account;
  const running = accounts.use((s) => !!s.running[keyOfAccount(account)]);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const day = (ms: number) => date(new Date(ms).toISOString().slice(0, 10));
  const failed = (e: unknown) => notify(t("common.failed", { reason: e instanceof Error ? e.message : String(e) }), true);
  return (
    <li className="grid gap-1.5 py-2.5">
      <div className="flex min-h-7 flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-40">
          {onShow ? (
            <button type="button" title={t("playerOnline.showName", { name })} className="cursor-pointer rounded font-semibold underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={onShow}>{name}</button>
          ) : (
            <span className="font-semibold">{name}</span>
          )}{" "}
          <span className="text-muted-foreground">{SERVICES[service]}</span>
          <p className="text-muted-foreground">
            {t("playerOnline.stored", { games: games === 1 ? t("dialogs.oneGame") : t("dialogs.games", { count: games }), date: day(account.since) })}
            {account.from !== undefined && ` · ${t("playerOnline.sinceDay", { date: date(new Date(account.from).toISOString().slice(0, 7)) })}`}
          </p>
        </div>
        <CancelButton service={service} name={name} />
        {!running && (
          <>
            <Button title={t("playerOnline.updateHint")} onClick={() => void updateAccount(account).catch(failed)}>
              <RefreshCw />
              {t("playerOnline.update")}
            </Button>
            <Button variant="ghost" aria-expanded={asking} onClick={() => setAsking(!asking)}>
              <Trash2 />
              {t("playerOnline.remove")}
            </Button>
          </>
        )}
      </div>
      {asking && !running && (
        <div role="group" aria-label={t("playerOnline.remove")} className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-2.5 py-2">
          <p className="min-w-40 flex-1">{t("playerOnline.removeAsk", { count: games, name })}</p>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              removeAccount(account).catch(failed).finally(() => setBusy(false));
            }}
          >
            {t("common.delete")}
          </Button>
          <Button autoFocus onClick={() => setAsking(false)}>{t("common.cancel")}</Button>
        </div>
      )}
      <Progress service={service} name={name} />
    </li>
  );
}

/** Gets the games of somebody's accounts and adds them to the person, or makes a new one. */
export function PlayerOnline({ who, name: wanted = "", onDone }: { who?: Who; /** Already typed in a search. */ name?: string; onDone(who: Who): void }) {
  const { t, language } = useI18n();
  const ids = useId();
  const [name, setName] = useState(wanted);
  const [services, setServices] = useState<Service[]>(["lichess"]);
  const [months, setMonths] = useState(12);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    Promise.all([loadAccounts(), loadPeople()]).catch(() => setOffline(true));
  }, []);

  const person = people.use((s) => (who ? personOf(who, s.list) : undefined));
  const names = person?.who ?? who;
  const revision = state.use((s) => s.revision);
  const folders = useRemote(`online accounts ${revision}`, () => api.collections(ONLINE)).data;
  const all = accounts.use((s) => s.list);
  const stored = (all ?? []).filter((a) => a.source && folders?.some((f) => f.id === a.collection) && (!names || names.some((m) => sameMember(m, memberOf(a)))));

  const lookup = lookups.use((s) => lookupOf(s.list, who));
  const { id, running, clean, found } = lookup ?? {};
  useEffect(() => (id === undefined ? undefined : watch(id)), [id]);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (id === undefined || !clean || !found) return;
    dismiss(id);
    done.current(found);
  }, [id, clean, found]);

  const typed = name.trim();
  const wrong = typed.length > 1 && !validName(typed);
  // An account that is in the list already shows its progress there.
  const listed = (service: Service) => !!lookup && stored.some((a) => keyOfAccount(a) === keyOnline(service, lookup.name));
  const arriving = lookup?.services.filter((s) => !listed(s)) ?? [];
  const chosen = BOTH.filter((s) => services.includes(s));
  const hosts = new Intl.ListFormat(language).format((chosen.length ? chosen : BOTH).map((s) => SERVICES[s]));
  const label = person ? labelOf(person) : (who?.[0]?.name ?? "");

  return (
    <section className="grid max-w-2xl gap-3 p-3" aria-labelledby={`${ids}-title`}>
      <h2 id={`${ids}-title`} className="text-sm font-semibold">{who ? t("playerOnline.titleFor", { name: label }) : t("playerOnline.title")}</h2>
      {offline && <p role="alert" className="text-destructive">{t("workspace.offline")}</p>}
      {who && stored.length > 0 && (
        <ul className="divide-y divide-border border-y border-border">
          {stored.map((a) => <AccountRow key={keyOfAccount(a)} account={a} games={folders?.find((f) => f.id === a.collection)?.games ?? 0} />)}
        </ul>
      )}
      <form
        className="grid min-w-0 gap-2.5"
        aria-label={who && stored.length ? t("playerOnline.another") : t("playerOnline.fetch")}
        onSubmit={(e) => {
          e.preventDefault();
          if (running || !all || !validName(typed) || !services.length) return;
          void lookUp(typed, chosen, months, who);
        }}
      >
        {who && stored.length > 0 && <h3 className="font-semibold">{t("playerOnline.another")}</h3>}
        <div className="flex flex-wrap gap-2">
          <Input autoFocus className="min-w-40 flex-1" aria-label={t("playerOnline.name")} placeholder={t("playerOnline.name")} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={30} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={wrong} aria-describedby={wrong ? `${ids}-wrong` : undefined} />
          <Button type="submit" variant="default" className="h-8" disabled={!!running || !all || !validName(typed) || !services.length}>{t("playerOnline.fetch")}</Button>
        </div>
        {wrong && <p id={`${ids}-wrong`} role="alert" className="text-destructive">{t("dialogs.account.wrongName")}</p>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label={t("playerOnline.services")} className="flex items-center gap-3">
            {BOTH.map((s) => (
              <label key={s} className="flex cursor-pointer items-center gap-1.5">
                <Checkbox checked={services.includes(s)} onChange={(e) => setServices(e.target.checked ? [...services, s] : services.filter((x) => x !== s))} />
                {SERVICES[s]}
              </label>
            ))}
          </div>
          <Select aria-label={t("playerOnline.period")} value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            {PERIODS.map((p) => <option key={p.months} value={p.months}>{t(p.label)}</option>)}
          </Select>
        </div>
        {!services.length && <p role="alert" className="text-destructive">{t("playerOnline.noService")}</p>}
        {services.length > 1 && <p className="text-muted-foreground">{t("playerOnline.both")}</p>}
        {!months && <p className="text-muted-foreground">{t("playerOnline.slow")}</p>}
      </form>
      {lookup && (arriving.length > 0 || running || found) && (
        <div className="grid gap-2 border-y border-border py-2.5">
          {arriving.map((service) => (
            <div key={service} className="grid gap-1.5">
              <div className="flex min-h-7 items-center gap-2">
                <p className="min-w-0 flex-1 truncate"><span className="font-semibold">{lookup.name}</span> <span className="text-muted-foreground">{SERVICES[service]}</span></p>
                <CancelButton service={service} name={lookup.name} />
              </div>
              <Progress service={service} name={lookup.name} />
            </div>
          ))}
          {running && <p className="text-muted-foreground">{t("playerOnline.background")}</p>}
          {!running && found && (
            <div>
              <Button
                variant="default"
                onClick={() => {
                  dismiss(lookup.id);
                  onDone(found);
                }}
              >
                {t("playerOnline.show")}
              </Button>
            </div>
          )}
        </div>
      )}
      <p className="text-muted-foreground">{t("playerOnline.privacy", { services: hosts })}</p>
      {!who && stored.length > 0 && (
        <div>
          <h3 className="font-semibold">{t("playerOnline.known")}</h3>
          <ul className="divide-y divide-border">
            {stored.map((a) => <AccountRow key={keyOfAccount(a)} account={a} games={folders?.find((f) => f.id === a.collection)?.games ?? 0} onShow={() => onDone(personOf([memberOf(a)])?.who ?? [memberOf(a)])} />)}
          </ul>
        </div>
      )}
    </section>
  );
}
