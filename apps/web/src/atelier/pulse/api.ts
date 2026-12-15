import { profile } from "../profile";
import { isElectron } from "~/env";
import { ATELIER_API } from "../config";
import { readPulseResponse, type PulseResult } from "./pulse.logic";

const pulseUrl = `${ATELIER_API}/pulse`;

/** One read of the queue's status endpoint. Never throws: every failure is an unknown result. */
export async function fetchPulse(signal?: AbortSignal): Promise<PulseResult> {
  let response: Response;
  try {
    response = await fetch(pulseUrl, signal ? { signal } : undefined);
  } catch {
    return { kind: "unknown", reason: "unreachable" };
  }
  const body: unknown = await response.json().catch(() => null);
  return readPulseResponse(response.status, body);
}

/**
 * The live page's loader. The queue answers only the desktop app's origin (t3code://app), so a
 * browser tab never asks; see ../queue/liveQueue.ts.
 */
export const loadLivePulse = (signal?: AbortSignal): Promise<PulseResult> =>
  !profile.demo && isElectron
    ? fetchPulse(signal)
    : Promise.resolve({ kind: "unknown", reason: "not_desktop" });
