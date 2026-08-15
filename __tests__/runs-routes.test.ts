import { beforeEach, describe, expect, it, vi } from "vitest";
import { issueTokens } from "@/lib/server/auth";
import { GET as getRunById } from "@/app/api/runs/[id]/route";
import { POST as startRunRoute } from "@/app/api/runs/route";
import { createJob, FAIL_URL } from "@/lib/server/store";

function authHeaders(): HeadersInit {
  const { accessToken } = issueTokens("u_demo");

  return {
    authorization: `Bearer ${accessToken}`,
  };
}

function authedJsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: {
      ...authHeaders(),
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function authedGetRequest(url: string): Request {
  return new Request(url, {
    headers: authHeaders(),
  });
}

async function createRun(sourceUrl = "https://cdn.example.com/videos/input.mp4"): Promise<{
  jobId: string;
  runId: string;
}> {
  const job = createJob({ sourceUrl, title: "Route test input" });
  const res = await startRunRoute(
    authedJsonRequest("http://localhost/api/runs", {
      jobId: job.id,
    }),
  );

  expect(res.status).toBe(201);
  const body = (await res.json()) as { runId: string };

  return { jobId: job.id, runId: body.runId };
}

describe("runs API routes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  });

  it("rejects unauthenticated start-run requests", async () => {
    const res = await startRunRoute(
      new Request("http://localhost/api/runs", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ jobId: "j_missing" }),
      }),
    );

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ detail: "Not authenticated" });
  });

  it("returns field errors for invalid start-run input", async () => {
    const res = await startRunRoute(
      authedJsonRequest("http://localhost/api/runs", {
        jobId: "",
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body).toMatchObject({
      detail: "Invalid run input",
      fieldErrors: {
        jobId: expect.arrayContaining([expect.any(String)]),
      },
    });
  });

  it("rejects invalid start-run JSON with 400", async () => {
    const res = await startRunRoute(
      new Request("http://localhost/api/runs", {
        method: "POST",
        headers: {
          ...authHeaders(),
          "content-type": "application/json",
        },
        body: "{bad json",
      }),
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ detail: "Invalid JSON body" });
  });

  it("returns 404 when starting a run for a missing job", async () => {
    const res = await startRunRoute(
      authedJsonRequest("http://localhost/api/runs", {
        jobId: "j_missing",
      }),
    );

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ detail: "Job not found" });
  });

  it("starts a run for an existing job", async () => {
    const { runId } = await createRun();

    expect(runId).toMatch(/^r_/);
  });

  it("rejects unauthenticated run detail requests", async () => {
    const res = await getRunById(new Request("http://localhost/api/runs/r_missing"), {
      params: Promise.resolve({ id: "r_missing" }),
    });

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ detail: "Not authenticated" });
  });

  it("returns 404 for missing run detail", async () => {
    const res = await getRunById(authedGetRequest("http://localhost/api/runs/r_missing"), {
      params: Promise.resolve({ id: "r_missing" }),
    });

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ detail: "Run not found" });
  });

  it("returns current run detail", async () => {
    const { jobId, runId } = await createRun();

    const res = await getRunById(authedGetRequest(`http://localhost/api/runs/${runId}`), {
      params: Promise.resolve({ id: runId }),
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      id: runId,
      jobId,
      stage: "QUEUED",
      progressPct: 0,
    });
  });

  it("eventually returns completed run results", async () => {
    const { runId } = await createRun();

    vi.advanceTimersByTime(32_000);

    const res = await getRunById(authedGetRequest(`http://localhost/api/runs/${runId}`), {
      params: Promise.resolve({ id: runId }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      stage: "COMPLETED",
      progressPct: 100,
      result: {
        durationSec: expect.any(Number),
        renditions: expect.arrayContaining([
          expect.objectContaining({
            label: "1080p",
          }),
        ]),
      },
    });
  });

  it("eventually returns failed state for corrupt URL runs", async () => {
    const { runId } = await createRun(FAIL_URL);

    vi.advanceTimersByTime(18_000);

    const res = await getRunById(authedGetRequest(`http://localhost/api/runs/${runId}`), {
      params: Promise.resolve({ id: runId }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      stage: "FAILED",
      error: expect.stringContaining("corrupt"),
    });
  });
});
