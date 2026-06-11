// Admin-side API calls (#85). Distinct from the read-only `api.js`
// because these use the *user's* OIDC access token (Keycloak-issued,
// forwarded by the SPA → nginx /tyr/* proxy → titan-tyr) rather than
// mimiron's container-baked read-only token from config.json.
//
// nginx forwards the Authorization header verbatim, so from tyr's
// perspective the admin request arrives with the human's JWT and
// audit attributes to the human directly (per tyr#118 design comment).
//
// Module is intentionally separated from api.js to keep the read-only
// stance of the catalog browsing surface visible and to avoid a
// circular import between api.js and auth/oidc.js.

import { getConfig, ApiError } from './api.js';
import { getAccessToken } from './auth/oidc.js';

async function adminRequest(path, { method = 'GET', body = null } = {}) {
  const token = getAccessToken();
  if (!token) throw new ApiError(401, 'no admin session — log in first');
  const cfg = getConfig();
  const url = `${cfg.tyrBaseUrl}${path}`;
  const headers = {
    'Accept': 'application/json',
    'Authorization': `Bearer ${token}`,
  };
  const init = { method, headers };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw new ApiError(0, `network error: ${e.message}`);
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      if (j.detail) detail = j.detail;
    } catch { /* not JSON */ }
    throw new ApiError(res.status, detail);
  }
  // 204 No Content path — return null, don't try to parse
  if (res.status === 204) return null;
  return res.json();
}

// Mint a per-caller auth token for a specific agent (#81 / #82 / #84
// territory, wrapped behind the human-admin OIDC). The plaintext token
// is returned in the response once and never recoverable; the caller
// is responsible for surfacing it to the human immediately and clearing
// it from the DOM on navigation away.
export const mintAuthToken = ({ actor, scopes, description }) =>
  adminRequest('/auth-tokens', {
    method: 'POST',
    body: { actor, scopes, description },
  });

// Create a new project tag (#44). Slugged name + optional description;
// returns the persisted row.
export const createProject = ({ name, description }) =>
  adminRequest('/projects', {
    method: 'POST',
    body: { name, description: description || null },
  });
