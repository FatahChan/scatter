export interface Creds {
  code: string;
  playerId: string;
  token: string;
}

const key = (code: string) => `scatter:creds:${code}`;

/** Prefer this tab's identity (lets you test with several tabs), fall back to the device's. */
export function loadCreds(code: string): Creds | null {
  for (const store of [sessionStorage, localStorage]) {
    try {
      const raw = store.getItem(key(code));
      if (raw) return JSON.parse(raw);
    } catch {
      /* storage blocked */
    }
  }
  return null;
}

function saveCreds(c: Creds) {
  for (const store of [sessionStorage, localStorage]) {
    try {
      store.setItem(key(c.code), JSON.stringify(c));
    } catch {
      /* ignore */
    }
  }
}

export function forgetCreds(code: string) {
  for (const store of [sessionStorage, localStorage]) {
    try {
      store.removeItem(key(code));
    } catch {
      /* ignore */
    }
  }
}

export function lastName(): string {
  try {
    return localStorage.getItem("scatter:name") ?? "";
  } catch {
    return "";
  }
}

function rememberName(name: string) {
  try {
    localStorage.setItem("scatter:name", name);
  } catch {
    /* ignore */
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: "Server error." }));
  if (!res.ok || data.error) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export async function createGame(name: string): Promise<Creds> {
  rememberName(name);
  const res = await post<Creds>("/api/games", { name });
  saveCreds(res);
  return res;
}

export async function joinGame(code: string, name: string): Promise<Creds> {
  rememberName(name);
  const existing = loadCreds(code);
  const res = await post<{ playerId: string; token: string }>(`/api/games/${code}/join`, {
    name,
    playerId: existing?.playerId,
    token: existing?.token,
  });
  const creds = { code, ...res };
  saveCreds(creds);
  return creds;
}

export async function vapidKey(): Promise<string> {
  const res = await fetch("/api/vapid");
  const data = await res.json();
  return data.publicKey;
}
