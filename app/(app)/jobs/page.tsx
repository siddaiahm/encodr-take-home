"use client";

import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { ApiError } from "@/lib/client/api";
import { useCreateJob, useJobs } from "@/lib/client/hooks";
import { createJobSchema, type CreateJobInput } from "@/lib/schemas";
import { StatusBadge } from "@/components/status-badge";

// Starting point: this renders the job list once GET /api/jobs works.
export default function JobsPage() {
  const jobs = useJobs();
  const createJob = useCreateJob();

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateJobInput>({
    resolver: zodResolver(createJobSchema),
    defaultValues: {
      sourceUrl: "",
      title: "",
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await createJob.mutateAsync(values);
      reset();
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors) {
        for (const [field, messages] of Object.entries(error.fieldErrors)) {
          const message = messages[0];

          if (!message) continue;

          if (field === "sourceUrl" || field === "title") {
            setError(field, {
              type: "server",
              message,
            });
          }
        }
        return;
      }

      setError("root", {
        type: "server",
        message:
          error instanceof Error ? error.message : "Could not create job",
      });
    }
  });

  return (
    <div className="space-y-8">
      <section>
        <h1 className="mb-4 text-xl font-semibold">New encode job</h1>
        <form
          onSubmit={onSubmit}
          className="space-y-4 rounded-md border border-neutral-200 p-4"
          noValidate
        >
          <div>
            <label
              htmlFor="sourceUrl"
              className="md-1 block text-sm font-medium"
            >
              Source URL
            </label>
            <input
              id="sourceUrl"
              {...register("sourceUrl")}
              type="url"
              placeholder="https://cd.example.com/videos/input.mp4"
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            />
            {errors.sourceUrl && (
              <p className="mt-1 text-xs text-red-600">
                {errors.sourceUrl.message}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="title" className="md-1 block text-sm font-medium">
              Title <span className="text-neutral-400">(optional)</span>
            </label>
            <input
              id="title"
              {...register("title")}
              type="text"
              placeholder="Launch trailer"
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            />
            {errors.title && (
              <p className="mt-1 text-xs text-red-600">
                {errors.title.message}
              </p>
            )}
          </div>
          {errors.root && (
            <p className="mt-1 text-xs text-red-600">{errors.root.message}</p>
          )}
          <button
            type="submit"
            disabled={isSubmitting || createJob.isPending}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {isSubmitting || createJob.isPending ? "Creating..." : "Create job"}
          </button>
        </form>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-semibold">Jobs</h2>
        {jobs.isLoading && (
          <p className="text-sm text-neutral-500">Loading jobs…</p>
        )}
        {jobs.isError && (
          <div className="text-sm text-red-600">
            Couldn’t load jobs (is GET /api/jobs implemented?).{" "}
            <button onClick={() => jobs.refetch()} className="underline">
              Retry
            </button>
          </div>
        )}
        {jobs.data?.length === 0 && (
          <p className="rounded-md border border-dashed border-neutral-300 p-4 text-sm text-neutral-500">
            No jobs yet.
          </p>
        )}
        {jobs.data && jobs.data.length > 0 && (
          <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-200">
            {jobs.data.map((job) => (
              <li key={job.id}>
                <Link
                  href={`/jobs/${job.id}`}
                  className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-neutral-50"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{job.title}</p>
                    <p className="truncate text-xs text-neutral-500">
                      {job.sourceUrl}
                    </p>
                  </div>
                  <StatusBadge value={job.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
