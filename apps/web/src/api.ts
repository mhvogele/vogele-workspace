/**
 * HTTP-Client der Oberfläche. Jede schreibende Anfrage trägt den Kopf `x-vw: 1`
 * (Schutz gegen Cross-Site-Anfragen, der Server lehnt sonst ab).
 */
import type { ApiClient } from '@vw/sdk/web';

/** Fehler aus einer API-Antwort mit Status, Code und deutscher Meldung. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: { 'x-vw': '1', ...(body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body)
  });
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const msg = typeof data === 'object' && data?.error ? data.error : `Fehler ${res.status}`;
    throw new ApiError(res.status, msg, typeof data === 'object' ? data?.code : undefined);
  }
  return data as T;
}

/** API-Client für die Oberfläche (JSON, Uploads, CSRF-Kopfzeile) unter `base`. */
export function client(base = ''): ApiClient {
  const u = (p: string) => base + p;
  return {
    get: (p) => request('GET', u(p)),
    post: (p, b) => request('POST', u(p), b ?? {}),
    put: (p, b) => request('PUT', u(p), b ?? {}),
    patch: (p, b) => request('PATCH', u(p), b ?? {}),
    del: (p) => request('DELETE', u(p)),
    upload: (p, files, fields = {}) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(fields)) fd.append(k, v);
      for (const f of files) fd.append('file', f, f.name);
      return request('POST', u(p), fd);
    },
    url: u
  };
}

/** Kern-API (ohne Basis) */
export const api = client('');
