// OIDC logout support:
// - RP-Initiated Logout 1.0: logging out of kutt also ends the session at the provider
// - Back-Channel Logout 1.0: the provider tells kutt when a session ended there
// https://openid.net/specs/openid-connect-rpinitiated-1_0.html
// https://openid.net/specs/openid-connect-backchannel-1_0.html

const { createRemoteJWKSet, jwtVerify } = require("jose");
const { addDays } = require("date-fns");
const { randomUUID } = require("node:crypto");
const JWT = require("jsonwebtoken");

const query = require("./queries");
const env = require("./env");

const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";

// sign-ins are only tracked when one of the logout features is enabled,
// otherwise kutt behaves exactly as before
const sessionsEnabled = env.OIDC_ENABLED && (env.OIDC_LOGOUT_FROM_PROVIDER || env.OIDC_BACKCHANNEL_LOGOUT);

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
    console.warn("OIDC: the provider does not announce backchannel_logout_supported, back-channel logout may not work.");
  }
  if (env.OIDC_LOGOUT_FROM_PROVIDER && !issuer.metadata.end_session_endpoint) {
    console.warn("OIDC: the provider has no end_session_endpoint, users are only logged out of kutt.");
  }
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

// a JWT that belongs to an OIDC sign-in is only valid while that session exists
async function isSessionActive(session_id) {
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

  return state.client.endSessionUrl({
    id_token_hint: session.id_token || undefined,
    post_logout_redirect_uri: env.OIDC_POST_LOGOUT_REDIRECT_URI || undefined
  });
}

async function verifyLogoutToken(token) {
  if (!state.client) {
    throw new Error("OIDC client is not ready.");
  }
  if (!state.jwks) {
    state.jwks = createRemoteJWKSet(new URL(state.issuer.metadata.jwks_uri));
  }

  const { payload } = await jwtVerify(token, state.jwks, {
    issuer: state.issuer.metadata.issuer,
    audience: env.OIDC_CLIENT_ID,
    algorithms: [state.client.id_token_signed_response_alg || "RS256"],
    requiredClaims: ["iat", "jti"],
    clockTolerance: 60
  });

  const events = payload.events;
  if (!events || typeof events !== "object" || typeof events[BACKCHANNEL_LOGOUT_EVENT] !== "object") {
    throw new Error("logout_token has no back-channel logout event.");
  }
  if ("nonce" in payload) {
    throw new Error("logout_token must not contain a nonce.");
  }
  if (!payload.sid && !payload.sub) {
    throw new Error("logout_token has neither sid nor sub.");
  }

  return payload;
}

// POST /login/oidc/backchannel-logout, called by the provider
async function backchannelLogout(req, res) {
  res.set("Cache-Control", "no-store");

  const token = req.body?.logout_token;
  if (typeof token !== "string" || !token) {
    return res.status(400).json({ error: "invalid_request", error_description: "Missing logout_token." });
  }

  let claims;
  try {
    claims = await verifyLogoutToken(token);
  } catch (error) {
    console.warn("OIDC: rejected back-channel logout: " + error.message);
    return res.status(400).json({ error: "invalid_request", error_description: "Invalid logout_token." });
  }

  // with a sid only that session ends, with only a sub all sessions of that user end
  const match = {};
  if (claims.sid) match.sid = claims.sid;
  if (claims.sub) match.sub = claims.sub;
  await query.oidcSession.remove(match);

  return res.status(200).end();
}

module.exports = {
  backchannelLogout,
  createSession,
  endSession,
  isSessionActive,
  sessionsEnabled,
  setClient
};
