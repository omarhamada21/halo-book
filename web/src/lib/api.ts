// Every console API call acts inside one organization, chosen by the X-Org-Id header.
// The key is shared with the classic console (/index.html) so both always agree on the org.
export const ORG_STORAGE_KEY = 'halo_org_id';

export function getSelectedOrgId(): string | null {
  try {
    return localStorage.getItem(ORG_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setSelectedOrgId(id: string | null) {
  try {
    if (id) localStorage.setItem(ORG_STORAGE_KEY, id);
    else localStorage.removeItem(ORG_STORAGE_KEY);
  } catch {
    /* storage unavailable: the server falls back to the user's first org */
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type Json = Record<string, unknown>;

export async function api<T = Json>(url: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers = new Headers();
  const orgId = getSelectedOrgId();
  if (orgId) headers.set('X-Org-Id', orgId);
  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }

  let res: Response;
  try {
    res = await fetch(url, { method: options.method || 'GET', headers, body, credentials: 'same-origin' });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }

  const data = (await res.json().catch(() => ({}))) as Json;
  if (!res.ok || data.success === false) {
    const message = (data.error as string) || (data.message as string) || `Request failed (${res.status}).`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

export function studentJoinLink(joinCode: string) {
  return `${window.location.origin}/student.html?code=${encodeURIComponent(joinCode)}`;
}

// Sections not yet rebuilt in React open in the classic console, at the right tab.
export function classicConsoleUrl(mode?: string, extra?: Record<string, string>) {
  const params = new URLSearchParams();
  if (mode) params.set('mode', mode);
  for (const [k, v] of Object.entries(extra || {})) params.set(k, v);
  const qs = params.toString();
  return `/index.html${qs ? `?${qs}` : ''}`;
}
