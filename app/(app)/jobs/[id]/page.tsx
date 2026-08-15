"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

import { fetchRun, useJob, useRun, useStartRun } from "@/lib/client/hooks";
import { useRunStream } from "@/lib/client/use-run-stream";
import { ProgressBar } from "@/components/progress-bar";
import { StatusBadge } from "@/components/status-badge";
import type { EncodeRun } from "@/lib/types";

function RunResults({ run }: { run: EncodeRun }) {
  if (!run.result) return null;

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Results</h2>

      <p className="text-sm text-neutral-600">
        Duration: <span className="font-medium">{run.result.durationSec}s</span>
      </p>

      <div className="overflow-hidden rounded-md border border-neutral-200">
        <table className="w-full text-left text-sm">
          <thead className="bg-neutral-50 text-xs uppercase text-neutral-500">
            <tr>
              <th className="px-3 py-2">Label</th>
              <th className="px-3 py-2">Resolution</th>
              <th className="px-3 py-2">Size</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200">
            {run.result.renditions.map((rendition) => (
              <tr key={rendition.label}>
                <td className="px-3 py-2 font-medium">{rendition.label}</td>
                <td className="px-3 py-2">
                  {rendition.width} × {rendition.height}
                </td>
                <td className="px-3 py-2">{rendition.sizeMb} MB</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {run.result.warnings.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          <p className="font-medium">Warnings</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {run.result.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function RunLog({ entries }: { entries: string[] }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Log</h2>

      {entries.length === 0 ? (
        <p className="rounded-md border border-dashed border-neutral-300 p-4 text-sm text-neutral-500">
          No run messages yet.
        </p>
      ) : (
        <ol className="max-h-64 space-y-2 overflow-auto rounded-md border border-neutral-200 bg-neutral-950 p-4 text-xs text-neutral-100">
          {entries.map((entry, index) => (
            <li key={`${entry}-${index}`} className="font-mono">
              {entry}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default function JobDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const jobQuery = useJob(id);

  const [runId, setRunId] = useState<string | null>(null);
  const [terminalRun, setTerminalRun] = useState<EncodeRun | null>(null);

  const startRun = useStartRun(id);
  const runQuery = useRun(runId);

  useEffect(() => {
    if (jobQuery.data?.latestRunId && !runId) {
      setRunId(jobQuery.data.latestRunId);
    }
  }, [jobQuery.data?.latestRunId, runId]);

  const { refetch } = jobQuery;

  const handleTerminal = useCallback(async () => {
    await refetch();

    if (!runId) return;

    const run = await fetchRun(runId);
    setTerminalRun(run);
  }, [refetch, runId]);

  const stream = useRunStream(runId, handleTerminal);

  const currentRun = useMemo(() => {
    if (terminalRun) return terminalRun;

    if (stream.stage && runId) {
      return {
        id: runId,
        jobId: id,
        stage: stream.stage,
        progressPct: stream.progressPct,
        error: stream.error ?? undefined,
      } satisfies EncodeRun;
    }

    if (runQuery.data) return runQuery.data;

    return null;
  }, [
    id,
    runId,
    runQuery.data,
    stream.error,
    stream.progressPct,
    stream.stage,
    terminalRun,
  ]);

  const handleStartRun = async () => {
    setTerminalRun(null);

    const response = await startRun.mutateAsync({ jobId: id });
    setRunId(response.runId);
  };

  if (jobQuery.isLoading)
    return <p className="text-sm text-neutral-500">Loading job…</p>;
  if (jobQuery.isError || !jobQuery.data) {
    return (
      <div className="text-sm text-red-600">
        Job not found.{" "}
        <Link href="/jobs" className="underline">
          Back to jobs
        </Link>
      </div>
    );
  }

  const job = jobQuery.data;

  return (
    <div className="space-y-6">
      <Link href="/jobs" className="text-sm text-neutral-500 hover:underline">
        ← All jobs
      </Link>

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold">{job.title}</h1>
          <p className="truncate text-sm text-neutral-500">{job.sourceUrl}</p>
        </div>
        <StatusBadge value={job.status} />
      </div>

      <section className="space-y-4 rounded-md border border-neutral-200 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Encode run</h2>
            <p className="text-sm text-neutral-500">
              {runId ? `Run ${runId}` : "No run started yet."}
            </p>
          </div>

          <button
            type="button"
            onClick={handleStartRun}
            disabled={startRun.isPending || stream.connected}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {job.status === "FAILED"
              ? "Retry encode"
              : runId
                ? "Start new encode"
                : "Start encode"}
          </button>
        </div>

        {startRun.isError && (
          <p className="text-sm text-red-600">
            {startRun.error instanceof Error
              ? startRun.error.message
              : "Could not start run"}
          </p>
        )}

        {currentRun ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <StatusBadge value={currentRun.stage} />
              <span className="text-sm font-medium">
                {currentRun.progressPct}%
              </span>
            </div>

            <ProgressBar
              value={currentRun.progressPct}
              failed={currentRun.stage === "FAILED"}
            />

            {stream.connected && (
              <p className="text-sm text-neutral-500">
                Receiving live progress…
              </p>
            )}

            {currentRun.stage === "FAILED" && currentRun.error && (
              <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {currentRun.error}
              </div>
            )}
          </div>
        ) : (
          <p className="rounded-md border border-dashed border-neutral-300 p-4 text-sm text-neutral-500">
            Start an encode to see live progress.
          </p>
        )}
      </section>

      <RunLog entries={stream.log} />

      {currentRun?.stage === "COMPLETED" && <RunResults run={currentRun} />}
    </div>
  );
}
