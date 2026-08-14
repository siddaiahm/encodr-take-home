import { describe, expect, it } from "vitest";
import {
  createJobSchema,
  loginSchema,
  refreshTokenSchema,
  startRunSchema,
} from "@/lib/schemas";

describe("shared schemas", () => {
  it("accepts valid http(s) media URLs, including the corrupt-url failure fixture", () => {
    expect(
      createJobSchema.safeParse({
        sourceUrl: "https://cdn.example.com/videos/input.mp4",
        title: "Launch cut",
      }).success,
    ).toBe(true);

    expect(
      createJobSchema.safeParse({
        sourceUrl: "https://cdn.example.com/videos/corrupt.mp4",
      }).success,
    ).toBe(true);
  });

  it("rejects malformed, non-http, host-only, and unsupported source URLs", () => {
    const invalidUrls = [
      "not a url",
      "ftp://cdn.example.com/videos/input.mp4",
      "https://cdn.example.com",
      "https://cdn.example.com/videos/input.txt",
    ];

    for (const sourceUrl of invalidUrls) {
      expect(createJobSchema.safeParse({ sourceUrl }).success).toBe(false);
    }
  });

  it("validates auth and run request bodies", () => {
    expect(
      loginSchema.safeParse({
        email: "demo@encodr.dev",
        password: "password123",
      }).success,
    ).toBe(true);
    expect(loginSchema.safeParse({ email: "demo", password: "" }).success).toBe(
      false,
    );
    expect(
      refreshTokenSchema.safeParse({ refreshToken: "refresh-token" }).success,
    ).toBe(true);
    expect(startRunSchema.safeParse({ jobId: "job_123" }).success).toBe(true);
  });
});
