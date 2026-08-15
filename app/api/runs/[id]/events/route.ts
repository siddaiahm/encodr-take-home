import { error, withAuth } from "@/lib/server/http";
import { getRun } from "@/lib/server/store";
import { type EncodeRun, isTerminalStage, type RunEvent } from "@/lib/types";

export const dynamic = "force-dynamic";

const STREAM_INTERVAL_MS = 1_000;

function messageForRun(run: EncodeRun): string {
  switch (run.stage) {
    case "QUEUED":
      return "Run queued";
    case "DOWNLOADING":
      return "Downloading source media";
    case "PROBING":
      return "Inspecting media streams";
    case "TRANSCODING":
      return "Transcoding renditions";
    case "PACKAGING":
      return "Packaging outputs";
    case "COMPLETED":
      return "Encode completed";
    case "FAILED":
      return run.error ?? "Encode failed";
  }
}

function toRunEvent(run: EncodeRun): RunEvent {
  return {
    stage: run.stage,
    progressPct: run.progressPct,
    message: messageForRun(run),
    error: run.error,
  };
}

function encodeSseEvent(event: RunEvent): string {
  return `event: progress\ndata: ${JSON.stringify(event)}\n\n`;
}

// Streams live progress for a run until it reaches COMPLETED or FAILED.
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  return withAuth(req, async () => {
    const { id } = await ctx.params;

    if (!getRun(id)) {
      return error(404, "Run not found");
    }

    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let interval: ReturnType<typeof setInterval> | null = null;
        let closed = false;

        function close() {
          if (closed) return;
          closed = true;

          if (interval) {
            clearInterval(interval);
            interval = null;
          }

          req.signal.removeEventListener("abort", close);

          try {
            controller.close();
          } catch {
            // The stream may already be closed if the client disconnected.
          }
        }

        function sendUpdate() {
          if (closed) return;
          const run = getRun(id);

          if (!run) {
            controller.enqueue(
              encoder.encode(
                encodeSseEvent({
                  stage: "FAILED",
                  progressPct: 0,
                  message: "Run not found",
                  error: "Run not found",
                }),
              ),
            );
            close();
            return;
          }

          controller.enqueue(encoder.encode(encodeSseEvent(toRunEvent(run))));

          if (isTerminalStage(run.stage)) {
            close();
          }
        }

        req.signal.addEventListener("abort", close);

        sendUpdate();
        if (!closed) {
          interval = setInterval(sendUpdate, STREAM_INTERVAL_MS);
        }
      },

      cancel() {
        // The abort listener handles cleanup for normal client disconnects.
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      },
    });
  });
}
