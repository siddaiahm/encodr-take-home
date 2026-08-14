import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { issueTokens } from "@/lib/server/auth";
import { GET as streamRunEvents } from "@/app/api/runs/[id]/events/route";
import { createJob, FAIL_URL, startRun } from "@/lib/server/store";
import type { RunEvent } from "@/lib/types";

const SOURCE_URL = "https://cdn.example.com/videos/input.mp4";

function authHeaders(): HeadersInit {
  const { accessToken } = issueTokens("u_demo");

  return {
    authorization: `Bearer ${accessToken}`,
  };
}

function requestForRun(runId: string, signal?: AbortSignal): Request {
  return new Request(`http://localhost/api/runs/${runId}/events`, {
    headers: authHeaders(),
    signal,
  });
}

function paramsForRun(runId: string): { params: Promise<{ id: string }> } {
  return {
    params: Promise.resolve({ id: runId }),
  };
}

function startTestRun(sourceUrl = SOURCE_URL): { runId: string } {
  const job = createJob({ sourceUrl, title: "Stream input" });
  const run = startRun(job.id);

  if (!run) throw new Error("Expected startRun to create a run");

  return { runId: run.id };
}

function parseFirstSseEvent(chunk: string): RunEvent {
  const dataLine = chunk
    .split("\n")
    .find((line) => line.startsWith("data: "));

  if (!dataLine) throw new Error(`Expected SSE data line in chunk: ${chunk}`);

  return JSON.parse(dataLine.slice("data: ".length)) as RunEvent;
}

async function readFirstEvent(res: Response, abortController: AbortController): Promise<RunEvent> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Expected response body to be readable");

  const { value } = await reader.read();
  abortController.abort();
  await reader.cancel();

  if (!value) throw new Error("Expected first SSE chunk");

  return parseFirstSseEvent(new TextDecoder().decode(value));
}

describe("run events SSE route", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects unauthenticated stream requests", async () => {
    const res = await streamRunEvents(new Request("http://localhost/api/runs/r_missing/events"), {
      params: Promise.resolve({ id: "r_missing" }),
    });

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ detail: "Not authenticated" });
  });

  it("returns 404 for missing runs", async () => {
    const res = await streamRunEvents(requestForRun("r_missing"), paramsForRun("r_missing"));

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ detail: "Run not found" });
  });

  it("opens an authenticated SSE stream with no-cache headers", async () => {
    const { runId } = startTestRun();
    const abortController = new AbortController();
    const res = await streamRunEvents(requestForRun(runId, abortController.signal), paramsForRun(runId));

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(res.headers.get("connection")).toBe("keep-alive");

    abortController.abort();
    await res.body?.cancel();
  });

  it("sends the current progress event immediately", async () => {
    const { runId } = startTestRun();
    const abortController = new AbortController();
    const res = await streamRunEvents(requestForRun(runId, abortController.signal), paramsForRun(runId));

    const event = await readFirstEvent(res, abortController);

    expect(event).toEqual({
      stage: "QUEUED",
      progressPct: 0,
      message: "Run queued",
    });
  });

  it("emits a completed terminal event and closes the stream", async () => {
    const { runId } = startTestRun();

    vi.advanceTimersByTime(32_000);

    const res = await streamRunEvents(requestForRun(runId), paramsForRun(runId));
    const text = await res.text();
    const event = parseFirstSseEvent(text);

    expect(event).toEqual({
      stage: "COMPLETED",
      progressPct: 100,
      message: "Encode completed",
    });
  });

  it("emits failed terminal events with an error for the corrupt URL", async () => {
    const { runId } = startTestRun(FAIL_URL);

    vi.advanceTimersByTime(18_000);

    const res = await streamRunEvents(requestForRun(runId), paramsForRun(runId));
    const text = await res.text();
    const event = parseFirstSseEvent(text);

    expect(event.stage).toBe("FAILED");
    expect(event.progressPct).toBeGreaterThan(0);
    expect(event.progressPct).toBeLessThan(100);
    expect(event.message).toContain("corrupt");
    expect(event.error).toContain("corrupt");
  });
});
