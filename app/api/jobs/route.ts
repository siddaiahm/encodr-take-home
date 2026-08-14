import z from "zod";

import { CreateJobInput, createJobSchema } from "@/lib/schemas";
import { createJob, listJobs } from "@/lib/server/store";
import { error, json, withAuth } from "@/lib/server/http";

//   GET  → return the list of jobs.
//   POST → validate the body with createJobSchema; on success create a job and return it (201);
//          on validation failure return field-level errors so the client can map them to the form.
export async function GET(req: Request) {
  return withAuth(req, () => {
    return json(listJobs());
  });
}

export async function POST(req: Request) {
  return withAuth(req, async () => {
    let body: CreateJobInput;

    try {
      body = await req.json();
    } catch {
      return error(400, "Invalid JSON body");
    }

    const parsed = createJobSchema.safeParse(body);

    if (!parsed.success) {
      return json(
        {
          detail: "Invalid job input",
          fieldErrors: z.flattenError(parsed.error).fieldErrors,
        },
        400,
      );
    }

    const job = createJob(parsed.data);

    return json(job, 201);
  });
}
