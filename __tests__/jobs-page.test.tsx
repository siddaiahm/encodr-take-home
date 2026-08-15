import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JobsPage from "@/app/(app)/jobs/page";
import { ApiError } from "@/lib/client/api";
import type { Job } from "@/lib/types";

type JobsQueryState = {
  data?: Job[];
  isLoading: boolean;
  isError: boolean;
  refetch: ReturnType<typeof vi.fn>;
};

type CreateJobState = {
  mutateAsync: ReturnType<typeof vi.fn>;
  isPending: boolean;
};

const hookState = vi.hoisted(() => ({
  jobs: {
    data: [],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  } as JobsQueryState,
  createJob: {
    mutateAsync: vi.fn(),
    isPending: false,
  } as CreateJobState,
}));

vi.mock("@/lib/client/hooks", () => ({
  useJobs: () => hookState.jobs,
  useCreateJob: () => hookState.createJob,
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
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

const roots: Root[] = [];

function renderPage(): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => {
    root.render(<JobsPage />);
  });

  return container;
}

function inputById(container: HTMLElement, id: string): HTMLInputElement {
  const input = container.querySelector(`#${id}`);

  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`Unable to find input #${id}`);
  }

  return input;
}

function submitButton(container: HTMLElement): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (item) => item.textContent === "Create job",
  );

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error("Unable to find Create job button");
  }

  return button;
}

async function changeInput(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function submitForm(container: HTMLElement): Promise<void> {
  await act(async () => {
    submitButton(container).dispatchEvent(new MouseEvent("click", { bubbles: true }));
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

describe("JobsPage", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    hookState.jobs = {
      data: [],
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    };
    hookState.createJob = {
      mutateAsync: vi.fn(),
      isPending: false,
    };
  });

  afterEach(() => {
    for (const root of roots.splice(0)) {
      act(() => {
        root.unmount();
      });
    }
    document.body.innerHTML = "";
  });

  it("renders the create form and empty jobs state", () => {
    const container = renderPage();

    expect(container.textContent).toContain("New encode job");
    expect(container.textContent).toContain("Source URL");
    expect(container.textContent).toContain("Title");
    expect(container.textContent).toContain("No jobs yet.");
  });

  it("shows client validation errors for invalid source URLs", async () => {
    const container = renderPage();

    await changeInput(inputById(container, "sourceUrl"), "not a url");
    await submitForm(container);

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Enter a valid media URL");
    });
    expect(hookState.createJob.mutateAsync).not.toHaveBeenCalled();
  });

  it("submits valid create-job values and resets the form after success", async () => {
    hookState.createJob.mutateAsync.mockResolvedValueOnce(exampleJob);
    const container = renderPage();
    const sourceUrl = inputById(container, "sourceUrl");
    const title = inputById(container, "title");

    await changeInput(sourceUrl, "https://cdn.example.com/videos/input.mp4");
    await changeInput(title, "Input video");
    await submitForm(container);

    await waitForAssertion(() => {
      expect(hookState.createJob.mutateAsync).toHaveBeenCalledWith({
        sourceUrl: "https://cdn.example.com/videos/input.mp4",
        title: "Input video",
      });
    });
    await waitForAssertion(() => {
      expect(sourceUrl.value).toBe("");
      expect(title.value).toBe("");
    });
  });

  it("maps server field errors onto the source URL field", async () => {
    hookState.createJob.mutateAsync.mockRejectedValueOnce(
      new ApiError(400, "Validation failed", {
        sourceUrl: ["Source URL must start with http:// or https://"],
      }),
    );
    const container = renderPage();

    await changeInput(inputById(container, "sourceUrl"), "https://cdn.example.com/videos/input.mp4");
    await submitForm(container);

    await waitForAssertion(() => {
      expect(container.textContent).toContain("Source URL must start with http:// or https://");
    });
  });

  it("renders jobs as links with status badges", () => {
    hookState.jobs.data = [
      exampleJob,
      {
        ...exampleJob,
        id: "j_done",
        title: "Finished video",
        status: "COMPLETED",
      },
    ];

    const container = renderPage();
    const firstLink = container.querySelector('a[href="/jobs/j_123"]');
    const secondLink = container.querySelector('a[href="/jobs/j_done"]');

    expect(firstLink?.textContent).toContain("Input video");
    expect(firstLink?.textContent).toContain("NEW");
    expect(secondLink?.textContent).toContain("Finished video");
    expect(secondLink?.textContent).toContain("COMPLETED");
  });

  it("shows loading and error states", () => {
    hookState.jobs = {
      data: undefined,
      isLoading: true,
      isError: false,
      refetch: vi.fn(),
    };

    let container = renderPage();

    expect(container.textContent).toContain("Loading jobs");

    for (const root of roots.splice(0)) {
      act(() => {
        root.unmount();
      });
    }
    document.body.innerHTML = "";
    hookState.jobs = {
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: vi.fn(),
    };

    container = renderPage();
    const retry = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Retry",
    );

    expect(container.textContent).toContain("Couldn’t load jobs");
    act(() => {
      retry?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(hookState.jobs.refetch).toHaveBeenCalledTimes(1);
  });
});
