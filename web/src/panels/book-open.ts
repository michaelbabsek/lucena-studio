import { fail, fitBoard } from "@/lib/actions";
import { books, selectBook } from "@/lib/books";
import { state } from "@/lib/state";
import { openPanel } from "@/workspace/dock";

/** Shows the selected repertoire in its window, and on the current board unless that has a game. */
export function showBook() {
  openPanel("book");
  const { book } = books.get();
  if (book) fitBoard(state.get().active, book);
}

export const openBook = (id: number) => void selectBook(id).then(showBook, fail);
