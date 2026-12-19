import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const MIGRATIONS_DIR = path.resolve("supabase/migrations");
const CATALOG_PATH = path.resolve("server/catalogData.json");

const EXPECTED_TABLES = [
  "divisions",
  "products",
  "product_images",
  "product_videos",
  "customers",
  "orders",
  "order_items",
  "enquiries",
  "roles_permissions",
  "administrators",
  "website_content",
  "activity_logs",
  "sheets_sync_outbox",
  "notification_logs",
];

function stripSqlComments(sql) {
  return sql
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

function checkBalancedParensAndQuotes(sql, label) {
  let depth = 0;
  let inSingle = false;
  let inDollar = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (!inSingle && ch === "$" && next === "$") {
      inDollar = !inDollar;
      i++;
      continue;
    }
    if (inDollar) continue;

    if (ch === "'") {
      if (inSingle && next === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (inSingle) continue;

    if (ch === "(") depth++;
    if (ch === ")") {
      depth--;
      assert.ok(depth >= 0, `${label}: unmatched ')' at offset ${i}`);
    }
  }
  assert.equal(inSingle, false, `${label}: unclosed single-quoted string`);
  assert.equal(inDollar, false, `${label}: unclosed $$ block`);
  assert.equal(depth, 0, `${label}: unbalanced parentheses (delta=${depth})`);
}

function readMigration(name) {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, name), "utf8");
}

test("all Phase 2B migration SQL files are syntactically balanced and wrapped in transactions", () => {
  const files = [
    "001_schema.sql",
    "002_indexes_and_views.sql",
    "003_rls_security.sql",
    "004_seed_catalog.sql",
  ];
  for (const file of files) {
    const raw = readMigration(file);
    const clean = stripSqlComments(raw);
    checkBalancedParensAndQuotes(clean, file);
    assert.match(clean, /\bBEGIN\s*;/i, `${file} must start with BEGIN;`);
    assert.match(clean, /\bCOMMIT\s*;/i, `${file} must end with COMMIT;`);
    assert.doesNotMatch(clean, /,\s*\)/, `${file} contains trailing comma before ')'`);
    assert.doesNotMatch(clean, /eyJ[A-Za-z0-9_-]{20,}/, `${file} must not contain hardcoded JWTs`);
  }
});

test("001_schema.sql defines all 14 required tables with valid foreign key targets", () => {
  const clean = stripSqlComments(readMigration("001_schema.sql"));
  const definedTables = [...clean.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z_]+)/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(
    [...definedTables].sort(),
    [...EXPECTED_TABLES].sort(),
    "Defined tables must exactly match the 14 planned tables",
  );

  const fkTargets = [...clean.matchAll(/REFERENCES public\.([a-z_]+)\s*\(/g)].map((m) => m[1]);
  for (const target of fkTargets) {
    assert.ok(definedTables.includes(target), `Foreign key references unknown table public.${target}`);
  }
  assert.match(clean, /create_order_request/, "Atomic create_order_request RPC must exist");
  assert.match(clean, /uq_outbox_create_once/, "Outbox partial unique index must exist");
  assert.match(
    clean,
    /ON CONFLICT\s*\(\s*entity_type\s*,\s*reference_id\s*\)\s*WHERE\s+entity_type\s+IN/i,
    "create_order_request ON CONFLICT must match partial unique index",
  );
});

test("003_rls_security.sql enables RLS on all 14 tables and locks SECURITY DEFINER functions", () => {
  const schema = stripSqlComments(readMigration("001_schema.sql"));
  const rls = stripSqlComments(readMigration("003_rls_security.sql"));

  for (const tbl of EXPECTED_TABLES) {
    const re = new RegExp(`ALTER\\s+TABLE\\s+public\\.${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, "i");
    assert.match(rls, re, `RLS must be enabled on public.${tbl}`);
  }

  // Ensure every CREATE POLICY targets a real table
  const policyTables = [...rls.matchAll(/CREATE\s+POLICY\s+\S+\s+ON\s+public\.([a-z_]+)/gi)].map(
    (m) => m[1],
  );
  for (const tbl of policyTables) {
    assert.ok(EXPECTED_TABLES.includes(tbl), `Policy targets unknown table public.${tbl}`);
  }

  // Ensure no wide-open USING (true) policy on sensitive tables
  const sensitive = ["customers", "orders", "order_items", "enquiries", "administrators", "activity_logs", "sheets_sync_outbox", "notification_logs"];
  for (const tbl of sensitive) {
    const block = rls.match(new RegExp(`ON\\s+public\\.${tbl}[\\s\\S]*?;`, "gi")) || [];
    for (const stmt of block) {
      assert.doesNotMatch(stmt, /USING\s*\(\s*true\s*\)/i, `Sensitive table ${tbl} must not use USING (true)`);
    }
  }

  // Ensure every SECURITY DEFINER function locks search_path
  const allSql = schema + "\n" + rls;
  const secDefBlocks = allSql.match(/CREATE\s+OR\s+REPLACE\s+FUNCTION[\s\S]*?AS\s+\$\$/gi) || [];
  for (const blk of secDefBlocks) {
    if (/SECURITY\s+DEFINER/i.test(blk)) {
      assert.match(blk, /SET\s+search_path\s*=\s*public,\s*pg_temp/i, "SECURITY DEFINER must lock search_path");
    }
  }

  // Ensure public views use security_invoker = true
  const views = stripSqlComments(readMigration("002_indexes_and_views.sql"));
  const viewHeaders = views.match(/CREATE\s+OR\s+REPLACE\s+VIEW[\s\S]*?\bAS\b/gi) || [];
  assert.equal(viewHeaders.length, 2, "Expected 2 public views");
  for (const vh of viewHeaders) {
    assert.match(vh, /security_invoker\s*=\s*true/i, "Public views must set security_invoker = true");
  }
});

test("004_seed_catalog.sql matches server/catalogData.json exactly (15 divisions, 429 SKUs)", () => {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  const seed = readMigration("004_seed_catalog.sql");

  assert.equal(catalog.divisions.length, 15, "Source catalog must have 15 divisions");
  assert.equal(catalog.products.length, 429, "Source catalog must have 429 SKUs");

  for (const d of catalog.divisions) {
    assert.ok(seed.includes(`'${d.id}'`), `Seed missing division id ${d.id}`);
    assert.ok(seed.includes(`'${d.num}'`), `Seed missing division num ${d.num}`);
  }

  let liveCount = 0;
  let devCount = 0;
  const seenSkus = new Set();

  for (const p of catalog.products) {
    assert.ok(!seenSkus.has(p.sku), `Duplicate SKU in catalog: ${p.sku}`);
    seenSkus.add(p.sku);
    assert.match(p.sku, /^[0-9]{3}$/, `SKU must be 3-digit zero-padded: ${p.sku}`);
    if (p.status === "live") {
      liveCount++;
      assert.ok(p.priceINR > 0, `Live SKU ${p.sku} must have priceINR > 0`);
    } else {
      devCount++;
      assert.ok(p.priceINR >= 0, `Development SKU ${p.sku} must have priceINR >= 0`);
    }
    assert.ok(seed.includes(`'${p.id}'`), `Seed missing product id ${p.id}`);
  }

  assert.equal(liveCount, 287, "Expected 287 live SKUs");
  assert.equal(devCount, 142, "Expected 142 development SKUs");
});
