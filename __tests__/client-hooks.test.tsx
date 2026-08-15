import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/client/api";
import {
  fetchRun,
  jobKeys,
  runKeys,
  useCreateJob,
  useRun,
  useStartRun,
} from "@/lib/client/hooks";
import type { EncodeRun, Job } from "@/lib/types";

vi.mock("@/lib/client/api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

const apiMock = vi.mocked(api);

const createdJob: Job = {
  id: "j_123",
  title: "Input",
  sourceUrl: "https://cdn.example.com/videos/input.mp4",
  status: "NEW",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const queuedRun: EncodeRun = {
  id: "r_123",
  jobId: "j_123",
  stage: "QUEUED",
  progressPct: 0,
};

function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

function CreateJobHarness({ onDone }: { onDone?: () => void }) {
  const createJob = useCreateJob();

  return (
    <button
      type="button"
      onClick={() => {
        void createJob
          .mutateAsync({
            sourceUrl: "https://cdn.example.com/videos/input.mp4",
            title: "Input",
          })
          .then(onDone);
      }}
    >
      Create job
    </button>
  );
}

function StartRunHarness({ jobId, onDone }: { jobId: string; onDone?: () => void }) {
  const startRun = useStartRun(jobId);

  return (
    <button
      type="button"
      onClick={() => {
        void startRun.mutateAsync(undefined).then(onDone);
      }}
    >
      Start run
    </button>
  );
}

function UseRunHarness({ runId }: { runId: string | null }) {
  const run = useRun(runId);

  return <p data-testid="run-stage">{run.data?.stage ?? "no run"}</p>;
}

function renderWithClient(client: QueryClient, element: React.ReactNode): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => {
    root.render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
  });

  return container;
}

async function click(button: HTMLButtonElement): Promise<void> {
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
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

const roots: Root[] = [];

describe("client React Query hooks", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    apiMock.get.mockReset();
    apiMock.post.mockReset();
  });

  afterEach(() => {
    for (const root of roots.splice(0)) {
      act(() => {
        root.unmount();
      });
    }
    document.body.innerHTML = "";
  });

  it("creates jobs, invalidates the jobs list, and primes job detail cache", async () => {
    const client = createTestQueryClient();
    client.setQueryData(jobKeys.all, []);
    apiMock.post.mockResolvedValueOnce(createdJob);
    let done = false;
    const container = renderWithClient(client, <CreateJobHarness onDone={() => (done = true)} />);

    await click(container.querySelector("button") as HTMLButtonElement);

    await waitForAssertion(() => {
      expect(done).toBe(true);
    });

    expect(apiMock.post).toHaveBeenCalledWith("/api/jobs", {
      sourceUrl: "https://cdn.example.com/videos/input.mp4",
      title: "Input",
    });
    expect(client.getQueryData(jobKeys.detail("j_123"))).toEqual(createdJob);
    expect(client.getQueryState(jobKeys.all)?.isInvalidated).toBe(true);
  });

  it("starts runs and invalidates related job/run queries", async () => {
    const client = createTestQueryClient();
    client.setQueryData(jobKeys.all, [createdJob]);
    client.setQueryData(jobKeys.detail("j_123"), createdJob);
    client.setQueryData(runKeys.detail("r_123"), queuedRun);
    apiMock.post.mockResolvedValueOnce({ runId: "r_123" });
    let done = false;
    const container = renderWithClient(
      client,
      <StartRunHarness jobId="j_123" onDone={() => (done = true)} />,
    );

    await click(container.querySelector("button") as HTMLButtonElement);

    await waitForAssertion(() => {
      expect(done).toBe(true);
    });

    expect(apiMock.post).toHaveBeenCalledWith("/api/runs", { jobId: "j_123" });
    expect(client.getQueryState(jobKeys.all)?.isInvalidated).toBe(true);
    expect(client.getQueryState(jobKeys.detail("j_123"))?.isInvalidated).toBe(true);
    expect(client.getQueryState(runKeys.detail("r_123"))?.isInvalidated).toBe(true);
  });

  it("fetches run state only when a run id is available", async () => {
    const client = createTestQueryClient();
    apiMock.get.mockResolvedValueOnce(queuedRun);
    const container = renderWithClient(client, <UseRunHarness runId={null} />);

    expect(container.querySelector('[data-testid="run-stage"]')?.textContent).toBe("no run");
    expect(apiMock.get).not.toHaveBeenCalled();

    act(() => {
      roots[0].render(
        <QueryClientProvider client={client}>
          <UseRunHarness runId="r_123" />
        </QueryClientProvider>,
      );
    });

    await waitForAssertion(() => {
      expect(container.querySelector('[data-testid="run-stage"]')?.textContent).toBe("QUEUED");
    });

    expect(apiMock.get).toHaveBeenCalledWith("/api/runs/r_123", expect.any(AbortSignal));
  });

  it("fetchRun performs an imperative run fetch", async () => {
    const signal = new AbortController().signal;
    apiMock.get.mockResolvedValueOnce(queuedRun);

    await expect(fetchRun("r_123", signal)).resolves.toEqual(queuedRun);

    expect(apiMock.get).toHaveBeenCalledWith("/api/runs/r_123", signal);
  });
});
