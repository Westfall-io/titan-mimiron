import { ref, computed } from 'vue';
import { getConfig } from '../api.js';

// Browser-side OIDC client using Authorization Code + PKCE (#85, Keycloak
// integration). The browser IS the OIDC client; mimiron has no server-side
// runtime for code-for-token exchange because the SPA + PKCE flow is
// designed exactly for browser-based public clients (RFC 6749 Browser-Based
// Apps BCP). Tyr validates the JWT directly via #124 — mimiron forwards
// the access token verbatim on admin POSTs through the existing /tyr/*
// nginx proxy (which already passes Authorization headers untouched).
//
// Storage shape:
//   - In-memory (Vue refs): access_token, decoded id_token claims.
//     Lost on tab close / hard refresh — admin re-logs in. Acceptable for
//     low-frequency admin use; no refresh-token persistence by design.
//   - sessionStorage (key prefix `mimiron.oidc.`): PKCE verifier + CSRF
//     state during the redirect dance only; cleared immediately after
//     the token exchange completes.
//
// No client secret — public client + PKCE. No HttpOnly cookies — token
// in JS memory is safer against CSRF (browsers can't set Authorization
// headers cross-origin) and bounded against XSS because admin pages
// render only opaque form values (no user-controlled HTML).

const STORAGE_PREFIX = 'mimiron.oidc.';

// Reactive token state. Components import these to drive UI gating.
const accessToken = ref(null);
const idTokenClaims = ref(null);

// Cached discovery doc — fetched once per session from
// `${issuer}/.well-known/openid-configuration`. Keycloak's discovery
// endpoint is stable enough that we don't refetch within a session.
let discoveryPromise = null;

export const isConfigured = computed(() => {
  try {
    const c = getConfig();
    return Boolean(c.keycloakIssuer && c.keycloakClientId);
  } catch {
    return false;
  }
});

async function fetchDiscovery() {
  if (discoveryPromise) return discoveryPromise;
  const c = getConfig();
  const url = `${c.keycloakIssuer.replace(/\/+$/, '')}/.well-known/openid-configuration`;
  discoveryPromise = fetch(url).then(async (res) => {
    if (!res.ok) {
      discoveryPromise = null;
      throw new Error(`OIDC discovery failed at ${url}: HTTP ${res.status}`);
    }
    return res.json();
  });
  return discoveryPromise;
}

// Crypto helpers. crypto.subtle is widely available; crypto.getRandomValues
// is in every browser back to IE 11. Generating PKCE pair takes one tick.
function randomBytes(n) {
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  return buf;
}

function base64url(input) {
  // Accept Uint8Array or string. Browsers don't have a built-in base64url;
  // do the standard substitution after btoa.
  let str;
  if (typeof input === 'string') {
    str = input;
  } else {
    str = '';
    for (const b of input) str += String.fromCharCode(b);
  }
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(hashBuf);
}

async function generatePkcePair() {
  // 32 random bytes → 43 chars after base64url, well above the RFC 7636
  // minimum (43) and under the max (128). Verifier is a string (not raw
  // bytes) per spec — base64url-encoded random bytes is the canonical form.
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(await sha256(verifier));
  return { verifier, challenge };
}

// Decode a JWT's payload segment WITHOUT verifying the signature. We never
// trust the contents for authorization decisions — tyr re-verifies on
// every admin request. We only use the decoded claims for UI gating
// (role chips, "logged in as X"). The signature check that prevents
// tampering happens at tyr, not here.
function decodeJwtPayload(jwt) {
  const parts = jwt.split('.');
  if (parts.length !== 3) throw new Error('malformed JWT');
  let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  return JSON.parse(atob(b64));
}

function redirectUri() {
  // Same-origin SPA callback. Vue Router serves /admin/callback via the
  // existing hash routing; nginx still serves index.html for the path,
  // Vue catches the hash, OIDC code lives in the query.
  return window.location.origin + '/admin/callback';
}

