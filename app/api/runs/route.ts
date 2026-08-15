import z from "zod";

import { StartRunInput, startRunSchema } from "@/lib/schemas";
import { error, json, withAuth } from "@/lib/server/http";
import { startRun } from "@/lib/server/store";

// POST start run: auth-guarded — start an encode run for { jobId } and return { runId } (201).
export async function POST(req: Request) {
  return withAuth(req, async () => {
    let body: StartRunInput;

    try {
      body = await req.json();
    } catch {
      return error(400, "Invalid JSON body");
    }

    const parsed = startRunSchema.safeParse(body);

    if (!parsed.success) {
      return json(
        {
          detail: "Invalid run input",
          fieldErrors: z.flattenError(parsed.error).fieldErrors,
        },
        400,
      );
    }

    const run = startRun(parsed.data.jobId);

    if (!run) {
      return error(404, "Job not found");
    }

    return json({ runId: run.id }, 201);
  });
}
