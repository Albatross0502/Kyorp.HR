import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");

const CATALOG_DATA_PATH = path.join(__dirname, "catalogData.json");
const rawCatalog = JSON.parse(fs.readFileSync(CATALOG_DATA_PATH, "utf8"));

export const SHIPPING_CONFIG = Object.freeze({
  thresholdINR: Number(rawCatalog.shippingThresholdINR) || 1999,
  flatShippingINR: Number(rawCatalog.flatShippingINR) || 150,
});

function resolveDatabasePath(customPath) {
  if (customPath === ":memory:") {
    return ":memory:";
  }
  const requested = typeof customPath === "string" && customPath.trim()
    ? customPath.trim()
    : (process.env.KYORP_DB_PATH || "data/kyorp.sqlite");
  const resolved = path.resolve(PROJECT_ROOT, requested);
  const safeBase = PROJECT_ROOT + path.sep;
  if (!resolved.startsWith(safeBase)) {
    throw new Error("KYORP_DB_PATH must remain inside the project directory.");
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  return resolved;
}

export function createDatabase(customPath) {
  const dbPath = resolveDatabasePath(customPath);
  const db = new DatabaseSync(dbPath);

  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS divisions (
      id TEXT PRIMARY KEY,
      num TEXT NOT NULL,
      name TEXT NOT NULL,
      sku_range TEXT NOT NULL,
      sku_count INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('live', 'development')),
      description TEXT NOT NULL,
      min_price INTEGER NOT NULL,
      max_price INTEGER NOT NULL,
      tone TEXT NOT NULL,
      preview_sku TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      sku TEXT PRIMARY KEY,
      id TEXT UNIQUE NOT NULL,
      sku_num INTEGER NOT NULL,
      name TEXT NOT NULL,
      formulation TEXT NOT NULL,
      division_id TEXT NOT NULL REFERENCES divisions(id),
      division_name TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('live', 'development')),
      price_inr INTEGER NOT NULL,
      tone TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_products_division ON products(division_id);
    CREATE INDEX IF NOT EXISTS idx_products_type ON products(type);

    CREATE TABLE IF NOT EXISTS orders (
      reference_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'packed', 'dispatched', 'delivered', 'cancelled')),
      currency_preference TEXT NOT NULL CHECK (currency_preference IN ('INR', 'USD', 'GBP')),
      billing_currency TEXT NOT NULL CHECK (billing_currency = 'INR'),
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_email_norm TEXT NOT NULL,
      customer_address TEXT NOT NULL,
      customer_notes TEXT,
      subtotal_inr INTEGER NOT NULL,
      shipping_inr INTEGER NOT NULL,
      total_inr INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(customer_email_norm);

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_reference_id TEXT NOT NULL REFERENCES orders(reference_id) ON DELETE CASCADE,
      product_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price_inr INTEGER NOT NULL,
      line_total_inr INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_order_items_ref ON order_items(order_reference_id);

    CREATE TABLE IF NOT EXISTS institutional_enquiries (
      reference_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('new', 'reviewing', 'quoted', 'closed')),
      organisation_name TEXT NOT NULL,
      organisation_type TEXT NOT NULL CHECK (organisation_type IN ('hospitality', 'healthcare', 'corporate', 'export', 'distributor', 'private_label')),
      contact_person TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      monthly_volume TEXT NOT NULL,
      requirements TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contact_enquiries (
      reference_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('new', 'in_progress', 'resolved')),
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      topic TEXT NOT NULL CHECK (topic IN ('general', 'order', 'clinical', 'press')),
      message TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      email_norm TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'unsubscribed'))
    );

    CREATE TABLE IF NOT EXISTS admin_credentials (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      email TEXT NOT NULL,
      email_norm TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      claimed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS integration_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('order', 'order_status', 'institutional', 'contact', 'newsletter')),
      reference_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'synced', 'failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      last_error TEXT,
      next_retry_at TEXT NOT NULL,
      synced_at TEXT,
      outcome TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notification_log_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL DEFAULT 'whatsapp',
      event_type TEXT NOT NULL,
      reference_id TEXT,
      recipient TEXT NOT NULL,
      template_name TEXT NOT NULL,
      provider_message_id TEXT,
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      sent_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  seedCatalogIfNeeded(db);
  return db;
}

function seedCatalogIfNeeded(db) {
  const upsertDivision = db.prepare(`
    INSERT INTO divisions (id, num, name, sku_range, sku_count, status, description, min_price, max_price, tone, preview_sku)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      num = excluded.num,
      name = excluded.name,
      sku_range = excluded.sku_range,
      sku_count = excluded.sku_count,
      status = excluded.status,
      description = excluded.description,
      min_price = excluded.min_price,
      max_price = excluded.max_price,
      tone = excluded.tone,
      preview_sku = excluded.preview_sku
  `);

  const upsertProduct = db.prepare(`
    INSERT INTO products (sku, id, sku_num, name, formulation, division_id, division_name, type, status, price_inr, tone)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sku) DO UPDATE SET
      id = excluded.id,
      sku_num = excluded.sku_num,
      name = excluded.name,
      formulation = excluded.formulation,
      division_id = excluded.division_id,
      division_name = excluded.division_name,
      type = excluded.type,
      status = excluded.status,
      price_inr = excluded.price_inr,
      tone = excluded.tone
  `);

  db.exec("BEGIN");
  try {
    for (const d of rawCatalog.divisions) {
      upsertDivision.run(
        d.id,
        d.num,
        d.name,
        d.range,
        d.count,
        d.status,
        d.desc,
        d.minPrice,
        d.maxPrice,
        d.tone,
        d.previewSku,
      );
    }
    for (const p of rawCatalog.products) {
      upsertProduct.run(
        p.sku,
        p.id,
        p.skuNum,
        p.name,
        p.formulation,
        p.divisionId,
        p.divisionName,
        p.type,
        p.status,
        p.priceINR,
        p.tone,
      );
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function mapDivisionRow(row) {
  return {
    id: row.id,
    num: row.num,
    name: row.name,
    range: row.sku_range,
    count: row.sku_count,
    status: row.status,
    desc: row.description,
    minPrice: row.min_price,
    maxPrice: row.max_price,
    tone: row.tone,
    previewSku: row.preview_sku,
  };
}

export function mapProductRow(row) {
  return {
    id: row.id,
    sku: row.sku,
    skuNum: row.sku_num,
    name: row.name,
    formulation: row.formulation,
    divisionId: row.division_id,
    divisionName: row.division_name,
    type: row.type,
    status: row.status,
    priceINR: row.price_inr,
    tone: row.tone,
  };
}
