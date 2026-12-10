import { useCallback, useEffect, useRef, useState } from "react";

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
}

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
export function useNuiEvent<T = unknown>(
  action: string,
  handler: NuiEventHandler<T>,
  options?: UseNuiEventOptions<T>,
): void {
  const savedHandler = useRef<NuiEventHandler<T>>(handler);
  const savedOptions = useRef(options);

  // before the effect below: it reads both on mount
  useEffect(() => {
    savedHandler.current = handler;
    savedOptions.current = options;
  });

  useEffect(() => {
    // Window messages are heard in the browser too, so a mock can post what the game would send
    const eventListener = (event: MessageEvent<unknown>) => {
      const message = event.data;
      // other code (devtools, another frame) may post anything, null included
      if (typeof message !== "object" || message === null) return;
      if ((message as NuiMessageEvent<T>).action === action) savedHandler.current((message as NuiMessageEvent<T>).data);
    };
    window.addEventListener("message", eventListener);

    // mockData is fired once per mount: an inline object is a new value on every render
    const mock = savedOptions.current;
    const timeout =
      isEnvBrowser() && mock?.mockData !== undefined
        ? setTimeout(() => savedHandler.current(mock.mockData as T), mock.mockDelay ?? 500)
        : undefined;

    return () => {
      window.removeEventListener("message", eventListener);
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
export async function fetchNui<T = unknown, D = unknown>(
  eventName: string,
  data?: D,
  options?: FetchNuiOptions<T>,
): Promise<T> {
  if (isEnvBrowser()) {
    if (options?.mockData === undefined) return Promise.resolve(null as T);

    const delay = options.mockDelay ?? 500;
    await new Promise((resolve) => setTimeout(resolve, delay));
    return options.mockData as T;
  }

  const response = await fetch(`https://${getResourceName()}/${eventName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify(data ?? {}),
    signal: options?.signal,
  });

  if (!response.ok) {
    throw new Error(`NUI request failed: ${eventName} (${response.status})`);
  }

  const text = await response.text();

  if (!text || text.length === 0) {
    return null as T;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    return null as T;
  }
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
  const abortControllerRef = useRef<AbortController | null>(null);

  // an inline callback or options object is a new value on every render: the returned function must not change with it
  useEffect(() => {
    callbackRef.current = callback;
    optionsRef.current = options;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortControllerRef.current?.abort();
    };
  }, []);

  const fetch = useCallback(
    async (data?: D): Promise<T> => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      if (mountedRef.current) {
        setState({ loading: true, error: null });
      }

      try {
        const result = await fetchNui<T, D>(eventName, data, {
          ...optionsRef.current,
          signal: controller.signal,
        });

        if (!controller.signal.aborted && mountedRef.current) {
          callbackRef.current(result);
          setState({ loading: false, error: null });
        }
        return result;
      } catch (err) {
        if (controller.signal.aborted) {
          throw err;
        }
        const error = err instanceof Error ? err : new Error(String(err));
        if (mountedRef.current) {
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
  const pendingRef = useRef(0);
  const optionsRef = useRef(options);

  useEffect(() => {
    optionsRef.current = options;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Every send is delivered: none is aborted by a later send or by unmounting ("close", then the UI unmounts)
  const send = useCallback(
    async (data?: D): Promise<void> => {
      pendingRef.current += 1;
      if (mountedRef.current) {
        setState({ loading: true, error: null });
      }

      try {
        if (isEnvBrowser()) {
          const delay = optionsRef.current?.mockDelay ?? 500;
          await new Promise((resolve) => setTimeout(resolve, delay));
        } else {
          const response = await fetch(`https://${getResourceName()}/${eventName}`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json; charset=UTF-8",
            },
            body: JSON.stringify(data ?? {}),
          });
          if (!response.ok) {
            throw new Error(`NUI request failed: ${eventName} (${response.status})`);
          }
        }
        pendingRef.current -= 1;
        if (mountedRef.current) {
          setState({ loading: pendingRef.current > 0, error: null });
        }
      } catch (err) {
        pendingRef.current -= 1;
        const error = err instanceof Error ? err : new Error(String(err));
        if (mountedRef.current) {
          setState({ loading: pendingRef.current > 0, error });
        }
        throw error;
      }
    },
    [eventName],
  );

  return [send, state];
}
