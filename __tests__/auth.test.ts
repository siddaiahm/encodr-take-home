import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  authenticate,
  findUser,
  getUserIdFromRequest,
  issueAccessToken,
  issueTokens,
  verifyRefreshToken,
} from "@/lib/server/auth";

function requestWithBearerToken(token: string): Request {
  return new Request("http://localhost/api/jobs", {
    headers: {
      authorization: `Bearer ${token}`,
    },
  });
}

describe("mock auth core", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("authenticates the demo user without exposing the password", () => {
    const user = authenticate("demo@encodr.dev", "password123");

    expect(user).toEqual({
      id: "u_demo",
      email: "demo@encodr.dev",
      name: "Demo User",
    });
    expect(user).not.toHaveProperty("password");
  });

  it("matches email case-insensitively and rejects bad credentials", () => {
    expect(authenticate("DEMO@ENCODR.DEV", "password123")?.id).toBe("u_demo");
    expect(authenticate("demo@encodr.dev", "wrong-password")).toBeNull();
    expect(authenticate("missing@encodr.dev", "password123")).toBeNull();
  });

  it("finds users by id without exposing the password", () => {
    const user = findUser("u_demo");

    expect(user).toEqual({
      id: "u_demo",
      email: "demo@encodr.dev",
      name: "Demo User",
    });
    expect(user).not.toHaveProperty("password");
    expect(findUser("missing_user")).toBeNull();
  });

  it("issues separate access and refresh tokens for known users", () => {
    const tokens = issueTokens("u_demo");

    expect(tokens.accessToken).toBeTruthy();
    expect(tokens.refreshToken).toBeTruthy();
    expect(tokens.accessToken).not.toBe(tokens.refreshToken);
  });

  it("verifies access tokens from Authorization headers", () => {
    const { accessToken } = issueTokens("u_demo");

    expect(getUserIdFromRequest(requestWithBearerToken(accessToken))).toBe("u_demo");
  });

  it("verifies refresh tokens separately from access tokens", () => {
    const { accessToken, refreshToken } = issueTokens("u_demo");

    expect(verifyRefreshToken(refreshToken)).toBe("u_demo");
    expect(verifyRefreshToken(accessToken)).toBeNull();
  });

  it("does not allow refresh tokens to authenticate protected requests", () => {
    const { refreshToken } = issueTokens("u_demo");

    expect(getUserIdFromRequest(requestWithBearerToken(refreshToken))).toBeNull();
  });

  it("rejects missing or malformed Authorization headers", () => {
    const requestWithoutAuth = new Request("http://localhost/api/jobs");
    const requestWithBadScheme = new Request("http://localhost/api/jobs", {
      headers: {
        authorization: "Token abc123",
      },
    });
    const requestWithEmptyBearer = new Request("http://localhost/api/jobs", {
      headers: {
        authorization: "Bearer ",
      },
    });

    expect(getUserIdFromRequest(requestWithoutAuth)).toBeNull();
    expect(getUserIdFromRequest(requestWithBadScheme)).toBeNull();
    expect(getUserIdFromRequest(requestWithEmptyBearer)).toBeNull();
  });

  it("rejects expired access tokens while keeping refresh tokens valid", () => {
    const { accessToken, refreshToken } = issueTokens("u_demo");

    vi.advanceTimersByTime(61_000);

    expect(getUserIdFromRequest(requestWithBearerToken(accessToken))).toBeNull();
    expect(verifyRefreshToken(refreshToken)).toBe("u_demo");
  });

  it("issues a new access token for a known user id", () => {
    const accessToken = issueAccessToken("u_demo");

    expect(getUserIdFromRequest(requestWithBearerToken(accessToken))).toBe("u_demo");
  });

  it("rejects tampered tokens", () => {
    const { accessToken, refreshToken } = issueTokens("u_demo");
    const tamperedAccessToken = `${accessToken.slice(0, -1)}x`;
    const tamperedRefreshToken = `${refreshToken.slice(0, -1)}x`;

    expect(getUserIdFromRequest(requestWithBearerToken(tamperedAccessToken))).toBeNull();
    expect(verifyRefreshToken(tamperedRefreshToken)).toBeNull();
  });

  it("does not issue tokens for unknown users", () => {
    expect(() => issueTokens("missing_user")).toThrow("unknown user");
    expect(() => issueAccessToken("missing_user")).toThrow("unknown user");
  });
});
