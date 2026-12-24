const FIGURES: Record<string, string> = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘" };

/** Moves with figurines on screen and plain letters for screen readers and copying. */
export function San({ san }: { san: string }) {
  const parts = san.split(/([KQRBN])/);
  if (parts.length === 1) return <>{san}</>;
  return (
    <span aria-label={san} role="text">
      {parts.map((p, i) => {
        const figure = FIGURES[p];
        return figure ? (
          <span key={i} className="figurine">
            {figure}
          </span>
        ) : (
          p
        );
      })}
    </span>
  );
}
