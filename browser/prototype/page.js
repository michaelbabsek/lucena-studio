import { Chess } from "/node_modules/chessops/dist/chess.js";
import { makeFen, parseFen } from "/node_modules/chessops/dist/fen.js";
import { parseUci } from "/node_modules/chessops/dist/util.js";

const worker = new Worker("worker.js", { type: "module" });
const open = new Map();
let next = 0;
worker.onmessage = ({ data }) => {
  const call = open.get(data.id);
  if (data.progress !== undefined) return call.progress?.(data.progress);
  open.delete(data.id);
  data.error === undefined ? call.done(data) : call.fail(new Error(data.error));
};
worker.onerror = (e) => status(`Fehler: ${e.message}`);
/** Also used by measure.mjs. */
const ask = (window.ask = (call, args, progress) =>
  new Promise((done, fail) => (open.set(++next, { done, fail, progress }), worker.postMessage({ id: next, call, args }))));

const $ = (id) => document.getElementById(id);
const status = (text) => ($("status").textContent = text);
const line = [];
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const fen = () => line.at(-1)?.fen ?? START;

async function show() {
  const source = $("source").value;
  if (source !== "mine") {
    const start = performance.now();
    const { value } = await ask("reference", { id: source, url: `/references/${source}.sqlite` }, (p) => status(`Lädt ${Math.round(p * 100)} %`));
    if (value === "downloaded") console.log(`geladen in ${Math.round(performance.now() - start)} ms`);
  }
  const player = $("player").value.trim();
  const { value, ms } = await ask("explorer", { source, fen: fen(), filter: player ? { player } : {} });
  status(`${value.total.toLocaleString()} Partien in ${ms.toFixed(1)} ms`);
  $("line").textContent = line.map((m) => m.san).join(" ");
  document.querySelector("tbody").replaceChildren(
    ...value.moves.map((m) => {
      const row = document.createElement("tr");
      const all = m.white + m.draws + m.black;
      const share = (n) => `${Math.round((100 * n) / all)} %`;
      for (const text of [m.san, all.toLocaleString(), share(m.white), share(m.draws), share(m.black), m.averageElo ?? "–"]) row.insertCell().textContent = text;
      row.onclick = () => {
        const pos = Chess.fromSetup(parseFen(fen()).unwrap()).unwrap();
        pos.play(parseUci(m.uci));
        line.push({ san: m.san, fen: makeFen(pos.toSetup()) });
        run();
      };
      return row;
    }),
  );
}
const run = () => show().catch((e) => status(`Fehler: ${e.message}`));

document.querySelector("form").onsubmit = (e) => (e.preventDefault(), run());
$("source").onchange = run;
$("back").onclick = () => (line.pop(), run());
$("file").onchange = async () => {
  const [file] = $("file").files;
  if (!file) return;
  status("Importiert …");
  try {
    const { value, ms } = await ask("import", { folder: "Import", file });
    $("source").value = "mine";
    await show();
    status(`${value.imported} Partien importiert in ${(ms / 1000).toFixed(1)} s, ${value.duplicates} doppelt, ${value.failed} nicht lesbar`);
  } catch (e) {
    status(`Fehler: ${e.message}`);
  }
};
run();
