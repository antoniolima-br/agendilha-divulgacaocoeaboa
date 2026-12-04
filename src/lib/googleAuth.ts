const attemptKey = "coeaboa:google-attempt";
const maxAttemptAge = 15 * 60 * 1000;

export function googleReturnPath(value: string | null): string {
  return value && /^\/(?!\/)/.test(value) && !/[\\\x00-\x20\x7f]/.test(value) ? value : "/";
}

export function googleCallback() {
  return `${window.location.origin}/auth`;
}

type GoogleAttempt = { state: string; verifier: string; nonce: string; redirect: string; started: number };
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const hash = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));

export async function startGoogleAttempt(clientId: string, redirect: string) {
  const attempt: GoogleAttempt = {
    state: random(), verifier: random(), nonce: random(), redirect: googleReturnPath(redirect), started: Date.now(),
  };
  const challenge = btoa(String.fromCharCode(...await hash(attempt.verifier)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId, redirect_uri: googleCallback(), response_type: "code", scope: "openid email",
    state: attempt.state, nonce: hex(await hash(attempt.nonce)), code_challenge: challenge,
    code_challenge_method: "S256", prompt: "select_account",
  }).toString();
  sessionStorage.setItem(attemptKey, JSON.stringify(attempt));
  return url.toString();
}

export async function redirectToGoogle(clientId: string, redirect: string) {
  window.location.assign(await startGoogleAttempt(clientId, redirect));
}

export function consumeGoogleAttempt(state: string | null): GoogleAttempt | null {
  const raw = sessionStorage.getItem(attemptKey);
  if (!raw || !state) return null;
  try {
    const attempt = JSON.parse(raw) as GoogleAttempt;
    if (attempt.state !== state) return null;
    sessionStorage.removeItem(attemptKey);
    if (Date.now() - attempt.started > maxAttemptAge) return null;
    return { ...attempt, redirect: googleReturnPath(attempt.redirect) };
  } catch {
    return null;
  }
}
