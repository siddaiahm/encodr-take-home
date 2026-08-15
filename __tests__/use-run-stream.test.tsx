import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTokens, setTokens } from "@/lib/client/token-store";
import { useRunStream, type RunStreamState } from "@/lib/client/use-run-stream";
import type { RunEvent } from "@/lib/types";

type FetchEventSourceOptions = {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  openWhenHidden?: boolean;
  onmessage?: (message: { data: string }) => void;
  onclose?: () => void;
  onerror?: (error: unknown) => void;
};

const fetchEventSourceMock = vi.hoisted(() =>
  vi.fn<(_input: string, _options: FetchEventSourceOptions) => Promise<void>>(
    () => new Promise(() => {}),
  ),
);

vi.mock("@microsoft/fetch-event-source", () => ({
  fetchEventSource: fetchEventSourceMock,
}));

const roots: Root[] = [];
const renderCounts = {
  unstable: 0,
};

function HookHarness({
  runId,
  onTerminal,
}: {
  runId: string | null;
  onTerminal?: () => void;
}) {
  const state = useRunStream(runId, onTerminal);

  return <pre data-testid="state">{JSON.stringify(state)}</pre>;
}

function UnstableTerminalHarness({ runId }: { runId: string }) {
  renderCounts.unstable += 1;
  const state = useRunStream(runId, () => {
    // Intentionally unstable callback: this used to trigger stream reconnect loops.
  });

  return <pre data-testid="state">{JSON.stringify(state)}</pre>;
}

function renderHarness(runId: string | null, onTerminal?: () => void): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => {
    root.render(<HookHarness runId={runId} onTerminal={onTerminal} />);
  });

  return container;
}

function renderUnstableTerminalHarness(runId: string): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => {
    root.render(<UnstableTerminalHarness runId={runId} />);
  });

  return container;
}

function currentState(container: HTMLElement): RunStreamState {
  const raw = container.querySelector('[data-testid="state"]')?.textContent;
  if (!raw) throw new Error("Expected hook state to be rendered");
  return JSON.parse(raw) as RunStreamState;
}

function lastOptions(): FetchEventSourceOptions {
  const call = fetchEventSourceMock.mock.calls.at(-1);
  if (!call) throw new Error("Expected fetchEventSource to be called");
  return call[1];
}

function sendEvent(event: RunEvent): void {
  const options = lastOptions();
  act(() => {
    options.onmessage?.({ data: JSON.stringify(event) });
  });
}

async function waitForAssertion(assertion: () => void): Promise<void> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 25; attempt += 1) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  throw lastError;
}

