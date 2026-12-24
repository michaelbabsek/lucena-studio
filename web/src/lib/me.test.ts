import { afterEach, expect, test, vi } from "vitest";
import { api } from "./api";
import { asPlayer, loadMe, me, mySide, saveMe } from "./me";

afterEach(() => vi.restoreAllMocks());

test("reads a list of names as well as a single one", async () => {
  const setting = vi.spyOn(api, "setting");
  setting.mockResolvedValueOnce(["Tal, Mihail", " Tal, Mihail ", "", 7]);
  await loadMe();
  expect(me.get()).toEqual({ names: ["Tal, Mihail"], loaded: true });
  setting.mockResolvedValueOnce("misha");
  await loadMe();
  expect(me.get().names).toEqual(["misha"]);
  setting.mockResolvedValueOnce(null);
  await loadMe();
  expect(me.get()).toEqual({ names: [], loaded: true });
});

test("a name counts only after the server has it", async () => {
  me.set({ names: ["old"] });
  vi.spyOn(api, "saveSetting").mockRejectedValueOnce(new Error("offline"));
  await expect(saveMe(["new"])).rejects.toThrow("offline");
  expect(me.get().names).toEqual(["old"]);
});

test("finds the side of the user", () => {
  const names = ["Tal, Mihail", "misha"];
  expect(mySide({ white: "MISHA", black: "Botvinnik, Mikhail" }, names)).toBe("white");
  expect(mySide({ white: "Botvinnik, Mikhail", black: "Tal, Mihail" }, names)).toBe("black");
  expect(mySide({ white: "misha", black: "Tal, Mihail" }, names)).toBeNull();
  expect(mySide({ white: "A", black: "B" }, names)).toBeNull();
  expect(asPlayer(names)).toBe('"Tal, Mihail";"misha"');
});
