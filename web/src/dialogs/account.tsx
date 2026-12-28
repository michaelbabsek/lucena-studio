import { RefreshCw, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { useCollections } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { type Service, validName } from "@/lib/online";
import { openDialog, state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Input } from "@/ui/field";
import { type Account, SERVICES, accounts, fetchGames, forget, keyOf, loadAccounts } from "./import-accounts";
import { Bar } from "./import-progress";
import { showGames } from "./job";

const HOSTS: Record<Service, string> = { lichess: "lichess.org", chesscom: "chess.com" };

function AccountRow({ service, name, account, games }: { service: Service; name: string; account?: Account; games?: number }) {
  const { t, date } = useI18n();
  const key = keyOf(service, name);
  const running = accounts.use((s) => s.running[key]);
  const outcome = accounts.use((s) => s.outcome[key]);
  const job = state.use((s) => s.jobs.find((j) => j.id === running?.job));
  const fetched = job ? job.imported + job.duplicates + job.failed : 0;
  return (
    <li className="grid gap-1.5 py-2.5">
      <div className="flex min-h-7 flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-40">
          <span className="font-semibold">{name}</span> <span className="text-muted-foreground">{SERVICES[service]}</span>
          {account && !running && (
            <p className="truncate text-muted-foreground">
              {[games !== undefined && (games === 1 ? t("dialogs.oneGame") : t("dialogs.games", { count: games })), t("dialogs.account.asOf", { date: date(new Date(account.since).toISOString().slice(0, 10)) })].filter(Boolean).join(", ")}
            </p>
          )}
        </div>
        {running ? (
          <Button disabled={running.abort.signal.aborted} onClick={() => running.abort.abort()}>{t("common.cancel")}</Button>
        ) : (
          account && (
            <>
              {games !== undefined && games > 0 && <Button variant="ghost" onClick={() => showGames(account.collection)}>{t("dialogs.job.show")}</Button>}
              <Button onClick={() => void fetchGames(service, name)}>
                <RefreshCw />
                {t("dialogs.account.update")}
              </Button>
              <Button variant="ghost" size="icon" aria-label={t("dialogs.account.everything")} title={t("dialogs.account.everything")} onClick={() => void fetchGames(service, name, { everything: true })}>
                <RotateCcw />
              </Button>
              <Button variant="ghost" size="icon" aria-label={t("dialogs.account.forget")} title={t("dialogs.account.forget")} onClick={() => void forget(account)}>
                <X />
              </Button>
            </>
          )
        )}
      </div>
      {running && (
        <>
          <Bar label={`${SERVICES[service]}: ${name}`} value={fetched && job ? job.progress : null} />
          <p role="status" className="text-muted-foreground">
            {running.abort.signal.aborted ? t("dialogs.account.stopping") : fetched ? t("dialogs.account.progress", { count: fetched, date: date(running.day.slice(0, 7)) }) : t("dialogs.account.asking", { service: SERVICES[service] })}
          </p>
        </>
      )}
      {!running && outcome?.text && <p role={outcome.error ? "alert" : "status"} className={outcome.error ? "text-destructive" : "font-medium text-good"}>{outcome.text}</p>}
      {!running && outcome?.error && (
        <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <span className="min-w-52 flex-1">{t("dialogs.account.otherWay", { host: HOSTS[service] })}</span>
          <Button onClick={() => openDialog({ type: "import" })}>{t("dialogs.import.files")}</Button>
        </p>
      )}
    </li>
  );
}

export default function AccountDialog(_: object) {
  const { t } = useI18n();
  const { list: all, running, outcome } = accounts.use((s) => s);
  // The accounts of other people belong to the player window.
  const list = all?.filter((a) => !a.source);
  const { data: collections } = useCollections();
  const [service, setService] = useState<Service>("lichess");
  const [name, setName] = useState("");
  const [asked, setAsked] = useState<{ service: Service; name: string } | null>(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    loadAccounts().catch(() => setOffline(true));
  }, []);
  const typed = name.trim();
  const wrong = typed.length > 1 && !validName(typed);
  const known = (key: string) => !!list?.some((a) => keyOf(a.service, a.name) === key);
  // Accounts without a stored game yet: still running, or just failed.
  const fresh = asked && !known(keyOf(asked.service, asked.name)) && (running[keyOf(asked.service, asked.name)] || outcome[keyOf(asked.service, asked.name)]) ? asked : null;
  const idle = list?.filter((a) => !running[keyOf(a.service, a.name)]) ?? [];
  return (
    <Dialog
      wide
      title={t("dialogs.account.title")}
      description={t("dialogs.account.description")}
      onClose={() => openDialog(null)}
      footer={
        <>
          {[...(list ?? []), ...(asked ? [asked] : [])].some((a) => running[keyOf(a.service, a.name)]) && <span className="mr-auto self-center text-muted-foreground">{t("dialogs.account.background")}</span>}
          {idle.length > 1 && <Button onClick={() => idle.forEach((a) => void fetchGames(a.service, a.name))}>{t("dialogs.account.updateAll")}</Button>}
          <Button onClick={() => openDialog(null)}>{t("common.close")}</Button>
        </>
      }
    >
      <form
        className="grid min-w-0 gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!validName(typed)) return;
          setAsked({ service, name: typed });
          void fetchGames(service, typed);
          setName("");
        }}
      >
        <div className="flex flex-wrap gap-2">
          <div role="group" aria-label={t("dialogs.account.service")} className="flex">
            {(["lichess", "chesscom"] as const).map((s, i) => (
              <Button key={s} aria-pressed={service === s} className={cn("h-8 px-3", i ? "rounded-l-none border-l-0" : "rounded-r-none")} onClick={() => setService(s)}>
                {SERVICES[s]}
              </Button>
            ))}
          </div>
          <Input autoFocus className="min-w-40 flex-1" aria-label={t("dialogs.account.name")} placeholder={t("dialogs.account.name")} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={30} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={wrong} />
          <Button type="submit" variant="default" className="h-8" disabled={!all || !validName(typed)}>{t("dialogs.account.fetch")}</Button>
        </div>
        {wrong && <p role="alert" className="text-destructive">{t("dialogs.account.wrongName")}</p>}
        <p className="text-muted-foreground">{t("dialogs.account.privacy", { host: HOSTS[service] })}</p>
      </form>
      {offline && <p role="alert" className="text-destructive">{t("workspace.offline")}</p>}
      {(!!list?.length || fresh) && (
        <ul className="min-w-0 divide-y divide-border border-t border-border">
          {fresh && <AccountRow key={keyOf(fresh.service, fresh.name)} service={fresh.service} name={fresh.name} />}
          {list?.map((a) => (
            <AccountRow key={keyOf(a.service, a.name)} service={a.service} name={a.name} account={a} games={collections?.find((c) => c.id === a.collection)?.games} />
          ))}
        </ul>
      )}
    </Dialog>
  );
}
