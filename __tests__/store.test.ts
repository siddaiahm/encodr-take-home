import { describe, expect, it } from "vitest";
import {
  computeRun,
  createJob,
  FAIL_URL,
  getJob,
  getRun,
  listJobs,
  startRun,
  type RunRecord,
} from "@/lib/server/store";

const STARTED_AT = new Date("2026-01-01T00:00:00.000Z").getTime();
const SOURCE_URL = "https://cdn.example.com/videos/input.mp4";

function runRecord(sourceUrl = SOURCE_URL): RunRecord {
  return {
    id: "r_test",
    jobId: "j_test",
    sourceUrl,
    startedAt: STARTED_AT,
  };
}

function at(elapsedMs: number): number {
  return STARTED_AT + elapsedMs;
}

describe("encode run state machine", () => {
  it("starts queued with zero progress", () => {
    const run = computeRun(runRecord(), at(0));

    expect(run).toMatchObject({
      id: "r_test",
      jobId: "j_test",
      stage: "QUEUED",
      progressPct: 0,
    });
    expect(run.result).toBeUndefined();
    expect(run.error).toBeUndefined();
  });

  it("walks through the expected active stages over time", () => {
    expect(computeRun(runRecord(), at(3_000)).stage).toBe("DOWNLOADING");
    expect(computeRun(runRecord(), at(9_000)).stage).toBe("PROBING");
    expect(computeRun(runRecord(), at(13_000)).stage).toBe("TRANSCODING");
    expect(computeRun(runRecord(), at(27_000)).stage).toBe("PACKAGING");
  });

  it("keeps progress monotonic while the run is active", () => {
    const samples = [0, 1_500, 3_000, 6_000, 9_000, 13_000, 20_000, 27_000, 31_000].map(
      (elapsedMs) => computeRun(runRecord(), at(elapsedMs)).progressPct,
    );

    for (let index = 1; index < samples.length; index += 1) {
      expect(samples[index]).toBeGreaterThanOrEqual(samples[index - 1]);
    }

    expect(samples[0]).toBe(0);
    expect(samples.at(-1)).toBeLessThan(100);
  });

  it("completes after the planned duration and includes result data", () => {
    const run = computeRun(runRecord(), at(32_000));

    expect(run.stage).toBe("COMPLETED");
    expect(run.progressPct).toBe(100);
    expect(run.error).toBeUndefined();
    expect(run.result).toBeDefined();
    expect(run.result?.durationSec).toBeGreaterThan(0);
    expect(run.result?.renditions).toHaveLength(3);
    expect(run.result?.renditions[0]).toMatchObject({
      label: "1080p",
      width: 1920,
      height: 1080,
    });
    expect(run.result?.warnings.length).toBeGreaterThanOrEqual(1);
  });

  it("fails the corrupt source URL partway through the run", () => {
    const beforeFailure = computeRun(runRecord(FAIL_URL), at(17_000));
    const failed = computeRun(runRecord(FAIL_URL), at(18_000));

    expect(beforeFailure.stage).not.toBe("FAILED");
    expect(failed.stage).toBe("FAILED");
    expect(failed.progressPct).toBeGreaterThan(0);
    expect(failed.progressPct).toBeLessThan(100);
    expect(failed.error).toContain("corrupt");
    expect(failed.result).toBeUndefined();
  });

  it("does not return negative progress if now is earlier than startedAt", () => {
    const run = computeRun(runRecord(), STARTED_AT - 1_000);

    expect(run.stage).toBe("QUEUED");
    expect(run.progressPct).toBe(0);
  });

  it("stores started runs and returns their computed state", () => {
    const job = createJob({ sourceUrl: SOURCE_URL, title: "Test input" });
    const record = startRun(job.id);

    expect(record).not.toBeNull();
    expect(record?.jobId).toBe(job.id);
    expect(getRun("missing_run")).toBeNull();

    if (!record) throw new Error("Expected startRun to create a run");

    const run = getRun(record.id, record.startedAt);

    expect(run).toMatchObject({
      id: record.id,
      jobId: job.id,
      stage: "QUEUED",
    });
  });

  it("keeps jobs NEW before a run starts", () => {
    const job = createJob({ sourceUrl: SOURCE_URL, title: "Not started" });

    expect(getJob(job.id)?.status).toBe("NEW");
    expect(listJobs().find((item) => item.id === job.id)?.status).toBe("NEW");
  });

  it("reflects RUNNING status after a run starts", () => {
    const job = createJob({ sourceUrl: SOURCE_URL, title: "Running input" });
    const record = startRun(job.id);

    expect(record).not.toBeNull();
    expect(getJob(job.id, record?.startedAt)?.status).toBe("RUNNING");
    expect(listJobs(record?.startedAt).find((item) => item.id === job.id)?.status).toBe("RUNNING");
  });

  it("derives COMPLETED job status from the latest run", () => {
    const job = createJob({ sourceUrl: SOURCE_URL, title: "Completing input" });
    const record = startRun(job.id);

    if (!record) throw new Error("Expected startRun to create a run");

    const afterCompletion = record.startedAt + 32_000;

    expect(getJob(job.id, afterCompletion)?.status).toBe("COMPLETED");
    expect(listJobs(afterCompletion).find((item) => item.id === job.id)?.status).toBe(
      "COMPLETED",
    );
  });

  it("derives FAILED job status from the latest corrupt-source run", () => {
    const job = createJob({ sourceUrl: FAIL_URL, title: "Corrupt input" });
    const record = startRun(job.id);

    if (!record) throw new Error("Expected startRun to create a run");

    const afterFailure = record.startedAt + 18_000;

    expect(getJob(job.id, afterFailure)?.status).toBe("FAILED");
    expect(listJobs(afterFailure).find((item) => item.id === job.id)?.status).toBe("FAILED");
  });
});
