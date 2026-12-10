# fivem-nui-react

React hooks and utilities for FiveM NUI development.

## Installation

```bash
npm install fivem-nui-react
```

Needs React 18 or newer.

## Features

```tsx
// Listen for NUI messages from FiveM client
useNuiEvent("eventName", (data) => {});

// Send request and get response
const data = await fetchNui("eventName", { payload });

// Hook with loading/error states and callback
const [fetch, { loading, error }] = useNuiCallback("eventName", (data) => {});

// Send data without expecting response
const [send, { loading, error }] = useSendNui("eventName");
sendNui("eventName", { payload });

// Keep calling until Lua has registered the callback (the page's first call)
await fetchNuiRetry("uiLoaded");

// Check if running in browser (debug mode)
if (isEnvBrowser())
```

```lua
-- Send message from FiveM client to UI
SendNUIMessage({ action = "eventName", data = { key = "value" } })

-- Register callback for UI requests
RegisterNUICallback("eventName", function(data, cb)
  cb({ response = "data" })
end)
```

## API

### useNuiEvent

Listen for NUI messages sent from FiveM client.

```tsx
useNuiEvent<T>(
  action: string,
  handler: (data: T) => void,
  options?: { mockData?: T; mockDelay?: number }
): void
```

**Example:**

```tsx
import { useNuiEvent } from "fivem-nui-react";

function App() {
  const [visible, setVisible] = useState(false);

  useNuiEvent<{ show: boolean }>("toggleUI", (data) => setVisible(data.show), {
    mockData: { show: true },
    mockDelay: 1000,
  });

  return visible ? <div>UI Content</div> : null;
}
```

**FiveM Client (Lua):**

```lua
SendNUIMessage({
  action = "toggleUI",
  data = { show = true }
})
```

---

### fetchNui

Send a request to the FiveM client and receive a response.

```tsx
fetchNui<T, D>(
  eventName: string,
  data?: D,
  options?: { mockData?: T; mockDelay?: number; signal?: AbortSignal }
): Promise<T>
```

**Example:**

```tsx
import { fetchNui } from "fivem-nui-react";

const player = await fetchNui<PlayerData>(
  "getPlayerData",
  { id: 1 },
  {
    mockData: { name: "John", level: 10 },
    mockDelay: 500,
  },
);
```

**With AbortController:**

```tsx
const controller = new AbortController();

const player = await fetchNui<PlayerData>(
  "getPlayerData",
  { id: 1 },
  {
    signal: controller.signal,
  },
);

// Cancel the request
controller.abort();
```

**FiveM Client (Lua):**

```lua
RegisterNUICallback("getPlayerData", function(data, cb)
  local playerId = data.id
  cb({ name = "John", level = 10 })
end)
```

---

### useNuiCallback

Hook for NUI requests with loading/error states. Calls the callback with response data. The returned function keeps its identity across renders (inline `callback` and `options` are fine), so it can be an effect dependency. No request is cancelled: when calls overlap, the latest one sets `loading` / `error` and runs the callback, an earlier one only settles its own promise.

```tsx
useNuiCallback<T, D>(
  eventName: string,
  callback: (data: T) => void,
  options?: { mockData?: T; mockDelay?: number }
): [(data?: D) => Promise<T>, { loading: boolean; error: Error | null }]
```

**Example:**

```tsx
import { useNuiCallback } from "fivem-nui-react";

function PlayerInfo() {
  const [player, setPlayer] = useState<PlayerData | null>(null);

  const [fetchPlayer, { loading, error }] = useNuiCallback<PlayerData>(
    "getPlayerData",
    (data) => setPlayer(data),
    { mockData: { name: "John", level: 10 }, mockDelay: 500 },
  );

  useEffect(() => {
    fetchPlayer({ id: 1 });
  }, [fetchPlayer]);

  if (loading) return <div>Loading...</div>;
  if (error) return <div>Error: {error.message}</div>;

  return <div>{player?.name}</div>;
}
```

**FiveM Client (Lua):**

```lua
RegisterNUICallback("getPlayerData", function(data, cb)
  local playerId = data.id
  cb({ name = "John", level = 10 })
end)
```

---

### useSendNui

Hook for sending data to FiveM client without expecting a response. Every send is delivered: a later send or the component unmounting does not cancel an earlier one. An HTTP error (for example a callback Lua never registered) rejects the promise and, for the latest send, sets `error`. The latest send owns `loading`, so an earlier one that never answers cannot keep it true.

```tsx
useSendNui<D>(
  eventName: string,
  options?: { mockDelay?: number }
): [(data?: D) => Promise<void>, { loading: boolean; error: Error | null }]
```

**Example:**

```tsx
import { useSendNui } from "fivem-nui-react";

function CloseButton() {
  const [closeUI, { loading }] = useSendNui<{ reason: string }>("closeUI");

  return (
    <button
      onClick={() => closeUI({ reason: "user_clicked" })}
      disabled={loading}
    >
      Close
    </button>
  );
}
```

**FiveM Client (Lua):**

```lua
RegisterNUICallback("closeUI", function(data, cb)
  SetNuiFocus(false, false)
  cb("ok")
end)
```

---

### sendNui

Calls a NUI callback and forgets it: no reply, a failed request is dropped.

```tsx
import { sendNui } from "fivem-nui-react";

sendNui("setVolume", { value: 0.5 });
```

---

### fetchNuiRetry

The page's first call can reach Lua before the client script has registered the callback. `fetchNuiRetry` repeats a rejected call every `interval` ms until Lua answers, up to `attempts` times, then rejects with the last error.

