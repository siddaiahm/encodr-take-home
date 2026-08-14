import { randomUUID } from "node:crypto";
import {
  type EncodeResult,
  type EncodeRun,
  type Job,
  type Stage,
} from "@/lib/types";

// In-memory store. A single Node process in `next dev`, so module-level Maps are fine.
//
// The job/run CRUD below is provided. The interesting part — turning an in-flight run into a
// live stage + progress over ~20–40s — is left for you.

const jobs = new Map<string, Job>();
const runs = new Map<string, RunRecord>();

interface RunRecord {
  id: string;
  jobId: string;
  sourceUrl: string;
  startedAt: number; // epoch ms
}

/** The "magic" source URL that should always fail partway, so reviewers can see error handling. */
export const FAIL_URL = "https://cdn.example.com/videos/corrupt.mp4";

type StagePlanItem = {
  stage: Stage;
  durationMs: number;
  startProgress: number;
  endProgress: number;
  message: string;
};

const RUN_PLAN: StagePlanItem[] = [
  {
    stage: "QUEUED",
    durationMs: 3_000,
    startProgress: 0,
    endProgress: 5,
    message: "Run queued",
  },
  {
    stage: "DOWNLOADING",
    durationMs: 6_000,
    startProgress: 5,
    endProgress: 25,
    message: "Downloading source media",
  },
  {
    stage: "PROBING",
    durationMs: 4_000,
    startProgress: 25,
    endProgress: 35,
    message: "Inspecting media streams",
  },
  {
    stage: "TRANSCODING",
    durationMs: 14_000,
    startProgress: 35,
    endProgress: 82,
    message: "Transcoding renditions",
  },
  {
    stage: "PACKAGING",
    durationMs: 5_000,
    startProgress: 82,
    endProgress: 99,
    message: "Packaging outputs",
  },
];

const TOTAL_RUN_DURATION_MS = RUN_PLAN.reduce(
  (total, item) => total + item.durationMs,
  0,
);
const FAILURE_AT_MS = 18_000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function progressWithinStage(
  elapsedInStageMs: number,
  durationMs: number,
  startProgress: number,
  endProgress: number,
): number {
  const ratio = clamp(elapsedInStageMs / durationMs, 0, 1);
  return Math.round(startProgress + (endProgress - startProgress) * ratio);
}

function completedResult(): EncodeResult {
  return {
    durationSec: 184,
    renditions: [
      {
        label: "1080p",
        width: 1920,
        height: 1080,
        sizeMb: 82,
      },
      {
        label: "720p",
        width: 1280,
        height: 720,
        sizeMb: 46,
      },
      {
        label: "480p",
        width: 854,
        height: 480,
        sizeMb: 24,
      },
    ],
    warnings: ["Audio loudness normalized to streaming target"],
  };
}

/**
 * Compute a run's current state.
 *
 * Given a run record and a clock, derive { stage, progressPct, error?, result? }. Suggested approach:
 * model it as a pure function of elapsed time = (now - startedAt). Walk QUEUED → DOWNLOADING →
 * PROBING → TRANSCODING → PACKAGING over ~30s, then COMPLETED. If sourceUrl === FAIL_URL, end in
 * FAILED partway through. Keeping it pure (taking `now`) makes it easy to unit-test.
 */
export function computeRun(
  record: RunRecord,
  now: number = Date.now(),
): EncodeRun {
  const elapsedMs = clamp(now - record.startedAt, 0, Number.POSITIVE_INFINITY);

  if (record.sourceUrl === FAIL_URL && elapsedMs >= FAILURE_AT_MS) {
    return {
      id: record.id,
      jobId: record.jobId,
      stage: "FAILED",
      progressPct: 52,
      error: "Source media is corrupt and could not be transcoded.",
    };
  }

  if (elapsedMs >= TOTAL_RUN_DURATION_MS) {
    return {
      id: record.id,
      jobId: record.jobId,
      stage: "COMPLETED",
      progressPct: 100,
      result: completedResult(),
    };
  }

  let elapsedBeforeStage = 0;

  for (const item of RUN_PLAN) {
    const stageStartMs = elapsedBeforeStage;
    const stageEndMs = stageStartMs + item.durationMs;

    if (elapsedMs < stageEndMs) {
      return {
        id: record.id,
        jobId: record.jobId,
        stage: item.stage,
        progressPct: progressWithinStage(
          elapsedMs - stageStartMs,
          item.durationMs,
          item.startProgress,
          item.endProgress,
        ),
      };
    }
    elapsedBeforeStage = stageEndMs;
  }

  return {
    id: record.id,
    jobId: record.jobId,
    stage: "COMPLETED",
    progressPct: 100,
    result: completedResult(),
  };
}

// --- job/run CRUD (provided) ---

function jobWithComputedStatus(job: Job, now: number = Date.now()): Job {
  if (!job.latestRunId) {
    return job;
  }

  const runRecord = runs.get(job.latestRunId);

  if (!runRecord) {
    return job;
  }

  const run = computeRun(runRecord, now);

  if (run.stage === "COMPLETED") {
    return {
      ...job,
      status: "COMPLETED",
    };
  }

  if (run.stage === "FAILED") {
    return {
      ...job,
      status: "FAILED",
    };
  }

  return {
    ...job,
    status: "RUNNING",
  };
}

export function listJobs(now: number = Date.now()): Job[] {
  return [...jobs.values()]
    .map((job) => jobWithComputedStatus(job, now))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getJob(id: string, now: number = Date.now()): Job | null {
  const job = jobs.get(id);
  return job ? jobWithComputedStatus(job, now) : null;
}

export function createJob(input: { sourceUrl: string; title?: string }): Job {
  const id = `j_${randomUUID().slice(0, 8)}`;
  const sourceUrl = input.sourceUrl.trim();
  const job: Job = {
    id,
    title: input.title?.trim() || deriveTitle(sourceUrl),
    sourceUrl,
    status: "NEW",
    createdAt: new Date().toISOString(),
  };
  jobs.set(id, job);
  return job;
}

function deriveTitle(sourceUrl: string): string {
  try {
    const path = new URL(sourceUrl).pathname.replace(/\/+$/, "");
    const last = path.split("/").filter(Boolean).pop();
    return last ? decodeURIComponent(last) : "Untitled encode";
  } catch {
    return "Untitled encode";
  }
}

export function startRun(jobId: string): RunRecord | null {
  const job = jobs.get(jobId);
  if (!job) return null;
  const record: RunRecord = {
    id: `r_${randomUUID().slice(0, 8)}`,
    jobId,
    sourceUrl: job.sourceUrl,
    startedAt: Date.now(),
  };
  runs.set(record.id, record);
  job.latestRunId = record.id;
  job.status = "RUNNING";
  return record;
}

export function getRunRecord(id: string): RunRecord | null {
  return runs.get(id) ?? null;
}

export function getRun(id: string, now: number = Date.now()): EncodeRun | null {
  const record = runs.get(id);
  return record ? computeRun(record, now) : null;
}

export type { RunRecord };