// Phase 1 — start the redirect dance. Caller is typically a navigation
// guard that fires when an unauthenticated user hits /admin/*.
export async function initiateLogin(returnTo) {
  if (!isConfigured.value) {
    throw new Error('Keycloak not configured — set keycloakIssuer + keycloakClientId in config.json');
  }
  const disc = await fetchDiscovery();
  const c = getConfig();
  const { verifier, challenge } = await generatePkcePair();
  const stateNonce = base64url(randomBytes(16));

  sessionStorage.setItem(STORAGE_PREFIX + 'pkce_verifier', verifier);
  sessionStorage.setItem(STORAGE_PREFIX + 'state', stateNonce);
  sessionStorage.setItem(STORAGE_PREFIX + 'return_to', returnTo || '/admin');

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: c.keycloakClientId,
    redirect_uri: redirectUri(),
    scope: 'openid profile',
    state: stateNonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  window.location.href = `${disc.authorization_endpoint}?${params}`;
}

// Phase 2 — back from Keycloak with ?code=…&state=…. Caller is the
// /admin/callback route handler.
export async function handleCallback({ code, state }) {
  const expectedState = sessionStorage.getItem(STORAGE_PREFIX + 'state');
  if (!expectedState || expectedState !== state) {
    throw new Error('OIDC state mismatch — possible CSRF or stale session');
  }
  const verifier = sessionStorage.getItem(STORAGE_PREFIX + 'pkce_verifier');
  if (!verifier) throw new Error('OIDC verifier missing — sessionStorage may have been cleared');

  const disc = await fetchDiscovery();
  const c = getConfig();
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: c.keycloakClientId,
    redirect_uri: redirectUri(),
    code_verifier: verifier,
  });
  const res = await fetch(disc.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`OIDC token exchange failed: HTTP ${res.status} — ${detail || res.statusText}`);
  }
  const tokens = await res.json();

  accessToken.value = tokens.access_token;
  idTokenClaims.value = decodeJwtPayload(tokens.id_token);

  // Clean up the transient redirect state — the verifier is sensitive
  // and serves no purpose after the token has been issued.
  sessionStorage.removeItem(STORAGE_PREFIX + 'pkce_verifier');
  sessionStorage.removeItem(STORAGE_PREFIX + 'state');
  const returnTo = sessionStorage.getItem(STORAGE_PREFIX + 'return_to') || '/admin';
  sessionStorage.removeItem(STORAGE_PREFIX + 'return_to');
  return returnTo;
}

// Phase 3 — sign out. Redirects to Keycloak's end-session endpoint with
// post_logout_redirect_uri back to the SPA root. Clears in-memory tokens
// first so a back-button after the redirect doesn't expose them.
export async function logout() {
  accessToken.value = null;
  idTokenClaims.value = null;
  if (!isConfigured.value) return;
  try {
    const disc = await fetchDiscovery();
    const c = getConfig();
    const params = new URLSearchParams({
      client_id: c.keycloakClientId,
      post_logout_redirect_uri: window.location.origin + '/',
    });
    window.location.href = `${disc.end_session_endpoint}?${params}`;
  } catch {
    // Discovery failed (Keycloak unreachable); just clear local state
    // and return to home. The cluster auth dependency is acceptable
    // per tyr#118's design comment — admin ops break if Keycloak is
    // down, but local logout still works.
    window.location.href = '/';
  }
}

// Public accessors for components.
export function getAccessToken() {
  return accessToken.value;
}

// Reactive — components reading these as v-if / v-show update on auth state.
export const isAuthed = computed(() => {
  if (!accessToken.value) return false;
  // Decode access_token's exp claim if present. Keycloak access tokens
  // are JWTs; the exp claim is in seconds. Re-decoding on every read is
  // cheap and lets us avoid storing exp separately.
  try {
    const claims = decodeJwtPayload(accessToken.value);
    if (claims.exp && claims.exp * 1000 < Date.now()) return false;
  } catch {
    // If the access token isn't a JWT (some IdPs use opaque tokens),
    // treat presence as authed. Keycloak ships JWTs by default so this
    // branch is defensive.
  }
  return true;
});

export const isAdmin = computed(() =>
  Boolean(idTokenClaims.value?.realm_access?.roles?.includes('admin'))
);

export const preferredUsername = computed(() =>
  idTokenClaims.value?.preferred_username || null
);
