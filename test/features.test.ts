import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  emitNuiEvent,
  fetchNui,
  fetchNuiRetry,
  NuiTimeoutError,
  onNuiEvent,
  registerMock,
  sendNui,
  setMockDefaults,
  useNuiEvent,
  useSendNui,
} from "../src/index";

const inGame = () => {
  (window as any).invokeNative = () => {};
};
const inBrowser = () => {
  delete (window as any).invokeNative;
};
const reply = (status: number, body = "") => ({ ok: status >= 200 && status < 300, status, text: async () => body });
// a fetch that only ends when its signal aborts
const hang = (_url: string, init: RequestInit) =>
  new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal!.reason)));

beforeEach(() => inGame());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  inBrowser();
  setMockDefaults({ delay: 500, reply: undefined });
});

describe("emitNuiEvent", () => {
  it("reaches useNuiEvent handlers at once", () => {
    const handler = vi.fn();
    renderHook(() => useNuiEvent("open", handler));
    emitNuiEvent("open", { id: 1 });
    expect(handler).toHaveBeenCalledWith({ id: 1 });
  });

  it("keeps calling the other handlers when one throws", () => {
    const report = vi.spyOn(window, "reportError").mockImplementation(() => {});
    const second = vi.fn();
    renderHook(() => useNuiEvent("open", () => { throw new Error("boom"); }));
    renderHook(() => useNuiEvent("open", second));
    emitNuiEvent("open", 1);
    expect(second).toHaveBeenCalledWith(1);
    expect(report).toHaveBeenCalledTimes(1);
    report.mockRestore();
  });

  it("uses one window listener for every handler and removes it with the last", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const a = renderHook(() => useNuiEvent("a", () => {}));
    const b = renderHook(() => useNuiEvent("b", () => {}));
    expect(add.mock.calls.filter(([t]) => t === "message")).toHaveLength(1);
    a.unmount();
    expect(remove.mock.calls.filter(([t]) => t === "message")).toHaveLength(0);
    b.unmount();
    expect(remove.mock.calls.filter(([t]) => t === "message")).toHaveLength(1);
    add.mockRestore();
    remove.mockRestore();
  });
});

describe("onNuiEvent", () => {
  it("hears window messages and emitNuiEvent until stopped", () => {
    const handler = vi.fn();
    const off = onNuiEvent("open", handler);
    window.dispatchEvent(new MessageEvent("message", { data: { action: "open", data: 1 } }));
    emitNuiEvent("open", 2);
    off();
    emitNuiEvent("open", 3);
    expect(handler.mock.calls).toEqual([[1], [2]]);
  });
});

describe("subscriptions", () => {
  it("a stop called twice leaves a later subscriber of the action connected", () => {
    const stopA = onNuiEvent("x", () => {});
    stopA();
    const b = vi.fn();
    onNuiEvent("x", b);
    stopA();
    emitNuiEvent("x", 1);
    window.dispatchEvent(new MessageEvent("message", { data: { action: "x", data: 2 } }));
    expect(b.mock.calls).toEqual([[1], [2]]);
  });

  it("skips a handler that an earlier handler stopped during the same message", () => {
    const seen: string[] = [];
    let stopB = () => {};
    onNuiEvent("y", () => {
      seen.push("a");
      stopB();
    });
    stopB = onNuiEvent("y", () => seen.push("b"));
    emitNuiEvent("y");
    expect(seen).toEqual(["a"]);
  });
});

describe("browser mocks", () => {
  beforeEach(() => inBrowser());

  it("answers a registered callback with the data it was sent", async () => {
    const off = registerMock("buy", async (data: { id: number }) => ({ ok: data.id === 2 }));
    setMockDefaults({ delay: 0 });
    await expect(fetchNui("buy", { id: 2 })).resolves.toEqual({ ok: true });
    off();
    await expect(fetchNui("buy", { id: 2 })).resolves.toBeNull();
  });

  it("lets a call's own mockData win", async () => {
    registerMock("get", () => "mock");
    await expect(fetchNui("get", undefined, { mockData: "inline", mockDelay: 0 })).resolves.toBe("inline");
  });

  it("answers unregistered callbacks with the default reply", async () => {
    setMockDefaults({ delay: 0, reply: (name) => `${name}:ok` });
    await expect(fetchNui("anything")).resolves.toBe("anything:ok");
  });

  it("runs the mock for useSendNui and sendNui", async () => {
    const mock = vi.fn();
    registerMock("close", mock);
    setMockDefaults({ delay: 0 });
    const { result } = renderHook(() => useSendNui("close", { mockDelay: 0 }));
    await act(async () => {
      await result.current[0]({ why: "x" });
    });
    sendNui("close", { why: "y" });
    await vi.waitFor(() => expect(mock).toHaveBeenCalledTimes(2));
    expect(mock.mock.calls).toEqual([[{ why: "x" }], [{ why: "y" }]]);
  });
});

