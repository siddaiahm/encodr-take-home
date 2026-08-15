"use client";

import { useEffect, useRef, useState } from "react";
import { fetchEventSource } from "@microsoft/fetch-event-source";

import { getAccessToken } from "@/lib/client/token-store";
import { isTerminalStage, type RunEvent, type Stage } from "@/lib/types";

export interface RunStreamState {
  stage: Stage | null;
  progressPct: number;
  log: string[];
  error: string | null;
  connected: boolean;
  done: boolean;
}

const initialState: RunStreamState = {
  stage: null,
  progressPct: 0,
  log: [],
  error: null,
  connected: false,
  done: false,
};

function appendLog(log: string[], message: string): string[] {
  return [...log, message].slice(-100);
}

function parseRunEvent(data: string): RunEvent | null {
  try {
    const parsed = JSON.parse(data) as unknown;

    if (!parsed || typeof parsed !== "object") {
      return null;
    }

    const event = parsed as Partial<RunEvent>;

    if (
      typeof event.stage !== "string" ||
      typeof event.progressPct !== "number" ||
      typeof event.message !== "string"
    ) {
      return null;
    }

    return {
      stage: event.stage as Stage,
      progressPct: event.progressPct,
      message: event.message,
      error: typeof event.error === "string" ? event.error : undefined,
    };
  } catch {
    return null;
  }
}

export function useRunStream(
  runId: string | null,
  onTerminal?: () => void,
): RunStreamState {
  const [state, setState] = useState<RunStreamState>(initialState);
  const onTerminalRef = useRef(onTerminal);

  useEffect(() => {
    onTerminalRef.current = onTerminal;
  }, [onTerminal]);

  useEffect(() => {
    if (!runId) {
      setState(initialState);
      return;
    }

    const accessToken = getAccessToken();

    if (!accessToken) {
      setState({
        ...initialState,
        error: "Missing access token",
        done: true,
      });
      return;
    }

    const controller = new AbortController();

    let active = true;
    let terminalNotified = false;

    setState({
      ...initialState,
      connected: true,
    });

    void fetchEventSource(`/api/runs/${runId}/events`, {
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${accessToken}`,
      },
      openWhenHidden: true,
      onmessage(message) {
        if (!active) {
          return;
        }

        const event = parseRunEvent(message.data);

        if (!event) {
          setState((current) => ({
            ...current,
            log: appendLog(current.log, "Received malformed progress event"),
          }));
          return;
        }

        const terminal = isTerminalStage(event.stage);

        setState((current) => ({
          stage: event.stage,
          progressPct: event.progressPct,
          log: appendLog(current.log, event.message),
          error: event.error ?? null,
          connected: !terminal,
          done: terminal,
        }));

        if (terminal && !terminalNotified) {
          terminalNotified = true;
          onTerminalRef.current?.();
        }
      },
      onclose() {
        if (!active) return;

        setState((current) => ({
          ...current,
          connected: false,
        }));
      },
      onerror(error) {
        if (!active || controller.signal.aborted) return;
        setState((current) => ({
          ...current,
          connected: false,
          error:
            error instanceof Error ? error.message : "Progress stream failed",
        }));
        throw error;
      },
    }).catch((error: unknown) => {
      if (!active || controller.signal.aborted) return;

      setState((current) => ({
        ...current,
        connected: false,
        error:
          error instanceof Error ? error.message : "Progress stream failed",
      }));
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [runId]);

  return state;
}
