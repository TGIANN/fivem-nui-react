import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The resource whose NUI callbacks this page calls, read on every call.
 * The page's own address names it first (`https://cfx-nui-<resource>/...`, `nui://<resource>/...`): a page shown in
 * another resource's frame or in a DUI either has no `GetParentResourceName` or one that names the frame's owner, and
 * a value read once at load would miss a fix applied by the page after this module ran.
 */
export function getResourceName(): string {
  const { hostname, protocol } = window.location;
  if (hostname.startsWith("cfx-nui-")) return hostname.slice("cfx-nui-".length);
  if (protocol === "nui:" && hostname !== "game") return hostname;
  return (window as any).GetParentResourceName
    ? (window as any).GetParentResourceName()
    : "nui-frame-app";
}

// Types
export interface NuiMessageEvent<T = unknown> {
  action: string;
  data: T;
}

export type NuiEventHandler<T = unknown> = (data: T) => void;

export interface UseNuiEventOptions<T = unknown> {
  mockData?: T;
  mockDelay?: number;
}

export interface FetchNuiOptions<T = unknown> {
  mockData?: T;
  mockDelay?: number;
  signal?: AbortSignal;
  /** In game: give up after this many ms and reject with NuiTimeoutError (no limit by default) */
  timeout?: number;
}

/**
 * Typed contract, opt-in: augment these from your page.
 * @example
 * declare module "fivem-nui-react" {
 *   interface NuiMessages { open: { items: Item[] }; close: void }
 *   interface NuiCallbacks { buy: { data: { id: number }; reply: { ok: boolean } } }
 * }
 * Once one has keys, the calls that use it accept only those names and type their data and reply:
 * NuiMessages: useNuiEvent, onNuiEvent, emitNuiEvent. NuiCallbacks: fetchNui, sendNui, fetchNuiRetry, registerMock.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface NuiMessages {}
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface NuiCallbacks {}

type MessageName = keyof NuiMessages & string;
type CallbackName = keyof NuiCallbacks & string;
/** Any string while the contract is empty, nothing once it has keys */
type FreeName<M> = [keyof M] extends [never] ? string : never;
type CallbackData<K extends CallbackName> = NuiCallbacks[K] extends { data: infer D } ? D : undefined;
type CallbackReply<K extends CallbackName> = NuiCallbacks[K] extends { reply: infer R } ? R : unknown;

/** fetchNui gave up after its `timeout` */
export class NuiTimeoutError extends Error {
  constructor(eventName: string, ms: number) {
    super(`NUI request timed out: ${eventName} (${ms} ms)`);
    this.name = "NuiTimeoutError";
  }
}