describe("useRunStream", () => {
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    document.body.innerHTML = "";
    clearTokens();
    fetchEventSourceMock.mockClear();
    renderCounts.unstable = 0;
  });

  afterEach(() => {
    for (const root of roots.splice(0)) {
      act(() => {
        root.unmount();
      });
    }
    document.body.innerHTML = "";
    clearTokens();
    vi.unstubAllGlobals();
  });

  it("does not connect without a run id", () => {
    const container = renderHarness(null);

    expect(fetchEventSourceMock).not.toHaveBeenCalled();
    expect(currentState(container)).toEqual({
      stage: null,
      progressPct: 0,
      log: [],
      error: null,
      connected: false,
      done: false,
    });
  });

  it("reports a missing access token instead of connecting", async () => {
    const container = renderHarness("r_123");

    await waitForAssertion(() => {
      expect(currentState(container)).toMatchObject({
        error: "Missing access token",
        done: true,
        connected: false,
      });
    });
    expect(fetchEventSourceMock).not.toHaveBeenCalled();
  });

  it("opens the stream with an Authorization header", async () => {
    setTokens({ accessToken: "access_123", refreshToken: "refresh_123" });
    const container = renderHarness("r_123");

    await waitForAssertion(() => {
      expect(fetchEventSourceMock).toHaveBeenCalledTimes(1);
    });

    expect(fetchEventSourceMock).toHaveBeenCalledWith(
      "/api/runs/r_123/events",
      expect.objectContaining({
        headers: {
          authorization: "Bearer access_123",
        },
        openWhenHidden: true,
      }),
    );
    expect(lastOptions().signal).toBeInstanceOf(AbortSignal);
    expect(currentState(container).connected).toBe(true);
  });

  it("updates state from progress events and appends logs", async () => {
    setTokens({ accessToken: "access_123" });
    const container = renderHarness("r_123");

    await waitForAssertion(() => {
      expect(fetchEventSourceMock).toHaveBeenCalledTimes(1);
    });

    sendEvent({
      stage: "TRANSCODING",
      progressPct: 62,
      message: "Transcoding renditions",
    });

    expect(currentState(container)).toMatchObject({
      stage: "TRANSCODING",
      progressPct: 62,
      log: ["Transcoding renditions"],
      error: null,
      connected: true,
      done: false,
    });
  });

  it("records malformed progress events in the log", async () => {
    setTokens({ accessToken: "access_123" });
    const container = renderHarness("r_123");

    await waitForAssertion(() => {
      expect(fetchEventSourceMock).toHaveBeenCalledTimes(1);
    });

    act(() => {
      lastOptions().onmessage?.({ data: "{bad json" });
    });

    expect(currentState(container).log).toContain("Received malformed progress event");
  });

  it("marks completed events as done and calls onTerminal once", async () => {
    setTokens({ accessToken: "access_123" });
    const onTerminal = vi.fn();
    const container = renderHarness("r_123", onTerminal);

    await waitForAssertion(() => {
      expect(fetchEventSourceMock).toHaveBeenCalledTimes(1);
    });

    const completed: RunEvent = {
      stage: "COMPLETED",
      progressPct: 100,
      message: "Encode completed",
    };

    sendEvent(completed);
    sendEvent(completed);

    expect(currentState(container)).toMatchObject({
      stage: "COMPLETED",
      progressPct: 100,
      connected: false,
      done: true,
      error: null,
    });
    expect(onTerminal).toHaveBeenCalledTimes(1);
  });

  it("surfaces failed stream events as errors", async () => {
    setTokens({ accessToken: "access_123" });
    const onTerminal = vi.fn();
    const container = renderHarness("r_123", onTerminal);

    await waitForAssertion(() => {
      expect(fetchEventSourceMock).toHaveBeenCalledTimes(1);
    });

    sendEvent({
      stage: "FAILED",
      progressPct: 52,
      message: "Source media is corrupt and could not be transcoded.",
      error: "Source media is corrupt and could not be transcoded.",
    });

    expect(currentState(container)).toMatchObject({
      stage: "FAILED",
      progressPct: 52,
      connected: false,
      done: true,
      error: "Source media is corrupt and could not be transcoded.",
    });
    expect(onTerminal).toHaveBeenCalledTimes(1);
  });

  it("marks the stream disconnected on close and stores unexpected errors", async () => {
    setTokens({ accessToken: "access_123" });
    const container = renderHarness("r_123");

    await waitForAssertion(() => {
      expect(fetchEventSourceMock).toHaveBeenCalledTimes(1);
    });

    act(() => {
      lastOptions().onclose?.();
    });

    expect(currentState(container).connected).toBe(false);

    act(() => {
      try {
        lastOptions().onerror?.(new Error("network broke"));
      } catch {
        // The hook rethrows so fetch-event-source can reject/retry; state update is what we assert.
      }
    });

    expect(currentState(container)).toMatchObject({
      connected: false,
      error: "network broke",
    });
  });

  it("aborts the stream during cleanup", async () => {
    setTokens({ accessToken: "access_123" });
    renderHarness("r_123");

    await waitForAssertion(() => {
      expect(fetchEventSourceMock).toHaveBeenCalledTimes(1);
    });

    const signal = lastOptions().signal;

    act(() => {
      roots.pop()?.unmount();
    });

    expect(signal?.aborted).toBe(true);
  });

  it("does not reconnect when onTerminal callback identity changes each render", async () => {
    setTokens({ accessToken: "access_123" });
    const container = renderUnstableTerminalHarness("r_123");

    await waitForAssertion(() => {
      expect(fetchEventSourceMock).toHaveBeenCalledTimes(1);
    });

    sendEvent({
      stage: "TRANSCODING",
      progressPct: 62,
      message: "Transcoding renditions",
    });

    await waitForAssertion(() => {
      expect(currentState(container).stage).toBe("TRANSCODING");
    });

    expect(renderCounts.unstable).toBeGreaterThan(1);
    expect(fetchEventSourceMock).toHaveBeenCalledTimes(1);
    expect(lastOptions().signal?.aborted).toBe(false);
  });
});
