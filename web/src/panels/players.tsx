import { useEffect, useMemo, useRef } from "react";
import { encode, loadPeople, people } from "@/lib/people";
import { PlayerMoves } from "./player-explorer";
import { type Options, migrate, playerOf } from "./player-logic";
import { PlayerStart } from "./player-start";
import { Panel } from "./shared";
import type { PanelProps } from "./types";

/** The moves of one player, who is in `params.options`, or without one the search for a player. */
export default function PlayersPanel({ id, params, update }: PanelProps) {
  const options = useMemo(() => migrate(params), [params.source, params.options]);
  // Two changes in one event must not undo each other.
  const latest = useRef(options);
  latest.current = options;
  const save = (next: Options) => {
    latest.current = next;
    update({ options: next });
  };
  // What an older version has saved is kept in the new form from now on.
  useEffect(() => {
    const before = params.options ?? {};
    if (Object.keys({ ...before, ...options }).some((key) => before[key] !== options[key])) save(options);
  }, []);
  useEffect(() => void loadPeople().catch(() => undefined), []);

  const list = people.use((s) => s.list);
  const player = playerOf(params, list);
  return (
    <Panel>
      {player ? (
        <PlayerMoves
          key={encode(player.who)}
          {...player}
          options={options}
          set={(change) => save(Object.fromEntries(Object.entries({ ...latest.current, ...change }).filter(([, v]) => v !== undefined)) as Options)}
          panelId={id}
        />
      ) : (
        <PlayerStart />
      )}
    </Panel>
  );
}
