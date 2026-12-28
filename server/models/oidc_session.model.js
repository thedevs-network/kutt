// sign-ins through OIDC, kept only when OIDC logout features are enabled
// session_id goes into kutt's own JWT, sid and sub come from the provider's ID token
async function createOIDCSessionTable(knex) {
  const hasTable = await knex.schema.hasTable("oidc_sessions");
  if (!hasTable) {
    await knex.schema.createTable("oidc_sessions", table => {
      table.increments("id").primary();
      table
        .string("session_id")
        .unique()
        .notNullable();
      table
        .integer("user_id")
        .unsigned()
        .notNullable()
        .references("id")
        .inTable("users")
        .onDelete("CASCADE");
      table.string("sub").index();
      table.string("sid").index();
      table.text("id_token");
      table.dateTime("expires_at").notNullable();
      table.timestamps(false, true);
    });
  }
}

module.exports = {
  createOIDCSessionTable
}
