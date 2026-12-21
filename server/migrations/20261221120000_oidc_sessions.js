const models = require("../models");

async function up(knex) {
  await models.createOIDCSessionTable(knex);
}

async function down(knex) {
  await knex.schema.dropTableIfExists("oidc_sessions");
}

module.exports = {
  up,
  down
};
