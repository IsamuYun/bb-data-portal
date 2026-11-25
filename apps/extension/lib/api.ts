import type { HeartbeatResponse, JobResultRequest, JobResultResponse, MediaUploadResponse, NextJobResponse, RegisterRequest, RegisterResponse } from "@bb/shared";
import type { Conn } from "./storage";

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Every call names its server: a job's result must go back to the server that leased it, whatever is active now. */
async function call<T>(conn: Conn, path: string, init: RequestInit & { auth?: boolean } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.auth !== false) {
    if (!conn.token) throw new ApiError("未配对", 401);
    headers.set("authorization", `Bearer ${conn.token}`);
  }
  if (init.body && typeof init.body === "string") headers.set("content-type", "application/json");
  const res = await fetch(conn.serverUrl.replace(/\/$/, "") + path, { ...init, headers });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error ?? `${res.status} ${res.statusText}`;
    throw new ApiError(msg, res.status);
  }
  return body as T;
}

export const api = {
  register: (serverUrl: string, body: RegisterRequest) =>
    call<RegisterResponse>({ serverUrl, token: null }, "/api/ext/devices/register", { method: "POST", body: JSON.stringify(body), auth: false }),
  heartbeat: (conn: Conn, body: { chromeVersion?: string; extVersion?: string; currentJobId?: string | null }) =>
    call<HeartbeatResponse>(conn, "/api/ext/devices/heartbeat", { method: "POST", body: JSON.stringify(body) }),
  nextJob: (conn: Conn) => call<NextJobResponse>(conn, "/api/ext/jobs/next"),
  result: (conn: Conn, jobId: string, body: JobResultRequest) =>
    call<JobResultResponse>(conn, `/api/ext/jobs/${jobId}/result`, { method: "POST", body: JSON.stringify(body) }),
  log: (conn: Conn, jobId: string, runId: string, logs: { t: number; level: "info" | "warn" | "error"; msg: string }[]) =>
    call<{ ok: true }>(conn, `/api/ext/jobs/${jobId}/log`, { method: "POST", body: JSON.stringify({ runId, logs }) }),
  media: (conn: Conn, jobId: string, form: FormData) => call<MediaUploadResponse>(conn, `/api/ext/jobs/${jobId}/media`, { method: "POST", body: form }),
};
