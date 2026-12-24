import { useRef } from "react";
import { useRemote, useSources } from "@/lib/data";
import { state } from "@/lib/state";
import { loadEvents } from "./events-data";
import { EventDetail } from "./events-detail";
import { EventList, type ListOptions } from "./events-list";
import type { EventFilter, EventSort } from "./events-logic";
import { useOwnNames } from "./players-me";
import { Panel } from "./shared";
import type { PanelProps } from "./types";

export default function EventsPanel({ params, update }: PanelProps) {
  const saved = params.options ?? {};
  const sources = useSources().data;
  const revision = state.use((s) => s.revision);
  const own = useOwnNames();
  const text = (key: string) => (typeof saved[key] === "string" ? saved[key] : "");
  const event = text("event");
  const mine = !event && own.names.length > 0;
  const source = params.source ?? (!mine && sources?.some((s) => s.id === "broadcasts") ? "broadcasts" : "mine");
  const ready = params.source !== undefined || (sources !== undefined && (!!event || own.ready));
  // References never change; only the user's own games have to be read again.
  const events = useRemote(ready ? `events ${source} ${source === "mine" ? revision : ""}` : null, (signal) => loadEvents(source, signal));
  const scroll = useRef(0);

  const set = (change: Record<string, string | number | boolean>) => update({ options: { ...saved, ...change } });
  const options: ListOptions = {
    text: text("text"),
    kind: text("kind") as EventFilter["kind"],
    period: text("period"),
    minElo: typeof saved.minElo === "number" ? saved.minElo : 0,
    sort: (text("sort") || "date") as EventSort,
    descending: saved.descending !== false,
  };

  return (
    <Panel>
      {event ? (
        <EventDetail
          source={source}
          event={event}
          tab={text("tab")}
          onTab={(tab) => set({ tab })}
          onOpen={(key) => set({ event: key })}
          onBack={() => set({ event: "" })}
        />
      ) : (
        <EventList
          events={events}
          sources={sources ?? []}
          source={source}
          onSource={(id) => {
            scroll.current = 0;
            update({ source: id, options: { ...saved, text: "", period: "", kind: "", minElo: 0 } });
          }}
          options={options}
          onOptions={set}
          onOpen={(key) => update({ source, options: { ...saved, event: key, tab: "" } })}
          scroll={scroll}
        />
      )}
    </Panel>
  );
}
