export function sessionFetch(url: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set("X-Sekanae-Client", "storefront");
  return fetch(url, { ...options, headers, credentials: "include", cache: "no-store", signal: options.signal ?? AbortSignal.timeout(30000) });
}

// Signal other tabs without broadcasting credentials or profile data.
type SessionRole = "admin" | "customer";
export function notifySignOut(role: SessionRole) {
  try { localStorage.setItem(`sekanae_sign_out_${role}`, String(Date.now())); } catch { /* Storage is optional. */ }
}

export function listenForSignOut(role: SessionRole, clear: () => void) {
  const receive = (event: StorageEvent) => {
    if (event.key === `sekanae_sign_out_${role}`) clear();
  };
  window.addEventListener("storage", receive);
  return () => window.removeEventListener("storage", receive);
}
