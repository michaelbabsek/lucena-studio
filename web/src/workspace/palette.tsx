import { createStore } from "@/lib/store";

const palette = createStore({ open: false });
export const togglePalette = (open = !palette.get().open) => palette.set({ open });

export function Palette() {
  palette.use((s) => s.open);
  return null;
}