// One window listener serves every useNuiEvent; emitNuiEvent hands a message to the same listeners
type Listener = (data: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

function deliver(action: string, data: unknown) {
  const set = listeners.get(action);
  if (!set) return;
  // a copy: a handler may unsubscribe while this runs; one stopped by an earlier handler is skipped
  for (const listener of [...set]) {
    if (!set.has(listener)) continue;
    try {
      listener(data);
    } catch (error) {
      // one failing handler must not stop the others
      reportError(error);
    }
  }
}

function onWindowMessage(event: MessageEvent<unknown>) {
  const message = event.data;
  // other code (devtools, another frame) may post anything, null included
  if (typeof message !== "object" || message === null) return;
  const { action, data } = message as Partial<NuiMessageEvent>;
  if (typeof action === "string") deliver(action, data);
}

function subscribe(action: string, listener: Listener): () => void {
  if (listeners.size === 0) window.addEventListener("message", onWindowMessage);
  let set = listeners.get(action);
  if (!set) {
    set = new Set();
    listeners.set(action, set);
  }
  set.add(listener);
  let active = true;
  // safe to call twice: a later subscriber of the action has its own set, which this must not delete
  return () => {
    if (!active) return;
    active = false;
    set.delete(listener);
    if (set.size === 0 && listeners.get(action) === set) listeners.delete(action);
    if (listeners.size === 0) window.removeEventListener("message", onWindowMessage);
  };
}

/**
 * Listens to a NUI message outside React (a store, a module); returns the function that stops it.
 * Hears what useNuiEvent hears: Lua's messages and emitNuiEvent.
 */
export function onNuiEvent<K extends MessageName>(action: K, handler: NuiEventHandler<NuiMessages[K]>): () => void;
export function onNuiEvent<T = unknown>(action: FreeName<NuiMessages>, handler: NuiEventHandler<T>): () => void;
export function onNuiEvent(action: string, handler: NuiEventHandler<unknown>): () => void {
  return subscribe(action, handler);
}

/**
 * Delivers a message to this page's useNuiEvent and onNuiEvent handlers right away, as if Lua had sent it with SendNUIMessage.
 * For browser mocks and tests.
 */
export function emitNuiEvent<K extends MessageName>(
  action: K,
  ...data: NuiMessages[K] extends void ? [data?: NuiMessages[K]] : [data: NuiMessages[K]]
): void;
export function emitNuiEvent(action: FreeName<NuiMessages>, data?: unknown): void;
export function emitNuiEvent(action: string, data?: unknown): void {
  deliver(action, data);
}

// Browser mocks of NUI callbacks
type MockHandler = (data: any) => unknown;
const mocks = new Map<string, MockHandler>();
const mockDefaults: { delay: number; reply?: (eventName: string, data: unknown) => unknown } = { delay: 500 };

/**
 * Answers a NUI callback in the browser (isEnvBrowser) the way Lua's cb would; in game it is never called.
 * A call's own `mockData` wins over it. Returns a function that removes it.
 */
export function registerMock<K extends CallbackName>(
  eventName: K,
  handler: (data: CallbackData<K>) => CallbackReply<K> | Promise<CallbackReply<K>>,
): () => void;
export function registerMock(eventName: FreeName<NuiCallbacks>, handler: MockHandler): () => void;
export function registerMock(eventName: string, handler: MockHandler): () => void {
  mocks.set(eventName, handler);
  return () => {
    if (mocks.get(eventName) === handler) mocks.delete(eventName);
  };
}

/**
 * Browser mock settings: `delay` before a mock answers (default 500 ms, a call's `mockDelay` wins), and `reply`
 * for callbacks that have no mock (by default they answer null at once)
 */
export function setMockDefaults(defaults: {
  delay?: number;
  reply?: (eventName: string, data: unknown) => unknown;
}): void {
  if (defaults.delay !== undefined) mockDefaults.delay = defaults.delay;
  if ("reply" in defaults) mockDefaults.reply = defaults.reply;
}

/** Waits ms; with a signal, an abort ends the wait with the signal's reason */
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", stop, { once: true });
  });

/**
 * Checks if running in browser debug mode
 */
export function isEnvBrowser(): boolean {
  return !(window as any).invokeNative;
}

/**
 * React hook for listening to NUI messages from Lua
 * @param action - The action name to listen for
 * @param handler - Callback function to execute when message is received
 * @param options - Options for mock data in browser mode
 * @example
 * useNuiEvent("showUI", (data) => {
 *   setVisible(data.visible);
 * }, { mockData: { visible: true }, mockDelay: 1000 });
 */
export function useNuiEvent<K extends MessageName>(
  action: K,
  handler: NuiEventHandler<NuiMessages[K]>,
  options?: UseNuiEventOptions<NuiMessages[K]>,
): void;
export function useNuiEvent<T = unknown>(
  action: FreeName<NuiMessages>,
  handler: NuiEventHandler<T>,
  options?: UseNuiEventOptions<T>,
): void;
export function useNuiEvent<T = unknown>(
  action: string,
  handler: NuiEventHandler<T>,
  options?: UseNuiEventOptions<T>,
): void {
  const savedHandler = useRef<NuiEventHandler<T>>(handler);
  const savedOptions = useRef(options);

  // a layout effect: the refs are current before any effect of this commit reads them
  useLayoutEffect(() => {
    savedHandler.current = handler;
    savedOptions.current = options;
  });

  useEffect(() => {
    // Window messages are heard in the browser too, so a mock can post what the game would send
    const unsubscribe = subscribe(action, (data) => savedHandler.current(data as T));

    // mockData is fired once per mount: an inline object is a new value on every render
    const mock = savedOptions.current;
    const timeout =
      isEnvBrowser() && mock?.mockData !== undefined
        ? setTimeout(() => savedHandler.current(mock.mockData as T), mock.mockDelay ?? 500)
        : undefined;

    return () => {
      unsubscribe();
      clearTimeout(timeout);
    };
  }, [action]);
}

