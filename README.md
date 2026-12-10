<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/TGIANN/fivem-nui-react/main/.github/assets/banner-dark.svg">
  <img alt="fivem-nui-react: React hooks for FiveM NUI pages" src="https://raw.githubusercontent.com/TGIANN/fivem-nui-react/main/.github/assets/banner-light.svg" width="100%">
</picture>

<br>

[![npm](https://img.shields.io/npm/v/fivem-nui-react?color=0a9cbc&label=npm)](https://www.npmjs.com/package/fivem-nui-react) [![downloads](https://img.shields.io/npm/dm/fivem-nui-react?color=3466e0)](https://www.npmjs.com/package/fivem-nui-react) [![ci](https://img.shields.io/github/actions/workflow/status/TGIANN/fivem-nui-react/ci.yml?branch=main&label=ci)](https://github.com/TGIANN/fivem-nui-react/actions/workflows/ci.yml) [![types](https://img.shields.io/npm/types/fivem-nui-react)](https://www.npmjs.com/package/fivem-nui-react) [![size](https://img.shields.io/bundlejs/size/fivem-nui-react)](https://bundlejs.com/?q=fivem-nui-react) [![react](https://img.shields.io/badge/react-%E2%89%A518-61dafb)](https://react.dev) [![license](https://img.shields.io/npm/l/fivem-nui-react?color=e2552f)](LICENSE)

**Listen to Lua, call Lua, and build the whole page in a normal browser with mock data.**<br>
Small, typed, no dependencies besides React.

[Install](#install) · [Quick start](#quick-start) · [API](#api) · [Browser development](#browser-development) · [Typed contract](#typed-contract) · [Recipes](#recipes)

</div>

---

## Why

| Feature | What you get |
| --- | --- |
| 📨 **Messages** | `useNuiEvent` / `onNuiEvent` get what Lua sends with `SendNUIMessage`. One window listener serves every hook. |
| 🔁 **Callbacks** | `fetchNui`, `sendNui`, `useNuiCallback`, `useSendNui` call `RegisterNUICallback`. You can add a timeout, and requests are never cancelled behind your back. |
| 🤝 **Handshake** | `fetchNuiRetry` keeps the page's first call going until the client script has registered its callback. |
| 🧪 **Browser mocks** | `registerMock` answers callbacks and `emitNuiEvent` sends messages, so vite dev and website demos work without the game. |
| 🧷 **Typed contract** | Declare your messages and callbacks once. Names, data and replies are then checked by TypeScript. |
| 🧭 **Any frame** | The resource name is read from the page address, so DUIs and pages inside another resource's frame call their own callbacks. |

## How it works

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/TGIANN/fivem-nui-react/main/.github/assets/flow-dark.svg">
  <img alt="Lua sends messages to the page; the page calls Lua's NUI callbacks and gets the reply" src="https://raw.githubusercontent.com/TGIANN/fivem-nui-react/main/.github/assets/flow-light.svg" width="90%">
</picture>
</div>

## Install

```bash
npm install fivem-nui-react
```

Needs React 18 or newer. Works in FiveM's CEF (Chromium 144) and in any modern browser.

## Quick start

**The page**

```tsx
import { useState } from "react";
import { fetchNui, sendNui, useNuiEvent } from "fivem-nui-react";

export function Shop() {
  const [items, setItems] = useState<Item[]>([]);

  useNuiEvent<{ items: Item[] }>("open", (data) => setItems(data.items));

  const buy = async (id: number) => {
    const { ok } = await fetchNui<{ ok: boolean }>("buy", { id });
    if (ok) sendNui("close");
  };

  return items.map((item) => (
    <button key={item.id} onClick={() => buy(item.id)}>
      {item.label}
    </button>
  ));
}
```

**The client script**

```lua
SendNUIMessage({ action = "open", data = { items = items } })

RegisterNUICallback("buy", function(data, cb)
  cb({ ok = lib.callback.await("shop:buy", false, data.id) })
end)

RegisterNUICallback("close", function(_, cb)
  SetNuiFocus(false, false)
  cb("ok")
end)
```

## API

| Export | What it does |
| --- | --- |
| [`useNuiEvent`](#usenuievent) | Hook: runs a handler for a message from Lua |
| [`onNuiEvent`](#onnuievent) | Same, outside React; returns a stop function |
| [`fetchNui`](#fetchnui) | Calls a NUI callback and resolves with its reply |
| [`sendNui`](#sendnui) | Calls a NUI callback and forgets it |
| [`fetchNuiRetry`](#fetchnuiretry) | Repeats a call until Lua has registered the callback |
| [`useNuiCallback`](#usenuicallback) | Hook: a callback call with `loading` / `error` state |
| [`useSendNui`](#usesendnui) | Hook: a fire-and-forget call with `loading` / `error` state |
| [`registerMock`](#browser-development) · [`setMockDefaults`](#browser-development) · [`emitNuiEvent`](#browser-development) | Browser mocks |
| [`isEnvBrowser`](#isenvbrowser) · [`getResourceName`](#getresourcename) | Environment helpers |
| `NuiTimeoutError` · [`NuiMessages` / `NuiCallbacks`](#typed-contract) | Timeout error class, typed contract |

### useNuiEvent

```ts
useNuiEvent<T>(action: string, handler: (data: T) => void, options?: { mockData?: T; mockDelay?: number }): void
```

Runs `handler` with `data` whenever Lua sends `{ action, data }`. The latest handler is always used, so inline closures are fine. In a browser, `mockData` is delivered once per mount after `mockDelay` ms (default 500).

```tsx
useNuiEvent<{ visible: boolean }>("setVisible", (data) => setVisible(data.visible), {
  mockData: { visible: true },
});
```

```lua
SendNUIMessage({ action = "setVisible", data = { visible = true } })
```

### onNuiEvent

```ts
onNuiEvent<T>(action: string, handler: (data: T) => void): () => void
```

`useNuiEvent` for code outside React (a store, a module). It hears both Lua's messages and `emitNuiEvent`. Calling the returned function stops it, and calling it twice is safe.

```ts
const stop = onNuiEvent<number>("setMoney", (money) => store.setMoney(money));
```

### fetchNui

```ts
fetchNui<Reply, Data>(eventName: string, data?: Data, options?: {
  mockData?: Reply; mockDelay?: number; signal?: AbortSignal; timeout?: number;
}): Promise<Reply>
```

Posts `data` as JSON to `RegisterNUICallback(eventName)` and resolves with what Lua passes to `cb`. An empty or non-JSON reply (`cb("ok")`) resolves `null`. An HTTP error rejects.

With `timeout`, the request is aborted after that many ms and the promise rejects with `NuiTimeoutError`. There is no limit by default.

```tsx
import { fetchNui, NuiTimeoutError } from "fivem-nui-react";

try {
  const player = await fetchNui<Player, { id: number }>("getPlayer", { id: 1 }, { timeout: 5000 });
} catch (error) {
  if (error instanceof NuiTimeoutError) showRetry();
}
```

### sendNui

```ts
sendNui<Data>(eventName: string, data?: Data): void
```

Calls a callback without waiting for the reply. If the request fails, the failure is dropped.

```ts
sendNui("setVolume", { value: 0.5 });
```

### fetchNuiRetry

```ts
fetchNuiRetry<Reply, Data>(eventName: string, data?: Data, options?: {
  interval?: number; attempts?: number; timeout?: number; signal?: AbortSignal;
}): Promise<Reply>
```

The page's first call can reach Lua before the client script has registered its callback. `fetchNuiRetry` repeats a rejected call until Lua answers.

| Option | Default | Meaning |
| --- | --- | --- |
| `interval` | `500` | ms between attempts |
| `attempts` | `40` | attempts before it rejects with the last error |
| `timeout` | none | ms an attempt may wait for the reply before it counts as failed |
| `signal` | none | stops the retries |

Without `timeout`, an attempt waits for Lua's reply, so a slow callback runs only once. With `timeout`, a slow callback can run once per attempt, so keep the Lua side safe to repeat.

### useNuiCallback

```ts
useNuiCallback<Reply, Data>(eventName: string, callback: (reply: Reply) => void, options?: { mockData?: Reply; mockDelay?: number })
  : [(data?: Data) => Promise<Reply>, { loading: boolean; error: Error | null }]
```

The returned function keeps its identity across renders, so it can be an effect dependency. No request is cancelled. When calls overlap, the latest one sets `loading` / `error` and runs the callback; an earlier one only settles its own promise.

```tsx
const [loadPlayer, { loading, error }] = useNuiCallback<Player, { id: number }>("getPlayer", setPlayer);

useEffect(() => {
  loadPlayer({ id: 1 }).catch(() => {});
}, [loadPlayer]);
```

### useSendNui

```ts
useSendNui<Data>(eventName: string, options?: { mockDelay?: number })
  : [(data?: Data) => Promise<void>, { loading: boolean; error: Error | null }]
```

Every send is delivered: a later send or the component unmounting cancels nothing. An HTTP error rejects the promise and, for the latest send, sets `error`. The latest send also owns `loading`, so an earlier send that never answers cannot keep it true.

```tsx
const [close, { loading }] = useSendNui<{ reason: string }>("close");

<button disabled={loading} onClick={() => close({ reason: "button" })}>Close</button>;
```

### isEnvBrowser

`true` outside the game (no `window.invokeNative`): vite dev, demos, tests. Every in-game frame has `invokeNative`, DUIs and frames inside other resources included.

### getResourceName

The resource the calls go to, read on every call. The page's own address decides first (`https://cfx-nui-<resource>/...`, `nui://<resource>/...`), then `GetParentResourceName()`. Use it for a plain `fetch`:

```ts
fetch(`https://${getResourceName()}/upload`, { method: "POST", body: form });
```

## Browser development

Run the page with `vite` and answer it the way Lua would:

```ts
import { emitNuiEvent, isEnvBrowser, registerMock, setMockDefaults } from "fivem-nui-react";

if (isEnvBrowser()) {
  setMockDefaults({ delay: 60, reply: () => ({ ok: true }) }); // callbacks without a mock
  registerMock("buy", async ({ id }) => ({ ok: id > 0 }));      // one callback
  emitNuiEvent("open", { items: demoItems });                   // a message, delivered at once
}
```

| Function | Meaning |
| --- | --- |
| `registerMock(name, handler)` | Answers `fetchNui`, `sendNui`, `fetchNuiRetry`, `useNuiCallback` and `useSendNui` with what `handler(data)` returns or resolves. It returns a function that removes the mock and is never called in game. |
| `setMockDefaults({ delay, reply })` | `delay`: ms before a mock answers (default 500; a call's `mockDelay` wins). `reply`: the answer for a callback with no mock (default: `null` at once). |
| `emitNuiEvent(action, data)` | Hands a message to `useNuiEvent` / `onNuiEvent` right away, as `SendNUIMessage` would. A mock may also `window.postMessage({ action, data })`. |

Order of answers in the browser: a call's own `mockData`, then the registered mock, then the default `reply`, then `null`.

## Typed contract

Declare once what Lua sends and what the page calls, in any module of the page (a file with an `import` or `export`):

```ts
// src/types/nui.ts
export interface Item { id: number; label: string }

declare module "fivem-nui-react" {
  interface NuiMessages {
    open: { items: Item[] };
    close: void;
  }
  interface NuiCallbacks {
    buy: { data: { id: number }; reply: { ok: boolean } };
  }
}
```

```tsx
useNuiEvent("open", (data) => setItems(data.items)); // data: { items: Item[] }
const { ok } = await fetchNui("buy", { id: 1 });     // reply: { ok: boolean }
fetchNui("sell", {});                                // ✗ not in NuiCallbacks
emitNuiEvent("close");                               // void: no data needed
```

| Interface | Types |
| --- | --- |
| `NuiMessages` | `useNuiEvent`, `onNuiEvent`, `emitNuiEvent` |
| `NuiCallbacks` | `fetchNui`, `sendNui`, `fetchNuiRetry`, `registerMock` |

Each interface is opt-in. While one is empty, its calls take any name and explicit type arguments (`fetchNui<Reply, Data>("x")`). Once it has keys, only those names are accepted.

## Recipes

<details>
<summary><b>Tell Lua the page is ready</b></summary>

```tsx
useEffect(() => {
  const controller = new AbortController();
  fetchNuiRetry("uiLoaded", undefined, { signal: controller.signal }).catch(() => {});
  return () => controller.abort();
}, []);
```

```lua
RegisterNUICallback("uiLoaded", function(_, cb)
  cb(true)
  SendNUIMessage({ action = "loadData", data = GetUiData() })
end)
```

</details>

<details>
<summary><b>Close with Escape</b></summary>

```tsx
useEffect(() => {
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") sendNui("close");
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}, []);
```

</details>

<details>
<summary><b>A store fed by Lua, outside React</b></summary>

```ts
const stops = [
  onNuiEvent<Player>("playerSet", (player) => store.setPlayer(player)),
  onNuiEvent<number>("moneySet", (money) => store.setMoney(money)),
];

export const disposeNui = () => stops.forEach((stop) => stop());
```

</details>

<details>
<summary><b>Unit tests (vitest + jsdom)</b></summary>

```ts
import { emitNuiEvent, registerMock } from "fivem-nui-react";

registerMock("buy", () => ({ ok: true }));
render(<Shop />);
act(() => emitNuiEvent("open", { items: [{ id: 1, label: "Water" }] }));
```

jsdom has no `invokeNative`, so the page runs in browser mode and uses the mocks.

</details>

## Releases

Commits follow [Conventional Commits](https://www.conventionalcommits.org). [release-please](https://github.com/googleapis/release-please) keeps a release pull request with the changelog open. Merging it publishes to npm through [trusted publishing](https://docs.npmjs.com/trusted-publishers), with no stored token. See [CHANGELOG.md](CHANGELOG.md).

## Note

Most of the code in this project was written by AI and then manually reviewed and edited.

## License

[MIT](LICENSE) © TGIANN
