import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getUserIdFromRequest, issueTokens } from "@/lib/server/auth";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as refresh } from "@/app/api/auth/refresh/route";

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function readJson(res: Response): Promise<unknown> {
  return res.json();
}

describe("auth API routes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("logs in with valid demo credentials", async () => {
    const res = await login(
      jsonRequest("http://localhost/api/auth/login", {
        email: "demo@encodr.dev",
        password: "password123",
      }),
    );
    const body = await readJson(res);

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      user: {
        id: "u_demo",
        email: "demo@encodr.dev",
        name: "Demo User",
      },
    });
    expect(body).not.toHaveProperty("user.password");

    if (
      !body ||
      typeof body !== "object" ||
      !("accessToken" in body) ||
      typeof body.accessToken !== "string" ||
      !("refreshToken" in body) ||
      typeof body.refreshToken !== "string"
    ) {
      throw new Error("Expected login response to include accessToken and refreshToken");
    }

    expect(
      getUserIdFromRequest(
        new Request("http://localhost/api/jobs", {
          headers: { authorization: `Bearer ${body.accessToken}` },
        }),
      ),
    ).toBe("u_demo");
  });

  it("rejects invalid login input with 400", async () => {
    const res = await login(
      jsonRequest("http://localhost/api/auth/login", {
        email: "not-an-email",
        password: "",
      }),
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ detail: "Invalid login input" });
  });

  it("rejects invalid login JSON with 400", async () => {
    const res = await login(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{bad json",
      }),
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ detail: "Invalid JSON body" });
  });

  it("rejects wrong credentials with 401", async () => {
    const res = await login(
      jsonRequest("http://localhost/api/auth/login", {
        email: "demo@encodr.dev",
        password: "wrong-password",
      }),
    );

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ detail: "Invalid email or password" });
  });

  it("exchanges a valid refresh token for a new access token", async () => {
    const { refreshToken } = issueTokens("u_demo");

    vi.advanceTimersByTime(1_000);

    const res = await refresh(
      jsonRequest("http://localhost/api/auth/refresh", {
        refreshToken,
      }),
    );
    const body = await readJson(res);

    expect(res.status).toBe(200);

    if (
      !body ||
      typeof body !== "object" ||
      !("accessToken" in body) ||
      typeof body.accessToken !== "string"
    ) {
      throw new Error("Expected refresh response to include accessToken");
    }

    expect(
      getUserIdFromRequest(
        new Request("http://localhost/api/jobs", {
          headers: { authorization: `Bearer ${body.accessToken}` },
        }),
      ),
    ).toBe("u_demo");
  });

  it("rejects invalid refresh input with 400", async () => {
    const res = await refresh(
      jsonRequest("http://localhost/api/auth/refresh", {
        refreshToken: "",
      }),
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ detail: "Invalid refresh input" });
  });

  it("rejects invalid refresh tokens with 401", async () => {
    const res = await refresh(
      jsonRequest("http://localhost/api/auth/refresh", {
        refreshToken: "not-a-real-token",
      }),
    );

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ detail: "Invalid refresh token" });
  });
});
