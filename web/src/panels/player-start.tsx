import { ArrowLeft, Globe, Pin, UserRound, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { fail } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { type Person, type Who, encode, forgetPerson, labelOf, people, pin } from "@/lib/people";
import { openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import { usePeople } from "./player-api";
import { PlayerOnline } from "./player-online";
import { openPlayer } from "./player-open";
import { focus, useSourceName } from "./players-parts";
import { PeopleSearch } from "./players-search";

/** The search for players, with everybody who can be opened with one click. */
export function PlayerStart() {
  const { t } = useI18n();
  const sourceName = useSourceName();
  const list = people.use((s) => s.list);
  const known = [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.seen - a.seen);
  const empty = usePeople("", 1).data?.length === 0;
  /** The form for online games is open, with the name that was typed. */
  const [online, setOnline] = useState<string>();
  const from = (who: Who) => [...new Set(who.map(sourceName))].join(", ");

  if (online !== undefined) {
    return (
      <div className="min-h-0 flex-1 overflow-auto">
        <Button variant="ghost" className="mt-1.5 ml-1.5" onClick={() => setOnline(undefined)}>
          <ArrowLeft /> {t("player.back")}
        </Button>
        <PlayerOnline
          name={online}
          onDone={(who) => {
            setOnline(undefined);
            openPlayer(who);
          }}
        />
      </div>
    );
  }
  const person = (p: Person) => {
    const name = labelOf(p);
    const label = t(p.pinned ? "player.unpin" : "player.forget", { name });
    return (
      <Entry key={encode(p.who)} name={name} detail={from(p.who)} icon={p.pinned ? <Pin className="fill-current" /> : <UserRound />} onPick={() => openPlayer(p.who)}>
        <button
          type="button"
          aria-label={label}
          title={label}
          onClick={() => void (p.pinned ? pin(p.who, false) : forgetPerson(p.who)).catch(fail)}
          className={cn("mr-1.5 grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-muted-foreground hover:bg-border hover:text-foreground", focus)}
        >
          <X className="size-3.5" />
        </button>
      </Entry>
    );
  };
  return (
    <>
      <div className="relative z-20 flex shrink-0 items-center gap-1.5 border-b border-border px-2.5 py-1.5">
        <PeopleSearch className="flex-1" label={t("player.find")} onPick={openPlayer} onOnline={setOnline} />
        <Button variant="ghost" size="icon" aria-label={t("player.online")} title={t("player.online")} onClick={() => setOnline("")}>
          <Globe />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto py-1">
        {empty && (
          <p className="flex items-center gap-2 px-2.5 py-1.5 text-muted-foreground">
            {t("player.none")}
            <Button size="small" onClick={() => openDialog({ type: "import" })}>
              {t("players.import")}
            </Button>
          </p>
        )}
        <ul aria-label={t("workspace.kind.players")}>
          {known.map(person)}
        </ul>
      </div>
    </>
  );
}

function Entry({ name, detail, icon, onPick, children }: { name: string; detail: string; icon: ReactNode; onPick: () => void; children?: ReactNode }) {
  return (
    <li className="flex h-7 items-center hover:bg-muted has-focus-visible:bg-muted">
      <button type="button" onClick={onPick} className={cn("flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 px-2.5 text-left focus-visible:ring-inset", focus)}>
        <span aria-hidden="true" className="shrink-0 text-muted-foreground [&_svg]:size-3.5">
          {icon}
        </span>
        <span className="truncate">{name}</span>
        <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{detail}</span>
      </button>
      {children}
    </li>
  );
}