describe("sendNui", () => {
  it("drops a failed request", async () => {
    const fetch = vi.fn(async () => reply(404));
    vi.stubGlobal("fetch", fetch);
    // an unhandled rejection would fail the run
    sendNui("missing", { a: 1 });
    await new Promise((r) => setTimeout(r, 20));
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("fetchNui timeout", () => {
  it("rejects with NuiTimeoutError and aborts the request", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return hang(url, init);
    });
    const error = (await fetchNui("slow", {}, { timeout: 20 }).catch((e: Error) => e)) as Error;
    expect(error).toBeInstanceOf(NuiTimeoutError);
    expect(error.message).toContain("slow (20 ms)");
    expect(signal?.aborted).toBe(true);
  });

  it("still follows the caller's signal", async () => {
    vi.stubGlobal("fetch", hang);
    const controller = new AbortController();
    const pending = fetchNui("slow", {}, { timeout: 1000, signal: controller.signal }).catch((e: Error) => e);
    controller.abort();
    const error = (await pending) as Error;
    expect(error).not.toBeInstanceOf(NuiTimeoutError);
    expect(error.name).toBe("AbortError");
  });

  it("passes the caller's signal through untouched without a timeout", async () => {
    let seen: AbortSignal | undefined;
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
      seen = init.signal ?? undefined;
      return reply(200);
    });
    const controller = new AbortController();
    await fetchNui("a", {}, { signal: controller.signal });
    expect(seen).toBe(controller.signal);
  });
});

describe("fetchNuiRetry", () => {
  it("repeats until the callback answers", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => (++calls < 3 ? reply(404) : reply(200, '"ready"')));
    await expect(fetchNuiRetry("uiLoaded", undefined, { interval: 5 })).resolves.toBe("ready");
    expect(calls).toBe(3);
  });

  it("rejects with the last error after the last attempt", async () => {
    const fetch = vi.fn(async () => reply(404));
    vi.stubGlobal("fetch", fetch);
    await expect(fetchNuiRetry("uiLoaded", undefined, { interval: 1, attempts: 3 })).rejects.toThrow("(404)");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("repeats an attempt that passes its timeout", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => (++calls < 2 ? hang(url, init) : Promise.resolve(reply(200, "1"))));
    await expect(fetchNuiRetry("uiLoaded", undefined, { interval: 5, timeout: 10 })).resolves.toBe(1);
    expect(calls).toBe(2);
  });

  it("rejects as soon as its signal aborts, also between attempts", async () => {
    vi.stubGlobal("fetch", async () => reply(404));
    const controller = new AbortController();
    const pending = fetchNuiRetry("uiLoaded", undefined, { interval: 300, signal: controller.signal });
    await new Promise((r) => setTimeout(r, 20));
    const started = Date.now();
    controller.abort();
    await expect(pending).rejects.toBeDefined();
    expect(Date.now() - started).toBeLessThan(50);
  });

  it("treats attempts NaN as the default", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => (++calls < 2 ? reply(404) : reply(200, "1")));
    await expect(fetchNuiRetry("uiLoaded", undefined, { interval: 1, attempts: Number("x") })).resolves.toBe(1);
  });

  it("stops when its signal aborts", async () => {
    const fetch = vi.fn(async () => reply(404));
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    const pending = fetchNuiRetry("uiLoaded", undefined, { interval: 20, signal: controller.signal });
    await new Promise((r) => setTimeout(r, 30));
    controller.abort();
    await expect(pending).rejects.toBeDefined();
    const count = fetch.mock.calls.length;
    await new Promise((r) => setTimeout(r, 60));
    expect(fetch.mock.calls.length).toBe(count);
  });
});
