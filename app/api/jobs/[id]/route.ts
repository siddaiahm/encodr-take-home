import { getJob } from "@/lib/server/store";
import { error, json, withAuth } from "@/lib/server/http";

// GET Job: auth-guarded — returns the job by id (404 if missing).
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  return withAuth(req, async () => {
    const { id } = await ctx.params;
    const job = getJob(id);

    if (!job) {
      return error(404, "Job not found");
    }

    return json(job);
  });
}
