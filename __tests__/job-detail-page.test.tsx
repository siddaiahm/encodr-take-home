import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JobDetailPage from "@/app/(app)/jobs/[id]/page";
import type { EncodeRun, Job, Stage } from "@/lib/types";

type JobQueryState = {
  data?: Job;
  isLoading: boolean;
  isError: boolean;
  refetch: ReturnType<typeof vi.fn>;
};

type RunQueryState = {
  data?: EncodeRun;
};

type StartRunState = {
  mutateAsync: ReturnType<typeof vi.fn>;
  isPending: boolean;
  isError: boolean;
  error: unknown;
};

type StreamState = {
  stage: Stage | null;
  progressPct: number;
  log: string[];
  error: string | null;
  connected: boolean;
  done: boolean;
};

const hookState = vi.hoisted(() => ({
  jobQuery: {
    data: undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  } as JobQueryState,
  runQuery: {
    data: undefined,
  } as RunQueryState,
  startRun: {
    mutateAsync: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
  } as StartRunState,
  stream: {
    stage: null,
    progressPct: 0,
    log: [],
    error: null,
    connected: false,
    done: false,
  } as StreamState,
  fetchRun: vi.fn(),
  latestStreamRunId: null as string | null,
  onTerminal: null as (() => Promise<void>) | null,
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();

  return {
    ...actual,
    use: (value: unknown) => value,
  };
});

vi.mock("@/lib/client/hooks", () => ({
  useJob: () => hookState.jobQuery,
  useRun: () => hookState.runQuery,
  useStartRun: () => hookState.startRun,
  fetchRun: (...args: unknown[]) => hookState.fetchRun(...args),
}));

vi.mock("@/lib/client/use-run-stream", () => ({
  useRunStream: (runId: string | null, onTerminal: () => Promise<void>) => {
    hookState.latestStreamRunId = runId;
    hookState.onTerminal = onTerminal;
    return hookState.stream;
  },
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

const exampleJob: Job = {
  id: "j_123",
  title: "Input video",
  sourceUrl: "https://cdn.example.com/videos/input.mp4",
  status: "NEW",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const completedRun: EncodeRun = {
  id: "r_done",
  jobId: "j_123",
  stage: "COMPLETED",
  progressPct: 100,
  result: {
    durationSec: 42,
    renditions: [
      {
        label: "1080p",
        width: 1920,
        height: 1080,
        sizeMb: 32,
      },
    ],
    warnings: ["Audio was normalized"],
  },
};

const roots: Root[] = [];

function renderPage(): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => {
    root.render(<JobDetailPage params={{ id: "j_123" } as unknown as Promise<{ id: string }>} />);
  });

  return container;
}

function buttonWithText(container: HTMLElement, text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (item) => item.textContent === text,
  );

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Unable to find button "${text}"`);
  }

  return button;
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

describe("JobDetailPage", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    hookState.jobQuery = {
      data: exampleJob,
      isLoading: false,
      isError: false,
      refetch: vi.fn().mockResolvedValue({ data: exampleJob }),
    };
    hookState.runQuery = {
      data: undefined,
    };
    hookState.startRun = {
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    };
    hookState.stream = {
      stage: null,
      progressPct: 0,
      log: [],
      error: null,
      connected: false,
      done: false,
    };
    hookState.fetchRun = vi.fn();
    hookState.latestStreamRunId = null;
    hookState.onTerminal = null;
  });

  afterEach(() => {
    for (const root of roots.splice(0)) {
      act(() => {
        root.unmount();
      });
    }
    document.body.innerHTML = "";
  });

  it("renders job metadata and the no-run empty state", () => {
    const container = renderPage();

    expect(container.textContent).toContain("Input video");
    expect(container.textContent).toContain("https://cdn.example.com/videos/input.mp4");
    expect(container.textContent).toContain("No run started yet.");
    expect(container.textContent).toContain("Start an encode to see live progress.");
  });

  it("starts a new encode run for the current job", async () => {
    hookState.startRun.mutateAsync.mockResolvedValueOnce({ runId: "r_new" });
    const container = renderPage();

    await act(async () => {
      buttonWithText(container, "Start encode").dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });

    expect(hookState.startRun.mutateAsync).toHaveBeenCalledWith({ jobId: "j_123" });
    await waitForAssertion(() => {
      expect(container.textContent).toContain("Run r_new");
    });
  });

  it("uses live stream progress instead of stale run query progress", async () => {
    hookState.jobQuery.data = {
      ...exampleJob,
      status: "RUNNING",
      latestRunId: "r_live",
    };
    hookState.runQuery.data = {
      id: "r_live",
      jobId: "j_123",
      stage: "QUEUED",
      progressPct: 1,
    };
    hookState.stream = {
      stage: "TRANSCODING",
      progressPct: 62,
      log: ["Transcoding chunks"],
      error: null,
      connected: true,
      done: false,
    };

    const container = renderPage();

    await waitForAssertion(() => {
      expect(hookState.latestStreamRunId).toBe("r_live");
      expect(container.textContent).toContain("TRANSCODING");
      expect(container.textContent).toContain("62%");
    });
    expect(container.textContent).not.toContain("1%");
  });

  it("shows failed run errors and retry copy", async () => {
    hookState.jobQuery.data = {
      ...exampleJob,
      status: "FAILED",
      latestRunId: "r_failed",
    };
    hookState.stream = {
      stage: "FAILED",
      progressPct: 73,
      log: ["Probe failed"],
      error: "Source appears corrupt",
      connected: false,
      done: true,
    };

    const container = renderPage();

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Retry encode");
      expect(container.textContent).toContain("FAILED");
      expect(container.textContent).toContain("Source appears corrupt");
    });
  });

  it("renders completed run results and warnings", () => {
    hookState.runQuery.data = completedRun;

    const container = renderPage();

    expect(container.textContent).toContain("Results");
    expect(container.textContent).toContain("Duration: 42s");
    expect(container.textContent).toContain("1080p");
    expect(container.textContent).toContain("1920 × 1080");
    expect(container.textContent).toContain("32 MB");
    expect(container.textContent).toContain("Audio was normalized");
  });

  it("refetches the job and stores the final run when the stream reaches terminal state", async () => {
    hookState.jobQuery.data = {
      ...exampleJob,
      status: "RUNNING",
      latestRunId: "r_done",
    };
    hookState.stream = {
      stage: "PACKAGING",
      progressPct: 88,
      log: [],
      error: null,
      connected: true,
      done: false,
    };
    hookState.fetchRun.mockResolvedValueOnce(completedRun);
    const container = renderPage();

    await waitForAssertion(() => {
      expect(hookState.latestStreamRunId).toBe("r_done");
      expect(hookState.onTerminal).toBeTypeOf("function");
    });
    await act(async () => {
      await hookState.onTerminal?.();
    });

    expect(hookState.jobQuery.refetch).toHaveBeenCalledTimes(1);
    expect(hookState.fetchRun).toHaveBeenCalledWith("r_done");
    await waitForAssertion(() => {
      expect(container.textContent).toContain("COMPLETED");
      expect(container.textContent).toContain("100%");
      expect(container.textContent).toContain("Results");
    });
  });

  it("shows loading and not-found states", () => {
    hookState.jobQuery = {
      data: undefined,
      isLoading: true,
      isError: false,
      refetch: vi.fn(),
    };

    let container = renderPage();

    expect(container.textContent).toContain("Loading job");

    for (const root of roots.splice(0)) {
      act(() => {
        root.unmount();
      });
    }
    document.body.innerHTML = "";
    hookState.jobQuery = {
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: vi.fn(),
    };

    container = renderPage();

    expect(container.textContent).toContain("Job not found");
    expect(container.querySelector('a[href="/jobs"]')?.textContent).toContain("Back to jobs");
  });
});
