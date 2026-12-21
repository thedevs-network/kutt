const domain = require("./domain.queries");
const visit = require("./visit.queries");
const link = require("./link.queries");
const user = require("./user.queries");
const host = require("./host.queries");
const oidcSession = require("./oidc_session.queries");

module.exports = {
  domain,
  host,
  link,
  oidcSession,
  user,
  visit
};
