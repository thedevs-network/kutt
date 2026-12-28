// OIDC logout support, see "OIDC logout" in the README:
// - RP-Initiated Logout 1.0: logging out of kutt also ends the session at the provider
// - Back-Channel Logout 1.0: the provider tells kutt when a session ended there

const { createRemoteJWKSet, jwtVerify } = require("jose");
const { randomUUID } = require("node:crypto");
const { addDays } = require("date-fns");
const JWT = require("jsonwebtoken");

const query = require("../queries");
const env = require("../env");

const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";

// sign-ins are only tracked when one of the logout features is enabled
const sessionsEnabled =
  env.OIDC_ENABLED && (env.OIDC_LOGOUT_FROM_PROVIDER || env.OIDC_BACKCHANNEL_LOGOUT);

const state = {
  issuer: null,
  client: null,
  jwks: null
};

// called by passport.js after the provider was discovered
function setClient(issuer, client) {
  state.issuer = issuer;
  state.client = client;

  if (env.OIDC_BACKCHANNEL_LOGOUT && issuer.metadata.backchannel_logout_supported !== true) {
    console.warn("OIDC: the provider doesn't announce back-channel logout support.");
  }
  if (env.OIDC_LOGOUT_FROM_PROVIDER && !issuer.metadata.end_session_endpoint) {
    console.warn("OIDC: the provider has no end_session_endpoint, logout only applies to kutt.");
  }
}

function isReady() {
  return !!state.client;
}

// called after a successful OIDC sign-in, returns the id that goes into kutt's JWT
async function createSession(user, tokenset) {
  if (!sessionsEnabled) return null;

  const claims = tokenset.claims();
  const session_id = randomUUID();
  await query.oidcSession.add({
    session_id,
    user_id: user.id,
    sub: claims.sub,
    sid: claims.sid,
    id_token: env.OIDC_LOGOUT_FROM_PROVIDER ? tokenset.id_token : null,
    // same lifetime as kutt's JWT, extended when the JWT is renewed
    expires_at: addDays(new Date(), 7)
  });
  return session_id;
}

// the OIDC session of the request's current token, if it belongs to this user
// used to keep the session when a new token is signed for the same user
function currentSession(req, user) {
  try {
    const payload = JWT.verify(req.cookies?.token, env.JWT_SECRET);
    return payload.sub === user.id ? payload.oidc_session : undefined;
  } catch {
    return undefined;
  }
}

// a JWT that belongs to an OIDC sign-in is only valid while that session exists
async function isSessionActive(session_id) {
  if (!sessionsEnabled) return true;
  const session = await query.oidcSession.find(session_id);
  return !!session;
}

// removes the session of the current token,
// returns the provider's logout URL if the user should be logged out there too
async function endSession(token) {
  if (!sessionsEnabled || !token) return null;

  let payload;
  try {
    payload = JWT.verify(token, env.JWT_SECRET);
  } catch {
    return null;
  }
  if (!payload?.oidc_session) return null;

  const session = await query.oidcSession.find(payload.oidc_session);
  await query.oidcSession.remove({ session_id: payload.oidc_session });

  if (
    !session ||
    !env.OIDC_LOGOUT_FROM_PROVIDER ||
    !state.client ||
    !state.issuer.metadata.end_session_endpoint
  ) {
    return null;
  }

  // banned or unverified users are sent to /logout too, only end kutt's session for them
  const user = await query.user.find({ id: session.user_id });
  if (!user || user.banned || !user.verified) return null;

  return state.client.endSessionUrl({
    id_token_hint: session.id_token || undefined,
    post_logout_redirect_uri: env.OIDC_POST_LOGOUT_REDIRECT_URI || undefined
  });
}

async function verifyLogoutToken(token) {
  if (!state.jwks) {
    state.jwks = createRemoteJWKSet(new URL(state.issuer.metadata.jwks_uri));
  }

  const { payload } = await jwtVerify(token, state.jwks, {
    issuer: state.issuer.metadata.issuer,
    audience: env.OIDC_CLIENT_ID,
    algorithms: [state.client.id_token_signed_response_alg || "RS256"],
    requiredClaims: ["iat", "exp", "jti"],
    clockTolerance: 60
  });

  const event = payload.events?.[BACKCHANNEL_LOGOUT_EVENT];
  if (!event || typeof event !== "object") {
    throw new Error("logout_token has no back-channel logout event.");
  }
  if ("nonce" in payload) {
    throw new Error("logout_token must not contain a nonce.");
  }
  if (payload.sid !== undefined && typeof payload.sid !== "string") {
    throw new Error("logout_token has an invalid sid.");
  }
  if (payload.sub !== undefined && typeof payload.sub !== "string") {
    throw new Error("logout_token has an invalid sub.");
  }
  if (!payload.sid && !payload.sub) {
    throw new Error("logout_token has neither sid nor sub.");
  }

  return payload;
}

// ends the kutt sessions of a verified logout token:
// with a sid that session (and sign-ins of the same sub whose ID token had no sid),
// with only a sub all sessions of that user
async function endSessionsOf(claims) {
  if (claims.sid) {
    return query.oidcSession.removeBySid(claims.sid, claims.sub);
  }
  return query.oidcSession.remove({ sub: claims.sub });
}

module.exports = {
  createSession,
  currentSession,
  endSession,
  endSessionsOf,
  isReady,
  isSessionActive,
  sessionsEnabled,
  setClient,
  verifyLogoutToken
};
