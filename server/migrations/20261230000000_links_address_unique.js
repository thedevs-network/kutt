const env = require("../env");

const isMySQL = env.DB_CLIENT === "mysql" || env.DB_CLIENT === "mysql2";

const indexName = "links_address_domain_id_unique";
const migrationName = "20261230000000_links_address_unique.js";

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
async function up(knex) {
  const duplicates = await knex("links")
    .select("address", "domain_id")
    .count("* as count")
    .groupBy("address", "domain_id")
    .havingRaw("COUNT(*) > 1");

  // which one of the duplicate links should be kept is up to the admin,
  // so don't touch them and don't stop the server from starting either
  if (duplicates.length > 0) {
    const list = duplicates
      .slice(0, 20)
      .map(d => `  address: ${d.address}, domain_id: ${d.domain_id ?? "none"}, links: ${d.count}`);
    if (duplicates.length > list.length) {
      list.push(`  and ${duplicates.length - list.length} more`);
    }
    console.warn([
      "WARNING: Some links have the same address, so the unique index on links was not created:",
      ...list,
      "Delete or rename the duplicates, then create the index by running:",
      `  npx knex migrate:down ${migrationName}`,
      "  npm run migrate",
    ].join("\n"));
    return;
  }

  // domain_id is null for the default domain, and nulls are never equal in a unique index,
  // so 0 is used in place of null
  if (isMySQL) {
    // MariaDB can't index an expression, so a generated column is needed
    await knex.raw(`
      ALTER TABLE links
      ADD COLUMN unique_domain_id INT UNSIGNED GENERATED ALWAYS AS (COALESCE(domain_id, 0)) VIRTUAL,
      ADD UNIQUE INDEX ${indexName} (address, unique_domain_id);
    `);
    return;
  }

  await knex.raw(`
    CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON links (address, COALESCE(domain_id, 0));
  `);
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
async function down(knex) {
  if (isMySQL) {
    // the column doesn't exist if the index was skipped because of duplicates
    const hasColumn = await knex.schema.hasColumn("links", "unique_domain_id");
    if (hasColumn) {
      await knex.raw(`ALTER TABLE links DROP INDEX ${indexName}, DROP COLUMN unique_domain_id;`);
    }
    return;
  }

  await knex.raw(`DROP INDEX IF EXISTS ${indexName};`);
};

module.exports = {
  up,
  down,
}
