import { beforeEach, describe, expect, it, vi } from "vitest";
import { issueTokens } from "@/lib/server/auth";
import { GET as getJobById } from "@/app/api/jobs/[id]/route";
import { GET as listJobs, POST as createJob } from "@/app/api/jobs/route";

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

async function createValidJob(title = "Input video"): Promise<{
  id: string;
  title: string;
  sourceUrl: string;
  status: string;
  createdAt: string;
}> {
  const res = await createJob(
    authedJsonRequest("http://localhost/api/jobs", {
      sourceUrl: "https://cdn.example.com/videos/input.mp4",
      title,
    }),
  );

  expect(res.status).toBe(201);

  return res.json();
}

describe("jobs API routes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  });

  it("rejects unauthenticated job list requests", async () => {
    const res = await listJobs(new Request("http://localhost/api/jobs"));

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ detail: "Not authenticated" });
  });

  it("lists jobs for authenticated requests", async () => {
    const res = await listJobs(authedGetRequest("http://localhost/api/jobs"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(Array.isArray(body)).toBe(true);
  });

  it("creates a job for authenticated valid input", async () => {
    const job = await createValidJob("Launch cut");

    expect(job).toMatchObject({
      title: "Launch cut",
      sourceUrl: "https://cdn.example.com/videos/input.mp4",
      status: "NEW",
    });
    expect(job.id).toMatch(/^j_/);
    expect(new Date(job.createdAt).toString()).not.toBe("Invalid Date");
  });

  it("rejects unauthenticated job creation", async () => {
    const res = await createJob(
      new Request("http://localhost/api/jobs", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          sourceUrl: "https://cdn.example.com/videos/input.mp4",
        }),
      }),
    );

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ detail: "Not authenticated" });
  });

  it("returns field errors for invalid job input", async () => {
    const res = await createJob(
      authedJsonRequest("http://localhost/api/jobs", {
        sourceUrl: "not a url",
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body).toMatchObject({
      detail: "Invalid job input",
      fieldErrors: {
        sourceUrl: expect.arrayContaining([expect.any(String)]),
      },
    });
  });

  it("rejects invalid job JSON with 400", async () => {
    const res = await createJob(
      new Request("http://localhost/api/jobs", {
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

  it("returns job detail for authenticated requests", async () => {
    const job = await createValidJob("Detail input");

    const res = await getJobById(authedGetRequest(`http://localhost/api/jobs/${job.id}`), {
      params: Promise.resolve({ id: job.id }),
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      id: job.id,
      title: "Detail input",
      sourceUrl: "https://cdn.example.com/videos/input.mp4",
      status: "NEW",
    });
  });

  it("returns 404 for missing jobs", async () => {
    const res = await getJobById(authedGetRequest("http://localhost/api/jobs/missing"), {
      params: Promise.resolve({ id: "missing" }),
    });

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ detail: "Job not found" });
  });

  it("rejects unauthenticated job detail requests", async () => {
    const res = await getJobById(new Request("http://localhost/api/jobs/j_missing"), {
      params: Promise.resolve({ id: "j_missing" }),
    });

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ detail: "Not authenticated" });
  });
});
