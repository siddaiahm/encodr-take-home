import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/lib/client/auth-context";
import { AUTH_LOGOUT_EVENT } from "@/lib/client/api";
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setStoredUser,
  setTokens,
} from "@/lib/client/token-store";

const router = vi.hoisted(() => ({
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

const demoUser = {
  id: "u_demo",
  email: "demo@encodr.dev",
  name: "Demo User",
};

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "content-type": "application/json",
    },
    ...init,
  });
}

function AuthConsumer() {
  const { login, logout, ready, user } = useAuth();

  return (
    <div>
      <p data-testid="ready">{ready ? "ready" : "loading"}</p>
      <p data-testid="user">{user ? user.email : "signed out"}</p>
      <button
        type="button"
        onClick={() => {
          void login("demo@encodr.dev", "password123").catch(() => {});
        }}
      >
        Login
      </button>
      <button type="button" onClick={logout}>
        Logout
      </button>
    </div>
  );
}

function renderAuth() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(
    <AuthProvider>
      <AuthConsumer />
    </AuthProvider>,
    );
  });

  return { container, root };
}

function textByTestId(container: HTMLElement, testId: string): string {
  return container.querySelector(`[data-testid="${testId}"]`)?.textContent ?? "";
}

function buttonByName(container: HTMLElement, name: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (item) => item.textContent === name,
  );

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Unable to find button named ${name}`);
  }

  return button;
}

async function click(button: HTMLButtonElement): Promise<void> {
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

async function waitForAssertion(assertion: () => void): Promise<void> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 20; attempt += 1) {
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

describe("AuthProvider", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    document.body.innerHTML = "";
    window.localStorage.clear();
    clearTokens();
    router.replace.mockClear();
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    root = null;
    container = null;
    vi.unstubAllGlobals();
    window.localStorage.clear();
    clearTokens();
  });

  it("hydrates stored auth state on mount", async () => {
    setTokens({ accessToken: "stored_access", refreshToken: "stored_refresh" });
    setStoredUser(demoUser);

    ({ container, root } = renderAuth());

    await waitForAssertion(() => {
      expect(textByTestId(container!, "ready")).toBe("ready");
    });

    expect(textByTestId(container, "user")).toBe("demo@encodr.dev");
    expect(getAccessToken()).toBe("stored_access");
    expect(getRefreshToken()).toBe("stored_refresh");
  });

  it("logs in, stores tokens, and updates auth state", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        accessToken: "access_123",
        refreshToken: "refresh_123",
        user: demoUser,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    ({ container, root } = renderAuth());
    await click(buttonByName(container, "Login"));

    await waitForAssertion(() => {
      expect(textByTestId(container!, "user")).toBe("demo@encodr.dev");
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/login",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          email: "demo@encodr.dev",
          password: "password123",
        }),
      }),
    );
    expect(getAccessToken()).toBe("access_123");
    expect(getRefreshToken()).toBe("refresh_123");
    expect(window.localStorage.getItem("encodr.user")).toBe(JSON.stringify(demoUser));
  });

  it("keeps the user signed out when login fails", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        {
          detail: "Invalid email or password",
        },
        { status: 401 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    ({ container, root } = renderAuth());
    await click(buttonByName(container, "Login"));

    await waitForAssertion(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    expect(textByTestId(container, "user")).toBe("signed out");
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });

  it("logs out by clearing auth state and redirecting to sign-in", async () => {
    setTokens({ accessToken: "stored_access", refreshToken: "stored_refresh" });
    setStoredUser(demoUser);

    ({ container, root } = renderAuth());

    await waitForAssertion(() => {
      expect(textByTestId(container!, "user")).toBe("demo@encodr.dev");
    });

    await click(buttonByName(container, "Logout"));

    expect(textByTestId(container, "user")).toBe("signed out");
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(window.localStorage.getItem("encodr.user")).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/signin");
  });

  it("logs out when the global auth logout event is dispatched", async () => {
    setTokens({ accessToken: "stored_access", refreshToken: "stored_refresh" });
    setStoredUser(demoUser);

    ({ container, root } = renderAuth());

    await waitForAssertion(() => {
      expect(textByTestId(container!, "user")).toBe("demo@encodr.dev");
    });

    act(() => {
      window.dispatchEvent(new Event(AUTH_LOGOUT_EVENT));
    });

    await waitForAssertion(() => {
      expect(textByTestId(container!, "user")).toBe("signed out");
    });

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/signin");
  });
});
