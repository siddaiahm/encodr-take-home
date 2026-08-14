import { createHmac, timingSafeEqual } from "node:crypto";

import type { User } from "@/lib/types";

// Mock auth for the exercise — no real identity provider, no database.

type TokenType = "access" | "refresh";

type TokenPayload = {
  sub: string;
  type: TokenType;
  iat: number;
  exp: number;
};

const ACCESS_TOKEN_TTL_SECONDS = 60;
const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;

const TOKEN_SECRET =
  process.env.ENCODR_TOKEN_SECRET ?? "encodr-take-home-dev-secret";

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function base64UrlDecode(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8");
}

function sign(value: string): string {
  return createHmac("sha256", TOKEN_SECRET).update(value).digest("base64url");
}

function isTokenPayload(value: unknown): value is TokenPayload {
  if (!value || typeof value !== "object") return false;

  const payload = value as Partial<TokenPayload>;

  return (
    typeof payload.sub === "string" &&
    (payload.type === "access" || payload.type === "refresh") &&
    typeof payload.iat === "number" &&
    typeof payload.exp === "number"
  );
}

function issueToken(
  userId: string,
  type: TokenType,
  ttlSeconds: number,
): string {
  const now = Math.floor(Date.now() / 1000);

  const header = {
    alg: "HS256",
    typ: "JWT",
  };

  const payload: TokenPayload = {
    sub: userId,
    type,
    iat: now,
    exp: now + ttlSeconds,
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const data = `${encodedHeader}.${encodedPayload}`;
  const signature = sign(data);

  return `${data}.${signature}`;
}

function signaturesMatch(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);

  if (actualBuffer.length !== expectedBuffer.length) return false;

  return timingSafeEqual(actualBuffer, expectedBuffer);
}

function verifyToken(token: string, expectedType: TokenType): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [encodedHeader, encodedPayload, signature] = parts;
  if (!encodedHeader || !encodedPayload || !signature) return null;

  const data = `${encodedHeader}.${encodedPayload}`;
  const expectedSignature = sign(data);

  if (!signaturesMatch(signature, expectedSignature)) return null;

  try {
    const parsedPayload = JSON.parse(
      base64UrlDecode(encodedPayload),
    ) as unknown;

    if (!isTokenPayload(parsedPayload)) return null;
    if (parsedPayload.type !== expectedType) return null;
    if (parsedPayload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (!findUser(parsedPayload.sub)) return null;

    return parsedPayload.sub;
  } catch {
    return null;
  }
}

// The one hard-coded user. Documented in the README.
const USERS: (User & { password: string })[] = [
  {
    id: "u_demo",
    email: "demo@encodr.dev",
    name: "Demo User",
    password: "password123",
  },
];

export function authenticate(email: string, password: string): User | null {
  const user = USERS.find((u) => u.email.toLowerCase() === email.toLowerCase());
  if (!user || user.password !== password) return null;
  const { password: _pw, ...safe } = user;
  return safe;
}

export function findUser(id: string): User | null {
  const user = USERS.find((u) => u.id === id);
  if (!user) return null;
  const { password: _pw, ...safe } = user;
  return safe;
}

export function issueTokens(userId: string): {
  accessToken: string;
  refreshToken: string;
} {
  if (!findUser(userId)) {
    throw new Error("Cannot issue token for unknown user");
  }

  return {
    accessToken: issueToken(userId, "access", ACCESS_TOKEN_TTL_SECONDS),
    refreshToken: issueToken(userId, "refresh", REFRESH_TOKEN_TTL_SECONDS),
  };
}

export function issueAccessToken(userId: string): string {
  if (!findUser(userId)) {
    throw new Error("Cannot issue an access token for unknown user");
  }

  return issueToken(userId, "access", ACCESS_TOKEN_TTL_SECONDS);
}

/** Return the authenticated userId from the request, or null. */
export function getUserIdFromRequest(req: Request): string | null {
  const authorization = req.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return null;

  const token = authorization.slice("Bearer ".length).trim();
  if (!token) return null;

  return verifyToken(token, "access");
}

/** Verify a refresh token and return its subject (userId), or null. */
export function verifyRefreshToken(token: string): string | null {
  return verifyToken(token, "refresh");
}
