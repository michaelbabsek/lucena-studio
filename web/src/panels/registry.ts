import type { FunctionComponent } from "react";
import AtlasPanel from "./atlas";
import BookPanel from "./book";
import BoardPanel from "./board";
import EnginePanel from "./engine";
import EventsPanel from "./events";
import ExplorerPanel from "./explorer";
import GamesPanel from "./games";
import LevelsPanel from "./levels";
import LibraryPanel from "./library";
import NotationPanel from "./notation";
import PitfallsPanel from "./pitfalls";
import PlayPanel from "./play";
import PlayersPanel from "./players";
import ReportPanel from "./report";
import TrainingPanel from "./training";
import type { PanelKind, PanelProps } from "./types";

export const panels: Record<PanelKind, FunctionComponent<PanelProps>> = {
  board: BoardPanel,
  notation: NotationPanel,
  engine: EnginePanel,
  explorer: ExplorerPanel,
  games: GamesPanel,
  library: LibraryPanel,
  report: ReportPanel,
  training: TrainingPanel,
  book: BookPanel,
  levels: LevelsPanel,
  pitfalls: PitfallsPanel,
  players: PlayersPanel,
  events: EventsPanel,
  atlas: AtlasPanel,
  play: PlayPanel,
};

/** Order in the "Add window" menu. Engines have their own group there. */
export const addable: PanelKind[] = ["board", "notation", "book", "explorer", "games", "report", "training", "levels", "pitfalls", "players", "events", "atlas", "play"];
