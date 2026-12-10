// Compile-only: an augmented contract types the calls and rejects unknown names
import { emitNuiEvent, fetchNui, fetchNuiRetry, onNuiEvent, registerMock, sendNui, useNuiEvent } from "../../src/index";

interface Item {
  id: number;
}

declare module "../../src/index" {
  interface NuiMessages {
    open: { items: Item[] };
    close: void;
  }
  interface NuiCallbacks {
    buy: { data: { id: number }; reply: { ok: boolean } };
    uiLoaded: { data: undefined; reply: unknown };
  }
}

export function Page() {
  useNuiEvent("open", (data) => data.items.map((item) => item.id));
  // @ts-expect-error unknown action
  useNuiEvent("opne", () => {});
  // @ts-expect-error wrong payload type
  useNuiEvent("open", (data: { items: string }) => data);

  onNuiEvent("open", (data) => data.items.length);
  // @ts-expect-error unknown action
  onNuiEvent("opne", () => {});
  emitNuiEvent("close");
  emitNuiEvent("open", { items: [{ id: 1 }] });
  // @ts-expect-error wrong payload
  emitNuiEvent("open", { items: "x" });
}

export async function calls() {
  const result = await fetchNui("buy", { id: 1 });
  const ok: boolean = result.ok;
  // @ts-expect-error wrong data
  await fetchNui("buy", { id: "1" });
  // @ts-expect-error unknown callback
  await fetchNui("sell", { id: 1 });
  sendNui("buy", { id: 2 });
  // @ts-expect-error unknown callback
  sendNui("sell");
  await fetchNuiRetry("uiLoaded");
  registerMock("buy", (data) => ({ ok: data.id > 0 }));
  // @ts-expect-error wrong reply
  registerMock("buy", () => ({ ok: "yes" }));
  return ok;
}
