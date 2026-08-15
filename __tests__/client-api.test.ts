import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, AUTH_LOGOUT_EVENT } from "@/lib/client/api";
import { clearTokens, getAccessToken, getRefreshToken, setTokens } from "@/lib/client/token-store";

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "content-type": "application/json",
    },
    ...init,
  });
}

function getRequestHeaders(call: Parameters<typeof fetch>): Record<string, string> {
  const init = call[1] as RequestInit | undefined;
  return (init?.headers ?? {}) as Record<string, string>;
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
}

describe("client API wrapper", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearTokens();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
    clearTokens();
  });

  it("attaches the access token to requests", async () => {
    setTokens({ accessToken: "access_123", refreshToken: "refresh_123" });
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse([{ id: "j_1" }]));
    vi.stubGlobal("fetch", fetchMock);

    const result = await api.get<Array<{ id: string }>>("/api/jobs");

    expect(result).toEqual([{ id: "j_1" }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getRequestHeaders(fetchMock.mock.calls[0]).authorization).toBe("Bearer access_123");
  });

  it("sends JSON bodies for POST requests", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ id: "j_1" }, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await api.post("/api/jobs", {
      sourceUrl: "https://cdn.example.com/videos/input.mp4",
      title: "Input",
    });

    const [, init] = fetchMock.mock.calls[0];

    expect(init?.method).toBe("POST");
    expect(getRequestHeaders(fetchMock.mock.calls[0])["content-type"]).toBe("application/json");
    expect(init?.body).toBe(
      JSON.stringify({
        sourceUrl: "https://cdn.example.com/videos/input.mp4",
        title: "Input",
      }),
    );
  });

  it("refreshes once on 401 and retries the original request", async () => {
    setTokens({ accessToken: "expired_access", refreshToken: "refresh_123" });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ detail: "Not authenticated" }, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: "fresh_access" }))
      .mockResolvedValueOnce(jsonResponse([{ id: "j_1" }]));
    vi.stubGlobal("fetch", fetchMock);

    const result = await api.get<Array<{ id: string }>>("/api/jobs");

    expect(result).toEqual([{ id: "j_1" }]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe("/api/auth/refresh");
    expect(fetchMock.mock.calls[1][1]?.body).toBe(JSON.stringify({ refreshToken: "refresh_123" }));
    expect(getRequestHeaders(fetchMock.mock.calls[2]).authorization).toBe("Bearer fresh_access");
    expect(getAccessToken()).toBe("fresh_access");
    expect(getRefreshToken()).toBe("refresh_123");
  });

  it("clears auth and emits logout when refresh fails", async () => {
    setTokens({ accessToken: "expired_access", refreshToken: "bad_refresh" });
    const logoutHandler = vi.fn();
    window.addEventListener(AUTH_LOGOUT_EVENT, logoutHandler);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ detail: "Not authenticated" }, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ detail: "Invalid refresh token" }, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.get("/api/jobs")).rejects.toMatchObject({
      status: 401,
    });

    expect(logoutHandler).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();

    window.removeEventListener(AUTH_LOGOUT_EVENT, logoutHandler);
  });

  it("shares one in-flight refresh across concurrent 401 responses", async () => {
    setTokens({ accessToken: "expired_access", refreshToken: "refresh_123" });
    const refresh = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input) => {
      if (input === "/api/auth/refresh") {
        return refresh.promise;
      }

      const headers =
        fetchMock.mock.calls.at(-1)?.[1] && "headers" in fetchMock.mock.calls.at(-1)![1]!
          ? ((fetchMock.mock.calls.at(-1)![1] as RequestInit).headers as Record<string, string>)
          : {};

      if (headers.authorization === "Bearer fresh_access") {
        return Promise.resolve(jsonResponse({ ok: true }));
      }

      return Promise.resolve(jsonResponse({ detail: "Not authenticated" }, { status: 401 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = api.get<{ ok: boolean }>("/api/jobs");
    const second = api.get<{ ok: boolean }>("/api/jobs");

    await vi.waitFor(() => {
      expect(fetchMock.mock.calls.filter(([input]) => input === "/api/auth/refresh")).toHaveLength(1);
    });

    refresh.resolve(jsonResponse({ accessToken: "fresh_access" }));

    await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }]);
    expect(fetchMock.mock.calls.filter(([input]) => input === "/api/auth/refresh")).toHaveLength(1);
  });

  it("does not retry more than once after a refreshed request is still unauthorized", async () => {
    setTokens({ accessToken: "expired_access", refreshToken: "refresh_123" });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ detail: "Not authenticated" }, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: "fresh_access" }))
      .mockResolvedValueOnce(jsonResponse({ detail: "Still unauthorized" }, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.get("/api/jobs")).rejects.toMatchObject({
      status: 401,
      message: "Still unauthorized",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("maps server validation field errors onto ApiError", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        {
          detail: "Invalid job input",
          fieldErrors: {
            sourceUrl: ["Enter a valid media URL"],
          },
        },
        { status: 400 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.post("/api/jobs", { sourceUrl: "bad" })).rejects.toMatchObject({
      name: "ApiError",
      status: 400,
      message: "Validation failed",
      fieldErrors: {
        sourceUrl: ["Enter a valid media URL"],
      },
    } satisfies Partial<ApiError>);
  });
});