/**
 * Sends a request to NUI callback (fivem client)
 * @param eventName - The callback event name
 * @param data - Data to send
 * @param options - Options for mock data and abort signal in browser mode
 * @returns Promise<T> - Response from fivem client
 * @example
 * const result = await fetchNui("getPlayerData", { id: 1 }, {
 *   mockData: { name: "John", level: 10 },
 *   mockDelay: 500
 * });
 */
export function fetchNui<K extends CallbackName>(
  eventName: K,
  data?: CallbackData<K>,
  options?: FetchNuiOptions<CallbackReply<K>>,
): Promise<CallbackReply<K>>;
export function fetchNui<T = unknown, D = unknown>(
  eventName: FreeName<NuiCallbacks>,
  data?: D,
  options?: FetchNuiOptions<T>,
): Promise<T>;
export function fetchNui(eventName: string, data?: unknown, options?: FetchNuiOptions<unknown>): Promise<unknown> {
  return request(eventName, data, options);
}

// fetchNui without the contract's name check, for this library's own calls
async function request<T>(eventName: string, data: unknown, options?: FetchNuiOptions<T>): Promise<T> {
  if (isEnvBrowser()) {
    const mock = mocks.get(eventName);
    const reply = mockDefaults.reply;
    if (options?.mockData === undefined && !mock && !reply) return null as T;

    await sleep(options?.mockDelay ?? mockDefaults.delay);
    if (options?.mockData !== undefined) return options.mockData as T;
    return (await (mock ? mock(data) : reply!(eventName, data))) as T;
  }

  // a timeout aborts the request through its own controller, which also follows the caller's signal
  const outer = options?.signal;
  const ms = options?.timeout;
  const controller = ms === undefined ? undefined : new AbortController();
  const follow = () => controller?.abort(outer?.reason);
  if (controller && outer) {
    if (outer.aborted) follow();
    else outer.addEventListener("abort", follow, { once: true });
  }
  let timedOut = false;
  const timer =
    controller && ms !== undefined
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, ms)
      : undefined;

  let text: string;
  try {
    const response = await fetch(`https://${getResourceName()}/${eventName}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify(data ?? {}),
      signal: controller?.signal ?? outer,
    });

    if (!response.ok) {
      throw new Error(`NUI request failed: ${eventName} (${response.status})`);
    }

    text = await response.text();
  } catch (error) {
    if (timedOut) throw new NuiTimeoutError(eventName, ms!);
    throw error;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", follow);
  }

  if (!text || text.length === 0) {
    return null as T;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    return null as T;
  }
}

/** Calls a NUI callback without waiting for or reporting its reply; a failed request is dropped */
export function sendNui<K extends CallbackName>(eventName: K, data?: CallbackData<K>): void;
export function sendNui(eventName: FreeName<NuiCallbacks>, data?: unknown): void;
export function sendNui(eventName: string, data?: unknown): void {
  request(eventName, data).catch(() => {});
}

export interface FetchNuiRetryOptions {
  /** ms between attempts (default 500) */
  interval?: number;
  /** attempts before rejecting with the last error (default 40) */
  attempts?: number;
  /** ms each attempt may wait for Lua's reply; unset = wait for it (a slow callback then runs once, not per attempt) */
  timeout?: number;
  signal?: AbortSignal;
}

/**
 * Calls a NUI callback until it answers: for the page's first call (`uiLoaded`), which can reach Lua before the
 * client script has registered the callback. A rejected attempt (or one past `timeout`) is repeated.
 */
export function fetchNuiRetry<K extends CallbackName>(
  eventName: K,
  data?: CallbackData<K>,
  options?: FetchNuiRetryOptions,
): Promise<CallbackReply<K>>;
export function fetchNuiRetry<T = unknown, D = unknown>(
  eventName: FreeName<NuiCallbacks>,
  data?: D,
  options?: FetchNuiRetryOptions,
): Promise<T>;
export async function fetchNuiRetry(eventName: string, data?: unknown, options?: FetchNuiRetryOptions): Promise<unknown> {
  const interval = options?.interval ?? 500;
  const wanted = options?.attempts ?? 40;
  const attempts = Number.isNaN(wanted) ? 40 : Math.max(1, wanted);
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    options?.signal?.throwIfAborted();
    const started = Date.now();
    try {
      return await request(eventName, data, { timeout: options?.timeout, signal: options?.signal });
    } catch (error) {
      if (options?.signal?.aborted) throw error;
      lastError = error;
    }
    if (attempt < attempts) await sleep(Math.max(0, interval - (Date.now() - started)), options?.signal);
  }
  throw lastError;
}

export interface UseNuiCallbackOptions<T = unknown> {
  mockData?: T;
  mockDelay?: number;
}

export interface UseNuiCallbackState {
  loading: boolean;
  error: Error | null;
}

export type UseNuiCallbackReturn<T, D> = [
  (data?: D) => Promise<T>,
  UseNuiCallbackState,
];

/**
 * React hook for making NUI callback requests with loading and error states
 * @param eventName - The callback event name
 * @param callback - Callback function to execute when response is received
 * @param options - Options for mock data in browser mode
 * @returns [fetchFunction, { loading, error }]
 * @example
 * const [fetchPlayer, { loading, error }] = useNuiCallback<PlayerData>("getPlayer", (data) => {
 *   setPlayer(data);
 * }, {
 *   mockData: { name: "John", level: 10 },
 *   mockDelay: 500
 * });
 *
 * useEffect(() => {
 *   fetchPlayer({ id: 1 });
 * }, [fetchPlayer]);
 */
export function useNuiCallback<T = unknown, D = unknown>(
  eventName: string,
  callback: (data: T) => void,
  options?: UseNuiCallbackOptions<T>,
): UseNuiCallbackReturn<T, D> {
  const [state, setState] = useState<UseNuiCallbackState>({
    loading: false,
    error: null,
  });

  const callbackRef = useRef(callback);
  const optionsRef = useRef(options);
  const mountedRef = useRef(true);
  const latestRef = useRef(0);

  // an inline callback or options object is a new value on every render: the returned function must not change with it
  useLayoutEffect(() => {
    callbackRef.current = callback;
    optionsRef.current = options;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // No request is aborted: Lua may already be running it. The latest call owns the state and the callback,
  // an older one only settles its own promise
  const fetch = useCallback(
    async (data?: D): Promise<T> => {
      const call = ++latestRef.current;
      const owns = () => mountedRef.current && call === latestRef.current;
      if (mountedRef.current) {
        setState({ loading: true, error: null });
      }

      try {
        const result = await request<T>(eventName, data, optionsRef.current);
        if (owns()) {
          callbackRef.current(result);
          setState({ loading: false, error: null });
        }
        return result;
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        if (owns()) {
          setState({ loading: false, error });
        }
        throw error;
      }
    },
    [eventName],
  );

  return [fetch, state];
}

export interface UseSendNuiOptions {
  mockDelay?: number;
}

export interface UseSendNuiState {
  loading: boolean;
  error: Error | null;
}

export type UseSendNuiReturn<D> = [(data?: D) => Promise<void>, UseSendNuiState];

/**
 * React hook for sending data to NUI callback without expecting a response
 * @param eventName - The callback event name
 * @param options - Options for mock delay in browser mode
 * @returns [sendFunction, { loading, error }]
 * @example
 * const [closeUI, { loading }] = useSendNui("closeUI");
 *
 * const handleClose = () => {
 *   closeUI({ reason: "user_clicked" });
 * };
 */
export function useSendNui<D = unknown>(
  eventName: string,
  options?: UseSendNuiOptions,
): UseSendNuiReturn<D> {
  const [state, setState] = useState<UseSendNuiState>({
    loading: false,
    error: null,
  });

  const mountedRef = useRef(true);
  const latestRef = useRef(0);
  const optionsRef = useRef(options);

  useLayoutEffect(() => {
    optionsRef.current = options;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Every send is delivered: none is aborted by a later send or by unmounting ("close", then the UI unmounts).
  // The latest send owns the state, so an older one that never answers cannot keep it loading
  const send = useCallback(
    async (data?: D): Promise<void> => {
      const call = ++latestRef.current;
      const owns = () => mountedRef.current && call === latestRef.current;
      if (mountedRef.current) {
        setState({ loading: true, error: null });
      }

      try {
        // a registered mock answers in the browser, after the call's mockDelay
        await request(eventName, data, { mockDelay: optionsRef.current?.mockDelay });
        if (owns()) {
          setState({ loading: false, error: null });
        }
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        if (owns()) {
          setState({ loading: false, error });
        }
        throw error;
      }
    },
    [eventName],
  );

  return [send, state];
}