```tsx
fetchNuiRetry<T, D>(
  eventName: string,
  data?: D,
  options?: { interval?: number; attempts?: number; timeout?: number; signal?: AbortSignal }
): Promise<T>
```

| Option     | Description                                                                 | Default |
| ---------- | --------------------------------------------------------------------------- | ------- |
| `interval` | ms between attempts                                                         | 500     |
| `attempts` | attempts before giving up                                                   | 40      |
| `timeout`  | ms an attempt may wait for the reply before it counts as failed             | -       |
| `signal`   | stops the retries                                                           | -       |

Without `timeout` an attempt waits for Lua's reply, so a callback that takes a while to `cb` runs once. With it, a slow callback can run once per attempt: keep the Lua side safe to repeat.

```tsx
useEffect(() => {
  const controller = new AbortController();
  fetchNuiRetry("uiLoaded", undefined, { signal: controller.signal }).catch(() => {});
  return () => controller.abort();
}, []);
```

---

### Timeouts

`fetchNui` waits for Lua's `cb` as long as it takes. Give it `timeout` to stop waiting: the request is aborted and the promise rejects with `NuiTimeoutError`.

```tsx
import { fetchNui, NuiTimeoutError } from "fivem-nui-react";

try {
  const data = await fetchNui("getData", {}, { timeout: 5000 });
} catch (error) {
  if (error instanceof NuiTimeoutError) showRetryButton();
}
```

---

### isEnvBrowser

Check if running in browser (outside FiveM).

```tsx
import { isEnvBrowser } from "fivem-nui-react";

if (isEnvBrowser()) {
  console.log("Running in browser - debug mode");
}
```

### getResourceName

The resource `fetchNui`, `useNuiCallback` and `useSendNui` send to, read on every call. The page's own address decides first (`https://cfx-nui-<resource>/...` or `nui://<resource>/...`), so a page shown inside another resource's frame or as a DUI calls its own resource's callbacks without any setup. Elsewhere it falls back to `GetParentResourceName()`.

```tsx
import { getResourceName } from "fivem-nui-react";

fetch(`https://${getResourceName()}/myCallback`, { method: "POST", body: "{}" });
```

---

## Browser Testing

All hooks support mock data for testing in browser without FiveM:

| Option      | Description                                            | Default |
| ----------- | ------------------------------------------------------ | ------- |
| `mockData`  | Data to return in browser mode                         | -       |
| `mockDelay` | Delay in ms before returning                           | 500     |
| `signal`    | AbortSignal for request cancellation (`fetchNui` only) | -       |

When `isEnvBrowser()` is `true`:

- `useNuiEvent` triggers handler with `mockData` after delay, once per mount
- `useNuiEvent` also hears `window.postMessage({ action, data })`, so a mock can send what Lua would send
- `fetchNui` returns `mockData` after delay
- `useNuiCallback` calls callback with `mockData` after delay
- `useSendNui` runs a mock registered with `registerMock` after its delay; without one it resolves at once

### Mocks

For a page that runs in a normal browser (vite dev, a website demo), answer callbacks and send messages the way Lua would:

```tsx
import { emitNuiEvent, isEnvBrowser, registerMock, setMockDefaults } from "fivem-nui-react";

if (isEnvBrowser()) {
  setMockDefaults({ delay: 60, reply: () => ({ ok: true }) }); // callbacks without a mock answer { ok: true }
  registerMock("buy", async ({ id }) => ({ ok: id > 0 }));
  emitNuiEvent("open", { items: [] }); // reaches useNuiEvent("open") at once
}
```

- `registerMock(name, handler)` answers `fetchNui`, `useNuiCallback`, `useSendNui`, `sendNui` and `fetchNuiRetry` in the browser with what `handler(data)` returns (or resolves). A call's own `mockData` wins. It returns a function that removes the mock. In game it is never called.
- `setMockDefaults({ delay, reply })`: the delay before a mock answers (default 500 ms; a call's `mockDelay` wins) and the answer of a callback with no mock (default: `null` at once).
- `emitNuiEvent(action, data)` hands a message to the page's `useNuiEvent` / `onNuiEvent` handlers right away, as `SendNUIMessage` would. A mock can also `window.postMessage({ action, data })`.
- `onNuiEvent(action, handler)` listens outside React (a store, a module) and returns the function that stops it.

---

## TypeScript

All functions are fully typed:

```tsx
interface PlayerData {
  name: string;
  level: number;
}

interface PlayerRequest {
  id: number;
}

// Typed response
const player = await fetchNui<PlayerData, PlayerRequest>("getPlayer", {
  id: 1,
});

// Typed callback
const [fetchPlayer, { loading }] = useNuiCallback<PlayerData, PlayerRequest>(
  "getPlayer",
  (data) => console.log(data.name),
);
```

### Typed contract

Name the messages Lua sends and the callbacks the page calls once, and the calls check names, data and replies:

```ts
// src/types/nui.ts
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
const { ok } = await fetchNui("buy", { id: 1 }); // reply: { ok: boolean }
fetchNui("sell", {}); // error: not in NuiCallbacks
```

The file must be a module (have an `import` or `export`), otherwise the `declare module` replaces the package's types instead of adding to them.

`NuiMessages` types `useNuiEvent`, `onNuiEvent` and `emitNuiEvent`; `NuiCallbacks` types `fetchNui`, `sendNui`, `fetchNuiRetry` and `registerMock`. Each is opt-in: while one is empty its calls take any name and explicit type arguments, as above. Once it has keys, only its names are accepted.

## Note

Most of the code in this project was written by AI and then manually reviewed and edited.

## License

MIT
