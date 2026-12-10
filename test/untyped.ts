// Compile-only: without a contract every 1.3.0 call shape still compiles
import { emitNuiEvent, fetchNui, fetchNuiRetry, registerMock, sendNui, useNuiCallback, useNuiEvent, useSendNui } from "../src/index";

interface Player {
  name: string;
}

export function Page() {
  useNuiEvent<Player>("show", (data) => data.name);
  useNuiEvent("show", (data) => data, { mockData: 1 });
  const [get] = useNuiCallback<Player, { id: number }>("get", (p) => p.name, { mockData: { name: "a" } });
  const [send] = useSendNui<{ reason: string }>("close");
  return [get({ id: 1 }), send({ reason: "x" })];
}

export async function calls() {
  const player = await fetchNui<Player, { id: number }>("get", { id: 1 }, { mockData: { name: "a" }, timeout: 100 });
  const anything: unknown = await fetchNui("any");
  sendNui("close", { a: 1 });
  const ready = await fetchNuiRetry<boolean>("uiLoaded");
  registerMock("get", (data: { id: number }) => ({ name: String(data.id) }));
  emitNuiEvent("show", { name: "a" });
  emitNuiEvent("hide");
  return [player.name, anything, ready];
}
