import { act, cleanup, renderHook } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as lib from "../src/index";
import { fetchNui, getResourceName, useNuiCallback, useNuiEvent, useSendNui } from "../src/index";

const inGame = () => {
  (window as any).invokeNative = () => {};
};
const inBrowser = () => {
  delete (window as any).invokeNative;
};
const reply = (status: number, body = "") => ({ ok: status >= 200 && status < 300, status, text: async () => body });
const post = (data: unknown) => window.dispatchEvent(new MessageEvent("message", { data }));

beforeEach(() => {
  vi.useRealTimers();
  inGame();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  inBrowser();
});

describe("exports", () => {
  it("keeps every 1.3.0 export", () => {
    for (const name of ["getResourceName", "isEnvBrowser", "useNuiEvent", "fetchNui", "useNuiCallback", "useSendNui"]) {
      expect(typeof (lib as any)[name]).toBe("function");
    }
  });
});

describe("getResourceName", () => {
  it("reads the resource from the page address", () => {
    expect(getResourceName()).toBe("test-resource");
  });
});

describe("fetchNui", () => {
  it("posts JSON to the resource and parses the reply", async () => {
    const fetch = vi.fn(async () => reply(200, '{"a":1}'));
    vi.stubGlobal("fetch", fetch);
    await expect(fetchNui("getData", { id: 1 })).resolves.toEqual({ a: 1 });
    expect(fetch).toHaveBeenCalledWith("https://test-resource/getData", expect.objectContaining({ method: "POST", body: '{"id":1}' }));
  });

  it("returns null for an empty or non-JSON reply", async () => {
    vi.stubGlobal("fetch", async () => reply(200, ""));
    await expect(fetchNui("a")).resolves.toBeNull();
    vi.stubGlobal("fetch", async () => reply(200, "ok"));
    await expect(fetchNui("a")).resolves.toBeNull();
  });

  it("throws on an HTTP error", async () => {
    vi.stubGlobal("fetch", async () => reply(404));
    await expect(fetchNui("missing")).rejects.toThrow("missing (404)");
  });

  it("returns mockData in the browser without a request", async () => {
    inBrowser();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(fetchNui("a", undefined, { mockData: 5, mockDelay: 0 })).resolves.toBe(5);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("useNuiEvent", () => {
  it("calls the handler for its action only", () => {
    const handler = vi.fn();
    renderHook(() => useNuiEvent("show", handler));
    act(() => {
      post({ action: "show", data: 1 });
      post({ action: "hide", data: 2 });
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(1);
  });

  it("ignores messages that are not objects", () => {
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => errors.push(e.error);
    window.addEventListener("error", onError);
    renderHook(() => useNuiEvent("show", () => {}));
    act(() => {
      post(null);
      post("text");
      post(42);
    });
    window.removeEventListener("error", onError);
    expect(errors).toEqual([]);
  });

  it("uses the latest handler without subscribing again", () => {
    const add = vi.spyOn(window, "addEventListener");
    const seen: number[] = [];
    const { rerender } = renderHook(({ n }) => useNuiEvent("show", () => seen.push(n)), { initialProps: { n: 1 } });
    rerender({ n: 2 });
    act(() => post({ action: "show" }));
    expect(seen).toEqual([2]);
    expect(add.mock.calls.filter(([type]) => type === "message")).toHaveLength(1);
    add.mockRestore();
  });

  it("hears window messages in the browser, so a mock can post them", () => {
    inBrowser();
    const handler = vi.fn();
    renderHook(() => useNuiEvent("show", handler));
    act(() => post({ action: "show", data: "x" }));
    expect(handler).toHaveBeenCalledWith("x");
  });

  it("fires inline mockData once while the component keeps rendering", async () => {
    inBrowser();
    vi.useFakeTimers();
    const handler = vi.fn();
    const { rerender } = renderHook(() => useNuiEvent("show", handler, { mockData: { visible: true }, mockDelay: 500 }));
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        vi.advanceTimersByTime(100);
        rerender();
      });
    }
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ visible: true });
  });

  it("does not fire mockData in game", async () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    renderHook(() => useNuiEvent("show", handler, { mockData: 1, mockDelay: 0 }));
    await act(async () => vi.advanceTimersByTime(10));
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("useNuiCallback", () => {
  it("returns the same function across renders with inline options", async () => {
    const fetch = vi.fn(async () => reply(200, "{}"));
    vi.stubGlobal("fetch", fetch);
    // the README example: fetch in an effect that depends on the returned function
    renderHook(() => {
      const [, setN] = useState(0);
      const [get] = useNuiCallback("getPlayer", () => setN((n) => n + 1), { mockData: {}, mockDelay: 0 });
      useEffect(() => {
        get().catch(() => {});
      }, [get]);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reports loading, result and error", async () => {
    vi.stubGlobal("fetch", async () => reply(200, '{"name":"x"}'));
    const callback = vi.fn();
    const { result } = renderHook(() => useNuiCallback("get", callback));
    await act(async () => {
      await result.current[0]();
    });
    expect(callback).toHaveBeenCalledWith({ name: "x" });
    expect(result.current[1]).toEqual({ loading: false, error: null });

    vi.stubGlobal("fetch", async () => reply(500));
    await act(async () => {
      await result.current[0]().catch(() => {});
    });
    expect(result.current[1].error?.message).toContain("(500)");
  });
});

describe("useNuiCallback delivery", () => {
  it("aborts nothing: a second call and unmounting leave earlier requests running", async () => {
    const signals: (AbortSignal | undefined)[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      signals.push(init.signal ?? undefined);
      await new Promise((r) => setTimeout(r, 10));
      return reply(200, '"done"');
    });
    const callback = vi.fn();
    const { result, unmount } = renderHook(() => useNuiCallback("buy", callback));
    let both: Promise<unknown[]>;
    act(() => {
      both = Promise.all([result.current[0](), result.current[0]()]);
    });
    unmount();
    await expect(both!).resolves.toEqual(["done", "done"]);
    expect(signals.every((s) => !s?.aborted)).toBe(true);
  });

  it("calls back for the latest call only", async () => {
    const ends: ((body: string) => void)[] = [];
    vi.stubGlobal("fetch", () => new Promise((r) => ends.push((body) => r(reply(200, body)))));
    const callback = vi.fn();
    const { result } = renderHook(() => useNuiCallback("get", callback));
    let first: Promise<unknown>, second: Promise<unknown>;
    act(() => {
      first = result.current[0]();
      second = result.current[0]();
    });
    await act(async () => {
      ends[1]('"new"');
      ends[0]('"old"');
      await Promise.all([first, second]);
    });
    expect(callback.mock.calls).toEqual([["new"]]);
    expect(result.current[1].loading).toBe(false);
  });
});

describe("useSendNui", () => {
  it("reports an HTTP error", async () => {
    vi.stubGlobal("fetch", async () => reply(404));
    const { result } = renderHook(() => useSendNui("missing"));
    let thrown: unknown;
    await act(async () => {
      await result.current[0]().catch((e) => (thrown = e));
    });
    expect(String(thrown)).toContain("(404)");
    expect(result.current[1].error?.message).toContain("(404)");
  });

  it("delivers every send: a later send or unmounting aborts nothing", async () => {
    const signals: (AbortSignal | undefined)[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      signals.push(init.signal ?? undefined);
      await new Promise((r) => setTimeout(r, 10));
      return reply(200);
    });
    const { result, unmount } = renderHook(() => useSendNui<number>("slide"));
    let all: Promise<unknown>;
    act(() => {
      all = Promise.all([result.current[0](1), result.current[0](2), result.current[0](3)]);
    });
    unmount();
    await expect(all!).resolves.toBeDefined();
    expect(signals.every((s) => !s?.aborted)).toBe(true);
  });

  it("follows the latest send: an older one that never answers does not keep it loading", async () => {
    const ends: (() => void)[] = [];
    vi.stubGlobal("fetch", () => new Promise((r) => ends.push(() => r(reply(200)))));
    const { result } = renderHook(() => useSendNui("a"));
    let second: Promise<void>;
    act(() => {
      void result.current[0]();
      second = result.current[0]();
    });
    expect(result.current[1].loading).toBe(true);
    await act(async () => {
      ends[1]();
      await second;
    });
    expect(result.current[1].loading).toBe(false);
  });
});
