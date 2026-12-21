const utils = require("../utils");
const knex = require("../knex");

async function add(params) {
  await knex("oidc_sessions").insert({
    session_id: params.session_id,
    user_id: params.user_id,
    sub: params.sub || null,
    sid: params.sid || null,
    id_token: params.id_token || null,
    expires_at: utils.dateToUTC(params.expires_at)
  });
}

async function find(session_id) {
  return knex("oidc_sessions")
    .where("session_id", session_id)
    .andWhere("expires_at", ">", utils.dateToUTC(new Date()))
    .first();
}

async function extend(session_id, expires_at) {
  return knex("oidc_sessions")
    .where("session_id", session_id)
    .update({
      expires_at: utils.dateToUTC(expires_at),
      updated_at: utils.dateToUTC(new Date())
    });
}

// match is { session_id }, { sid } or { sub }
async function remove(match) {
  return knex("oidc_sessions").where(match).delete();
}

// the session with this sid, and sign-ins of the same sub whose ID token had no sid
async function removeBySid(sid, sub) {
  return knex("oidc_sessions")
    .where("sid", sid)
    .modify(builder => {
      if (sub) {
        builder.orWhere(sessions => sessions.where("sub", sub).whereNull("sid"));
      }
    })
    .delete();
}

async function removeExpired() {
  return knex("oidc_sessions")
    .where("expires_at", "<", utils.dateToUTC(new Date()))
    .delete();
}

module.exports = {
  add,
  extend,
  find,
  remove,
  removeBySid,
  removeExpired
};
