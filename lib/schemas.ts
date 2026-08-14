import { z } from "zod";

// Schemas are shared between client (React Hook Form resolver) and server (Route Handler validation),
// so the same rules apply in both places and field errors map cleanly back to the form.

const MEDIA_EXTENSIONS = [".mp4", ".mov", ".webm", ".mkv"] as const;

function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

export const sourceUrlSchema = z
  .string()
  .trim()
  .min(1, "Source URL is required")
  .superRefine((value, ctx) => {
    const url = parseUrl(value);

    if (!url) {
      ctx.addIssue({
        code: "custom",
        message: "Enter a valid media URL",
      });
      return;
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      ctx.addIssue({
        code: "custom",
        message: "Source URL must start with http:// or https://",
      });
      return;
    }

    const path = url.pathname.toLowerCase();
    const hasFilePath = path.split("/").some(Boolean);

    if (!hasFilePath || path === "/") {
      ctx.addIssue({
        code: "custom",
        message: "Source URL must include a media file path",
      });
      return;
    }

    if (!MEDIA_EXTENSIONS.some((extension) => path.endsWith(extension))) {
      ctx.addIssue({
        code: "custom",
        message: `Source URL must point to a supported media file (${MEDIA_EXTENSIONS.join(", ")})`,
      });
    }
  });

export const createJobSchema = z.object({
  sourceUrl: sourceUrlSchema,
  title: z
    .string()
    .trim()
    .max(80, "Keep the title under 80 characters")
    .optional()
    .or(z.literal("")),
});
export type CreateJobInput = z.infer<typeof createJobSchema>;

export const loginSchema = z.object({
  email: z.string().min(1, "Email is required").email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1, "refreshToken is required"),
});

export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

export const startRunSchema = z.object({
  jobId: z.string().min(1, "jobId is required"),
});

export type StartRunInput = z.infer<typeof startRunSchema>;
