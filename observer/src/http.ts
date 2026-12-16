/** fetch з таймаутом і кількома повторами для тимчасових збоїв (мережа, 429, 5xx). */
export async function getJson<T = unknown>(
  url: string,
  headers: Record<string, string> = {},
  { retries = 3, timeoutMs = 10_000 } = {},
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return (await res.json()) as T;
      const body = await res.text().catch(() => "");
      const err = new HttpError(res.status, `${res.status} ${url}: ${body.slice(0, 200)}`);
      if (res.status !== 429 && res.status < 500) throw err; // 4xx не повторюємо
      lastErr = err;
    } catch (e) {
      if (e instanceof HttpError && e.status !== 429 && e.status < 500) throw e;
      lastErr = e;
    }
    await sleep(500 * 2 ** attempt);
  }
  throw lastErr;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
