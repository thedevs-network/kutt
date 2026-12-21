const query = require("./queries");
const utils = require("./utils");
const oidc = require("./oidc");

// check and delete links 30 secoonds
setInterval(function () {
  query.link.batchRemove({ expire_in: ["<", utils.dateToUTC(new Date())] }).catch();
}, 30_000);

// delete expired OIDC sessions every hour
if (oidc.sessionsEnabled) {
  setInterval(function () {
    query.oidcSession.removeExpired().catch(() => {});
  }, 60 * 60_000);
}
