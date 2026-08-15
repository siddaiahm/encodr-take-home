"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import type { CreateJobInput, StartRunInput } from "@/lib/schemas";
import type { EncodeRun, Job } from "@/lib/types";

export const jobKeys = {
  all: ["jobs"] as const,
  detail: (id: string) => ["jobs", id] as const,
};

export const runKeys = {
  all: ["runs"] as const,
  detail: (id: string) => ["runs", id] as const,
};

type StartRunResponse = {
  runId: string;
};

// Two worked examples to show the intended React Query pattern:
export function useJobs() {
  return useQuery({
    queryKey: jobKeys.all,
    queryFn: ({ signal }) => api.get<Job[]>("/api/jobs", signal),
  });
}

export function useJob(id: string) {
  return useQuery({
    queryKey: jobKeys.detail(id),
    queryFn: ({ signal }) => api.get<Job>(`/api/jobs/${id}`, signal),
  });
}

export function useCreateJob() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateJobInput) => api.post<Job>("/api/jobs", input),
    onSuccess: (job) => {
      queryClient.invalidateQueries({ queryKey: jobKeys.all });
      queryClient.setQueryData(jobKeys.detail(job.id), job);
    },
  });
}

export function useStartRun(jobId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input?: Partial<StartRunInput>) =>
      api.post<StartRunResponse>("/api/runs", {
        jobId: input?.jobId ?? jobId,
      }),
    onSuccess: ({ runId }) => {
      queryClient.invalidateQueries({ queryKey: jobKeys.all });
      queryClient.invalidateQueries({ queryKey: jobKeys.detail(jobId) });
      queryClient.invalidateQueries({ queryKey: runKeys.detail(runId) });
    },
  });
}

export function useRun(runId: string | null) {
  return useQuery({
    queryKey: runKeys.detail(runId ?? ""),
    queryFn: ({ signal }) => {
      if (!runId) throw new Error("runId is required");
      return api.get<EncodeRun>(`/api/runs/${runId}`, signal);
    },
    enabled: Boolean(runId),
  });
}

/** Imperative one-shot fetch of a run's current state. */
export function fetchRun(runId: string, signal?: AbortSignal) {
  return api.get<EncodeRun>(`/api/runs/${runId}`, signal);
}
