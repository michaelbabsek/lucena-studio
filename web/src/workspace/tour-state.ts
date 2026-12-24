import { api } from "@/lib/api";
import { createStore } from "@/lib/store";
import { view } from "./dock";

/** `step` is null while no tour runs. */
export const tour = createStore<{ step: number | null }>({ step: null });

export function startTour() {
  view.set({ page: "workspace" });
  tour.set({ step: 0 });
}

/** The tour starts by itself once per installation. */
export async function offerTour() {
  const seen = await api.setting<string>("tour").catch(() => "unknown");
  if (seen === null && tour.get().step === null) tour.set({ step: 0 });
}

export function endTour() {
  tour.set({ step: null });
  void api.saveSetting("tour", "seen").catch(() => undefined);
}
