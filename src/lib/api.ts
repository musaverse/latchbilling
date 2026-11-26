/** Small client for the Worker API. Every request carries the session cookie. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const SIGNED_OUT_EVENT = 'latch:signed-out';

export async function api<T = unknown>(path: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your internet connection.');
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON, e.g. an Access redirect */
  }
  if (!res.ok || data === null) {
    const message = (data as { error?: string } | null)?.error ?? 'Something went wrong. Please try again.';
    if (res.status === 401 && !path.startsWith('/api/login') && !path.startsWith('/api/setup')) {
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    }
    throw new ApiError(res.status, message);
  }
  return data as T;
}
