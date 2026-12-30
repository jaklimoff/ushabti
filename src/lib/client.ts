"use client";

/** A stable id for this browser tab. The SSE stream skips our own echoes. */
export const CLIENT_ID =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * `keepalive` lets a request outlive the page that made it. Only the save a
 * closing tab owes asks for it; see `useSaveOnLeave`. The body must stay under
 * 64 KiB, which is the browser's rule for such a request. A value or a move
 * that still waits in the store's line goes with it too.
 */
type Options = { keepalive?: boolean; timeoutMs?: number };

/**
 * How long a request may go unanswered. A fetch has no limit of its own, and
 * while a write of the board is out every read is dropped, so one that hung
 * held the board still for good. It fails instead, like any other write.
 */
export const REQUEST_TIMEOUT_MS = 30_000;

/** A file takes longer to send and to read than a field, so an upload waits longer. */
export const UPLOAD_TIMEOUT_MS = 120_000;

async function request<T>(
  method: string,
  url: string,
  payload?: unknown,
  options?: Options,
): Promise<T> {
  const signal = AbortSignal.timeout(options?.timeoutMs ?? REQUEST_TIMEOUT_MS);
  /* A form sets no Content-Type, so the browser writes the boundary. */
  const form = payload instanceof FormData;
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: form
        ? { "x-ushabti-client": CLIENT_ID }
        : { "Content-Type": "application/json", "x-ushabti-client": CLIENT_ID },
      body: payload === undefined ? undefined : form ? payload : JSON.stringify(payload),
      cache: "no-store",
      keepalive: options?.keepalive,
      signal,
    });
  } catch (err) {
    if (signal.aborted) throw new ApiError(0, "The server did not answer in time.");
    throw err;
  }

  if (!res.ok) {
    let message = `Request failed (${res.status}).`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      /* keep the default message */
    }
    throw new ApiError(res.status, message);
  }

  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch (err) {
    if (signal.aborted) throw new ApiError(0, "The server did not answer in time.");
    throw err;
  }
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T>(url: string, payload?: unknown, options?: Options) =>
    request<T>("POST", url, payload ?? {}, options),
  put: <T>(url: string, payload?: unknown, options?: Options) =>
    request<T>("PUT", url, payload ?? {}, options),
  patch: <T>(url: string, payload?: unknown, options?: Options) =>
    request<T>("PATCH", url, payload ?? {}, options),
  del: <T>(url: string) => request<T>("DELETE", url),
  /** A multipart POST, for a file. It waits `UPLOAD_TIMEOUT_MS` unless told otherwise. */
  upload: <T>(url: string, form: FormData, timeoutMs = UPLOAD_TIMEOUT_MS) =>
    request<T>("POST", url, form, { timeoutMs }),
};
