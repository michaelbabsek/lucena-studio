import { state } from "@/lib/state";
import AccountDialog from "./account";
import CloudDialog from "./account-cloud";
import BookDialog from "./book";
import DatabaseDialog from "./database";
import DeleteDatabaseDialog from "./deleteDatabase";
import DeleteGamesDialog from "./deleteGames";
import EditDialog from "./edit";
import ImportDialog from "./import";
import JobDialog from "./job";
import PlayDialog from "./play";
import RenameDialog from "./rename";
import RestoreDialog from "./restore";
import SaveDialog from "./save";
import SetupDialog from "./setup";

/** Shows the dialog named in the state. Dialogs close themselves with openDialog(null). */
export function DialogHost() {
  const dialog = state.use((s) => s.dialog);
  switch (dialog?.type) {
    case undefined:
      return null;
    case "import":
      return <ImportDialog files={dialog.files} />;
    case "account":
      return <AccountDialog />;
    case "cloud":
      return <CloudDialog />;
    case "database":
      return <DatabaseDialog />;
    case "restore":
      return <RestoreDialog />;
    case "book":
      return <BookDialog />;
    case "setup":
      return <SetupDialog board={dialog.board} />;
    case "play":
      return <PlayDialog line={dialog.line} side={dialog.side} />;
    case "save":
      return <SaveDialog board={dialog.board} />;
    case "edit":
      return <EditDialog id={dialog.id} />;
    case "rename":
      return <RenameDialog id={dialog.id} name={dialog.name} />;
    case "deleteGames":
      return <DeleteGamesDialog ids={dialog.ids} />;
    case "deleteDatabase":
      return <DeleteDatabaseDialog id={dialog.id} name={dialog.name} games={dialog.games} />;
    case "job":
      return <JobDialog id={dialog.id} />;
  }
}
