import crypto from "node:crypto";
import { mapDivisionRow, mapProductRow, SHIPPING_CONFIG } from "./db.js";
import {
  createSupabaseClient,
  isSupabaseConfigComplete,
  parseContentRangeCount,
  sanitizePostgrestLikeTerm,
} from "./supabaseClient.js";

function mapOrderRowSqlite(row, items = []) {
  return {
    referenceId: row.reference_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: row.status,
    submissionMode: "server_saved",
    currencyPreference: row.currency_preference,
    billingCurrency: row.billing_currency,
    customer: {
      name: row.customer_name,
      phone: row.customer_phone,
      email: row.customer_email,
      address: row.customer_address,
      notes: row.customer_notes || undefined,
    },
    items: items.map((item) => ({
      productId: item.product_id,
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      unitPriceINR: item.unit_price_inr,
      lineTotalINR: item.line_total_inr,
    })),
    subtotalINR: row.subtotal_inr,
    shippingINR: row.shipping_inr,
    totalINR: row.total_inr,
  };
}

function mapDivisionRowSupabase(row) {
  return {
    id: row.id,
    num: row.num,
    name: row.name,
    range: row.sku_range,
    count: row.total_sku_count ?? row.product_count ?? 0,
    status: row.status,
    desc: row.description ?? "",
    minPrice: row.min_price_inr ?? 0,
    maxPrice: row.max_price_inr ?? 0,
    tone: row.tone,
    previewSku: row.preview_sku,
  };
}

function mapProductRowSupabase(row) {
  return {
    id: row.id,
    sku: row.sku,
    skuNum: row.sku_num,
    name: row.name,
    formulation: row.formulation ?? "",
    divisionId: row.division_id,
    divisionName: row.division_name ?? row.divisions?.name ?? "",
    type: row.type,
    status: row.status,
    priceINR: row.price_inr,
    tone: row.tone,
  };
}

function mapOrderRowSupabase(row, items = []) {
  return {
    referenceId: row.reference_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: row.status,
    submissionMode: "server_saved",
    currencyPreference: row.currency_preference,
    billingCurrency: row.billing_currency,
    customer: {
      name: row.customer_name,
      phone: row.customer_phone,
      email: row.customer_email,
      address: row.shipping_address,
      notes: row.customer_notes || undefined,
    },
    items: items.map((item) => ({
      productId: item.product_id,
      sku: item.sku,
      name: item.product_name ?? item.name,
      quantity: item.quantity,
      unitPriceINR: item.unit_price_inr,
      lineTotalINR: item.line_total_inr,
    })),
    subtotalINR: row.subtotal_inr,
    shippingINR: row.shipping_inr,
    totalINR: row.total_inr,
  };
}

function generateReference(prefix) {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

export function createSqliteStorage(db) {
  function enqueueOutbox(entityType, referenceId, payload) {
    const nowIso = new Date().toISOString();
    const eventId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO integration_outbox (event_id, entity_type, reference_id, payload_json, status, next_retry_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
    ).run(eventId, entityType, referenceId, JSON.stringify(payload), nowIso, nowIso, nowIso);
    return eventId;
  }

  return {
    backend: "sqlite",
    enqueueOutbox,

    async getCatalogCount() {
      const counts = db.prepare("SELECT COUNT(*) AS count FROM products").get();
      return counts?.count ?? 0;
    },

    async getDivisions() {
      const rows = db.prepare("SELECT * FROM divisions ORDER BY num ASC").all();
      return rows.map(mapDivisionRow);
    },

    async queryProducts({ division = "", type = "", q = "", sort = "sku", limit = 50, offset = 0 }) {
      const where = [];
      const params = [];
      if (division && division !== "all") {
        where.push("division_id = ?");
        params.push(division);
      }
      if (type && type !== "all") {
        where.push("LOWER(type) = ?");
        params.push(type);
      }
      if (q) {
        const pattern = `%${q.toLowerCase()}%`;
        where.push(
          "(LOWER(sku) LIKE ? OR LOWER(name) LIKE ? OR LOWER(formulation) LIKE ? OR LOWER(division_name) LIKE ? OR LOWER(type) LIKE ?)",
        );
        params.push(pattern, pattern, pattern, pattern, pattern);
      }
      const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
      const orderSql =
        sort === "name"
          ? "ORDER BY name ASC, sku_num ASC"
          : sort === "price-asc"
            ? "ORDER BY price_inr ASC, sku_num ASC"
            : sort === "price-desc"
              ? "ORDER BY price_inr DESC, sku_num ASC"
              : "ORDER BY sku_num ASC";

      const totalRow = db.prepare(`SELECT COUNT(*) AS count FROM products ${whereSql}`).get(...params);
      const rows = db
        .prepare(`SELECT * FROM products ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
        .all(...params, limit, offset);
      return { total: totalRow?.count ?? 0, products: rows.map(mapProductRow) };
    },

    async getLiveSummary() {
      const rows = db.prepare("SELECT sku, status, price_inr FROM products ORDER BY sku_num ASC").all();
      return rows.map((r) => ({ sku: r.sku, status: r.status, priceINR: r.price_inr }));
    },

    async getProductBySku(sku) {
      const row = db.prepare("SELECT * FROM products WHERE sku = ?").get(sku);
      return row ? mapProductRow(row) : null;
    },

    async createOrder({ customer, items, currencyPreference }) {
      const findProduct = db.prepare("SELECT * FROM products WHERE sku = ?");
      const authoritativeItems = [];
      for (const item of items) {
        const prod = findProduct.get(item.sku);
        if (!prod) {
          return { ok: false, status: 400, error: `Unknown SKU in order: ${item.sku}.` };
        }
        if (prod.status !== "live" || prod.price_inr <= 0) {
          return {
            ok: false,
            status: 400,
            error: `${prod.name} (SKU ${prod.sku}) is in development and cannot be ordered yet.`,
          };
        }
        authoritativeItems.push({
          productId: prod.id,
          sku: prod.sku,
          name: prod.name,
          quantity: item.quantity,
          unitPriceINR: prod.price_inr,
          lineTotalINR: prod.price_inr * item.quantity,
        });
      }

      const subtotalINR = authoritativeItems.reduce((sum, x) => sum + x.lineTotalINR, 0);
      const shippingINR =
        subtotalINR >= SHIPPING_CONFIG.thresholdINR ? 0 : SHIPPING_CONFIG.flatShippingINR;
      const totalINR = subtotalINR + shippingINR;
      const referenceId = generateReference("KY-ORD");
      const nowIso = new Date().toISOString();

      db.exec("BEGIN");
      try {
        db.prepare(`
          INSERT INTO orders (
            reference_id, created_at, updated_at, status,
            currency_preference, billing_currency,
            customer_name, customer_phone, customer_email, customer_email_norm, customer_address, customer_notes,
            subtotal_inr, shipping_inr, total_inr
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          referenceId,
          nowIso,
          nowIso,
          "pending",
          currencyPreference,
          "INR",
          customer.name,
          customer.phone,
          customer.email,
          customer.email.toLowerCase(),
          customer.address,
          customer.notes ?? null,
          subtotalINR,
          shippingINR,
          totalINR,
        );

        const insertItem = db.prepare(`
          INSERT INTO order_items (order_reference_id, product_id, sku, name, quantity, unit_price_inr, line_total_inr)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const item of authoritativeItems) {
          insertItem.run(
            referenceId,
            item.productId,
            item.sku,
            item.name,
            item.quantity,
            item.unitPriceINR,
            item.lineTotalINR,
          );
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }

      const orderPayload = {
        referenceId,
        createdAt: nowIso,
        status: "pending",
        submissionMode: "server_saved",
        currencyPreference,
        billingCurrency: "INR",
        customer,
        items: authoritativeItems,
        subtotalINR,
        shippingINR,
        totalINR,
      };

      try {
        enqueueOutbox("order", referenceId, orderPayload);
      } catch (err) {
        console.error("Outbox enqueue error (order):", err?.message || err);
      }

      return { ok: true, data: orderPayload };
    },

    async lookupOrder(referenceId, emailNorm) {
      const row = db
        .prepare("SELECT * FROM orders WHERE reference_id = ? AND customer_email_norm = ?")
        .get(referenceId, emailNorm);
      if (!row) return null;
      const items = db
        .prepare("SELECT * FROM order_items WHERE order_reference_id = ? ORDER BY id ASC")
        .all(referenceId);
      return mapOrderRowSqlite(row, items);
    },

    async getOrderByReferenceId(referenceId) {
      const row = db.prepare("SELECT * FROM orders WHERE reference_id = ?").get(referenceId);
      if (!row) return null;
      const items = db
        .prepare("SELECT * FROM order_items WHERE order_reference_id = ? ORDER BY id ASC")
        .all(referenceId);
      return mapOrderRowSqlite(row, items);
    },

    async createInstitutionalEnquiry(d) {
      const referenceId = generateReference("KY-INST");
      const nowIso = new Date().toISOString();
      db.prepare(`
        INSERT INTO institutional_enquiries (
          reference_id, created_at, updated_at, status,
          organisation_name, organisation_type, contact_person, email, phone, monthly_volume, requirements
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        referenceId,
        nowIso,
        nowIso,
        "new",
        d.organisationName,
        d.organisationType,
        d.contactPerson,
        d.email,
        d.phone,
        d.monthlyVolume,
        d.requirements,
      );
      try {
        enqueueOutbox("institutional", referenceId, {
          referenceId,
          createdAt: nowIso,
          status: "new",
          ...d,
        });
      } catch (err) {
        console.error("Outbox enqueue error (institutional):", err?.message || err);
      }
      return { referenceId, createdAt: nowIso, status: "new", submissionMode: "server_saved", ...d };
    },

    async createContactEnquiry(d) {
      const referenceId = generateReference("KY-MSG");
      const nowIso = new Date().toISOString();
      db.prepare(`
        INSERT INTO contact_enquiries (
          reference_id, created_at, updated_at, status,
          name, email, phone, topic, message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(referenceId, nowIso, nowIso, "new", d.name, d.email, d.phone, d.topic, d.message);
      try {
        enqueueOutbox("contact", referenceId, {
          referenceId,
          createdAt: nowIso,
          status: "new",
          ...d,
        });
      } catch (err) {
        console.error("Outbox enqueue error (contact):", err?.message || err);
      }
      return { referenceId, createdAt: nowIso, status: "new", submissionMode: "server_saved", ...d };
    },

    async upsertNewsletterSubscriber(email) {
      const emailNorm = email.toLowerCase();
      const nowIso = new Date().toISOString();
      db.prepare(`
        INSERT INTO newsletter_subscribers (email_norm, email, created_at, status)
        VALUES (?, ?, ?, 'active')
        ON CONFLICT(email_norm) DO UPDATE SET status = 'active'
      `).run(emailNorm, email, nowIso);
      const refId = `KY-SUB-${nowIso.slice(0, 10).replace(/-/g, "")}-${crypto.createHash("sha256").update(emailNorm).digest("hex").slice(0, 6).toUpperCase()}`;
      try {
        enqueueOutbox("newsletter", refId, {
          referenceId: refId,
          email,
          status: "active",
          createdAt: nowIso,
        });
      } catch (err) {
        console.error("Outbox enqueue error (newsletter):", err?.message || err);
      }
      return { email, createdAt: nowIso, submissionMode: "server_saved" };
    },

    async getAdminOverview() {
      const orders = db
        .prepare("SELECT COUNT(*) AS count, COALESCE(SUM(total_inr), 0) AS volume FROM orders")
        .get();
      const pendingOrders = db
        .prepare("SELECT COUNT(*) AS count FROM orders WHERE status = 'pending'")
        .get();
      const inst = db.prepare("SELECT COUNT(*) AS count FROM institutional_enquiries").get();
      const contact = db.prepare("SELECT COUNT(*) AS count FROM contact_enquiries").get();
      const newsletter = db
        .prepare("SELECT COUNT(*) AS count FROM newsletter_subscribers WHERE status = 'active'")
        .get();
      const catalog = db
        .prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'live' THEN 1 ELSE 0 END) AS live FROM products")
        .get();

      return {
        orders: orders?.count ?? 0,
        pendingOrders: pendingOrders?.count ?? 0,
        orderVolumeINR: orders?.volume ?? 0,
        institutionalEnquiries: inst?.count ?? 0,
        contactEnquiries: contact?.count ?? 0,
        newsletterSubscribers: newsletter?.count ?? 0,
        catalogTotal: catalog?.total ?? 0,
        liveSkus: catalog?.live ?? 0,
      };
    },

    async listOrders(limit = 50) {
      const rows = db.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT ?").all(limit);
      const findItems = db.prepare("SELECT * FROM order_items WHERE order_reference_id = ? ORDER BY id ASC");
      return rows.map((r) => mapOrderRowSqlite(r, findItems.all(r.reference_id)));
    },

    async updateOrderStatus(referenceId, status) {
      const nowIso = new Date().toISOString();
      const info = db
        .prepare("UPDATE orders SET status = ?, updated_at = ? WHERE reference_id = ?")
        .run(status, nowIso, referenceId);
      if (info.changes === 0) return null;
      try {
        enqueueOutbox("order_status", referenceId, { referenceId, status, updatedAt: nowIso });
      } catch (err) {
        console.error("Outbox enqueue error (order_status):", err?.message || err);
      }
      return { referenceId, status, updatedAt: nowIso };
    },

    async listInstitutionalEnquiries() {
      const rows = db
        .prepare("SELECT * FROM institutional_enquiries ORDER BY created_at DESC LIMIT 100")
        .all();
      return rows.map((r) => ({
        referenceId: r.reference_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        status: r.status,
        organisationName: r.organisation_name,
        organisationType: r.organisation_type,
        contactPerson: r.contact_person,
        email: r.email,
        phone: r.phone,
        monthlyVolume: r.monthly_volume,
        requirements: r.requirements,
      }));
    },

    async updateInstitutionalStatus(referenceId, status) {
      const nowIso = new Date().toISOString();
      const info = db
        .prepare("UPDATE institutional_enquiries SET status = ?, updated_at = ? WHERE reference_id = ?")
        .run(status, nowIso, referenceId);
      if (info.changes === 0) return null;
      return { referenceId, status, updatedAt: nowIso };
    },

    async listContactEnquiries() {
      const rows = db.prepare("SELECT * FROM contact_enquiries ORDER BY created_at DESC LIMIT 100").all();
      return rows.map((r) => ({
        referenceId: r.reference_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        status: r.status,
        name: r.name,
        email: r.email,
        phone: r.phone,
        topic: r.topic,
        message: r.message,
      }));
    },

    async updateContactStatus(referenceId, status) {
      const nowIso = new Date().toISOString();
      const info = db
        .prepare("UPDATE contact_enquiries SET status = ?, updated_at = ? WHERE reference_id = ?")
        .run(status, nowIso, referenceId);
      if (info.changes === 0) return null;
      return { referenceId, status, updatedAt: nowIso };
    },

    async listNewsletterSubscribers() {
      const rows = db
        .prepare("SELECT email, created_at, status FROM newsletter_subscribers ORDER BY created_at DESC LIMIT 200")
        .all();
      return rows.map((r) => ({ email: r.email, createdAt: r.created_at, status: r.status }));
    },

    async listAdminProducts({ q = "", division = "", limit = 50, offset = 0 }) {
      return this.queryProducts({ q, division, limit, offset, sort: "sku" });
    },

    async updateProduct(sku, patch) {
      const existing = db.prepare("SELECT * FROM products WHERE sku = ?").get(sku);
      if (!existing) return { ok: false, status: 404, error: "Product not found." };
      const nextStatus = patch.status ?? existing.status;
      const nextPrice = patch.priceINR ?? existing.price_inr;
      if (nextStatus === "live" && nextPrice <= 0) {
        return {
          ok: false,
          status: 400,
          error: "Active ('live') formulations must have a price greater than 0 INR.",
        };
      }
      db.prepare("UPDATE products SET status = ?, price_inr = ? WHERE sku = ?").run(
        nextStatus,
        nextPrice,
        sku,
      );
      const updated = db.prepare("SELECT * FROM products WHERE sku = ?").get(sku);
      return { ok: true, product: mapProductRow(updated) };
    },

    async getOutboxCounts() {
      const counts = { pending: 0, processing: 0, synced: 0, failed: 0 };
      const rows = db
        .prepare("SELECT status, COUNT(*) AS count FROM integration_outbox GROUP BY status")
        .all();
      for (const r of rows) {
        if (r.status in counts) counts[r.status] = Number(r.count);
      }
      return counts;
    },

    async listOutboxEvents(limit = 30) {
      const safeLimit = Math.min(100, Math.max(1, Number.parseInt(String(limit), 10) || 30));
      const rows = db
        .prepare(
          `SELECT event_id, entity_type, reference_id, status, attempts, max_attempts,
                  last_error, next_retry_at, synced_at, outcome, created_at, updated_at
           FROM integration_outbox
           ORDER BY id DESC
           LIMIT ?`,
        )
        .all(safeLimit);
      return rows.map((r) => ({
        eventId: r.event_id,
        entityType: r.entity_type,
        referenceId: r.reference_id,
        status: r.status,
        attempts: Number(r.attempts ?? 0),
        maxAttempts: Number(r.max_attempts ?? 5),
        lastError: r.last_error ?? null,
        nextRetryAt: r.next_retry_at ?? null,
        syncedAt: r.synced_at ?? null,
        outcome: r.outcome ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    },

    async getNotificationCounts() {
      const counts = { queued: 0, sent: 0, delivered: 0, read: 0, failed: 0 };
      const rows = db
        .prepare("SELECT status, COUNT(*) AS count FROM notification_log_entries GROUP BY status")
        .all();
      for (const r of rows) {
        if (r.status in counts) counts[r.status] = Number(r.count);
      }
      return counts;
    },

    async listNotifications(limit = 50) {
      const safeLimit = Math.min(100, Math.max(1, Number.parseInt(String(limit), 10) || 50));
      const rows = db
        .prepare("SELECT * FROM notification_log_entries ORDER BY id DESC LIMIT ?")
        .all(safeLimit);
      return rows.map((r) => ({
        id: r.id,
        channel: r.channel || "whatsapp",
        eventType: r.event_type,
        referenceId: r.reference_id ?? null,
        recipient: r.recipient,
        templateName: r.template_name,
        providerMessageId: r.provider_message_id ?? null,
        status: r.status,
        attempts: Number(r.attempts ?? 0),
        lastError: r.last_error ?? null,
        sentAt: r.sent_at ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    },
  };
}

export function createSupabaseStorage(supabase) {
  async function enqueueOutbox(entityType, referenceId, payload) {
    const nowIso = new Date().toISOString();
    await supabase.insert(
      "sheets_sync_outbox",
      {
        event_id: crypto.randomUUID(),
        entity_type: entityType,
        reference_id: referenceId,
        payload_json: payload,
        status: "pending",
        next_retry_at: nowIso,
      },
      { returnRepresentation: false },
    );
  }

  return {
    backend: "supabase",
    supabase,
    enqueueOutbox,

    async getCatalogCount() {
      return supabase.headCount("products");
    },

    async getDivisions() {
      const res = await supabase.select("public_division_summary_view", {
        select: "*",
        order: "num.asc",
      });
      return (Array.isArray(res.data) ? res.data : []).map(mapDivisionRowSupabase);
    },

    async queryProducts({ division = "", type = "", q = "", sort = "sku", limit = 50, offset = 0 }) {
      const params = new URLSearchParams();
      params.set("select", "*");
      if (division && division !== "all") {
        params.set("division_id", `eq.${division}`);
      }
      if (type && type !== "all") {
        params.set("type", `ilike.${sanitizePostgrestLikeTerm(type)}`);
      }
      const cleanQ = sanitizePostgrestLikeTerm(q);
      if (cleanQ) {
        params.set(
          "or",
          `(sku.ilike.*${cleanQ}*,name.ilike.*${cleanQ}*,formulation.ilike.*${cleanQ}*,division_name.ilike.*${cleanQ}*,type.ilike.*${cleanQ}*)`,
        );
      }
      const orderMap = {
        name: "name.asc,sku_num.asc",
        "price-asc": "price_inr.asc,sku_num.asc",
        "price-desc": "price_inr.desc,sku_num.asc",
        sku: "sku_num.asc",
      };
      params.set("order", orderMap[sort] || orderMap.sku);
      params.set("limit", String(limit));
      params.set("offset", String(offset));

      const res = await supabase.select("public_catalog_view", params, { count: true });
      const rows = Array.isArray(res.data) ? res.data : [];
      const total = parseContentRangeCount(res.headers.get("content-range")) ?? rows.length;
      return { total, products: rows.map(mapProductRowSupabase) };
    },

    async getLiveSummary() {
      const res = await supabase.select("products", {
        select: "sku,status,price_inr",
        order: "sku_num.asc",
        limit: 1000,
      });
      return (Array.isArray(res.data) ? res.data : []).map((r) => ({
        sku: r.sku,
        status: r.status,
        priceINR: r.price_inr,
      }));
    },

    async getProductBySku(sku) {
      const res = await supabase.select("public_catalog_view", {
        select: "*",
        sku: `eq.${sku}`,
        limit: 1,
      });
      const row = Array.isArray(res.data) ? res.data[0] : null;
      return row ? mapProductRowSupabase(row) : null;
    },

    async createOrder({ customer, items, currencyPreference }) {
      const rpcRes = await supabase.rpc("create_order_request", {
        p_customer_name: customer.name,
        p_customer_email: customer.email,
        p_customer_phone: customer.phone,
        p_shipping_address: customer.address,
        p_items: items.map((i) => ({ sku: i.sku, quantity: i.quantity })),
        p_currency_preference: currencyPreference,
        p_customer_notes: customer.notes ?? null,
      });

      const created = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
      if (!created?.reference_id) {
        return { ok: false, status: 500, error: "Supabase did not return an order reference." };
      }

      const itemRes = await supabase.select("order_items", {
        select: "product_id,sku,product_name,quantity,unit_price_inr,line_total_inr",
        order_reference_id: `eq.${created.reference_id}`,
        order: "sku.asc",
      });
      const authoritativeItems = (Array.isArray(itemRes.data) ? itemRes.data : []).map((i) => ({
        productId: i.product_id,
        sku: i.sku,
        name: i.product_name,
        quantity: i.quantity,
        unitPriceINR: i.unit_price_inr,
        lineTotalINR: i.line_total_inr,
      }));

      return {
        ok: true,
        data: {
          referenceId: created.reference_id,
          createdAt: created.created_at,
          status: created.status || "pending",
          submissionMode: "server_saved",
          currencyPreference,
          billingCurrency: "INR",
          customer,
          items: authoritativeItems,
          subtotalINR: created.subtotal_inr,
          shippingINR: created.shipping_inr,
          totalINR: created.total_inr,
        },
      };
    },

    async lookupOrder(referenceId, emailNorm) {
      const res = await supabase.select("orders", {
        select: "*",
        reference_id: `eq.${referenceId}`,
        customer_email_norm: `eq.${emailNorm}`,
        limit: 1,
      });
      const row = Array.isArray(res.data) ? res.data[0] : null;
      if (!row) return null;
      const itemsRes = await supabase.select("order_items", {
        select: "*",
        order_reference_id: `eq.${referenceId}`,
        order: "sku.asc",
      });
      return mapOrderRowSupabase(row, Array.isArray(itemsRes.data) ? itemsRes.data : []);
    },

    async getOrderByReferenceId(referenceId) {
      const res = await supabase.select("orders", {
        select: "*",
        reference_id: `eq.${referenceId}`,
        limit: 1,
      });
      const row = Array.isArray(res.data) ? res.data[0] : null;
      if (!row) return null;
      const itemsRes = await supabase.select("order_items", {
        select: "*",
        order_reference_id: `eq.${referenceId}`,
        order: "sku.asc",
      });
      return mapOrderRowSupabase(row, Array.isArray(itemsRes.data) ? itemsRes.data : []);
    },

    async createInstitutionalEnquiry(d) {
      const referenceId = generateReference("KY-INST");
      const nowIso = new Date().toISOString();
      await supabase.insert("enquiries", {
        reference_id: referenceId,
        kind: "institutional",
        status: "new",
        organisation_name: d.organisationName,
        organisation_type: d.organisationType,
        contact_name: d.contactPerson,
        email: d.email,
        phone: d.phone,
        monthly_volume: d.monthlyVolume,
        message: d.requirements,
        created_at: nowIso,
        updated_at: nowIso,
      });
      try {
        await enqueueOutbox("institutional", referenceId, {
          referenceId,
          createdAt: nowIso,
          status: "new",
          ...d,
        });
      } catch (err) {
        console.error("Supabase outbox enqueue error (institutional):", err?.message || err);
      }
      return { referenceId, createdAt: nowIso, status: "new", submissionMode: "server_saved", ...d };
    },

    async createContactEnquiry(d) {
      const referenceId = generateReference("KY-MSG");
      const nowIso = new Date().toISOString();
      await supabase.insert("enquiries", {
        reference_id: referenceId,
        kind: "contact",
        status: "new",
        contact_name: d.name,
        email: d.email,
        phone: d.phone,
        topic: d.topic,
        message: d.message,
        created_at: nowIso,
        updated_at: nowIso,
      });
      try {
        await enqueueOutbox("contact", referenceId, {
          referenceId,
          createdAt: nowIso,
          status: "new",
          ...d,
        });
      } catch (err) {
        console.error("Supabase outbox enqueue error (contact):", err?.message || err);
      }
      return { referenceId, createdAt: nowIso, status: "new", submissionMode: "server_saved", ...d };
    },

    async upsertNewsletterSubscriber(email) {
      const emailNorm = email.toLowerCase();
      const nowIso = new Date().toISOString();
      const existingRes = await supabase.select("enquiries", {
        select: "reference_id,created_at",
        kind: "eq.newsletter",
        email_norm: `eq.${emailNorm}`,
        limit: 1,
      });
      const existing = Array.isArray(existingRes.data) ? existingRes.data[0] : null;
      let referenceId = existing?.reference_id;
      if (existing) {
        await supabase.update(
          "enquiries",
          { reference_id: `eq.${existing.reference_id}` },
          { status: "active", updated_at: nowIso },
        );
      } else {
        referenceId = `KY-SUB-${nowIso.slice(0, 10).replace(/-/g, "")}-${crypto.createHash("sha256").update(emailNorm).digest("hex").slice(0, 6).toUpperCase()}`;
        await supabase.insert("enquiries", {
          reference_id: referenceId,
          kind: "newsletter",
          status: "active",
          email,
          created_at: nowIso,
          updated_at: nowIso,
        });
        try {
          await enqueueOutbox("newsletter", referenceId, {
            referenceId,
            email,
            status: "active",
            createdAt: nowIso,
          });
        } catch (err) {
          console.error("Supabase outbox enqueue error (newsletter):", err?.message || err);
        }
      }
      return { email, createdAt: existing?.created_at ?? nowIso, submissionMode: "server_saved" };
    },

    async getAdminOverview() {
      const [
        ordersRes,
        pendingOrders,
        institutionalEnquiries,
        contactEnquiries,
        newsletterSubscribers,
        catalogTotal,
        liveSkus,
      ] = await Promise.all([
        supabase.select("orders", { select: "total_inr", limit: 1000 }, { count: true }),
        supabase.headCount("orders", { status: "eq.pending" }),
        supabase.headCount("enquiries", { kind: "eq.institutional" }),
        supabase.headCount("enquiries", { kind: "eq.contact" }),
        supabase.headCount("enquiries", { kind: "eq.newsletter", status: "eq.active" }),
        supabase.headCount("products"),
        supabase.headCount("products", { status: "eq.live" }),
      ]);
      const orderRows = Array.isArray(ordersRes.data) ? ordersRes.data : [];
      const totalOrders = parseContentRangeCount(ordersRes.headers.get("content-range")) ?? orderRows.length;
      const orderVolumeINR = orderRows.reduce((sum, r) => sum + Number(r.total_inr || 0), 0);
      return {
        orders: totalOrders,
        pendingOrders,
        orderVolumeINR,
        institutionalEnquiries,
        contactEnquiries,
        newsletterSubscribers,
        catalogTotal,
        liveSkus,
      };
    },

    async listOrders(limit = 50) {
      const res = await supabase.select("orders", {
        select: "*",
        order: "created_at.desc",
        limit,
      });
      const rows = Array.isArray(res.data) ? res.data : [];
      if (rows.length === 0) return [];
      const refs = rows.map((r) => r.reference_id).join(",");
      const itemsRes = await supabase.select("order_items", {
        select: "*",
        order_reference_id: `in.(${refs})`,
        order: "sku.asc",
      });
      const byRef = new Map();
      for (const item of Array.isArray(itemsRes.data) ? itemsRes.data : []) {
        if (!byRef.has(item.order_reference_id)) byRef.set(item.order_reference_id, []);
        byRef.get(item.order_reference_id).push(item);
      }
      return rows.map((r) => mapOrderRowSupabase(r, byRef.get(r.reference_id) || []));
    },

    async updateOrderStatus(referenceId, status) {
      const nowIso = new Date().toISOString();
      const res = await supabase.update(
        "orders",
        { reference_id: `eq.${referenceId}` },
        { status, updated_at: nowIso },
      );
      const updated = Array.isArray(res.data) ? res.data[0] : null;
      if (!updated) return null;
      try {
        await enqueueOutbox("order_status", referenceId, { referenceId, status, updatedAt: nowIso });
      } catch (err) {
        console.error("Supabase outbox enqueue error (order_status):", err?.message || err);
      }
      return { referenceId, status, updatedAt: updated.updated_at || nowIso };
    },

    async listInstitutionalEnquiries() {
      const res = await supabase.select("enquiries", {
        select: "*",
        kind: "eq.institutional",
        order: "created_at.desc",
        limit: 100,
      });
      return (Array.isArray(res.data) ? res.data : []).map((r) => ({
        referenceId: r.reference_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        status: r.status,
        organisationName: r.organisation_name,
        organisationType: r.organisation_type,
        contactPerson: r.contact_name,
        email: r.email,
        phone: r.phone || "",
        monthlyVolume: r.monthly_volume || "",
        requirements: r.message || "",
      }));
    },

    async updateInstitutionalStatus(referenceId, status) {
      const nowIso = new Date().toISOString();
      const res = await supabase.update(
        "enquiries",
        { reference_id: `eq.${referenceId}`, kind: "eq.institutional" },
        { status, updated_at: nowIso },
      );
      const updated = Array.isArray(res.data) ? res.data[0] : null;
      if (!updated) return null;
      return { referenceId, status, updatedAt: updated.updated_at || nowIso };
    },

    async listContactEnquiries() {
      const res = await supabase.select("enquiries", {
        select: "*",
        kind: "eq.contact",
        order: "created_at.desc",
        limit: 100,
      });
      return (Array.isArray(res.data) ? res.data : []).map((r) => ({
        referenceId: r.reference_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        status: r.status,
        name: r.contact_name,
        email: r.email,
        phone: r.phone || "",
        topic: r.topic,
        message: r.message || "",
      }));
    },

    async updateContactStatus(referenceId, status) {
      const nowIso = new Date().toISOString();
      const res = await supabase.update(
        "enquiries",
        { reference_id: `eq.${referenceId}`, kind: "eq.contact" },
        { status, updated_at: nowIso },
      );
      const updated = Array.isArray(res.data) ? res.data[0] : null;
      if (!updated) return null;
      return { referenceId, status, updatedAt: updated.updated_at || nowIso };
    },

    async listNewsletterSubscribers() {
      const res = await supabase.select("enquiries", {
        select: "email,created_at,status",
        kind: "eq.newsletter",
        order: "created_at.desc",
        limit: 200,
      });
      return (Array.isArray(res.data) ? res.data : []).map((r) => ({
        email: r.email,
        createdAt: r.created_at,
        status: r.status,
      }));
    },

    async listAdminProducts({ q = "", division = "", limit = 50, offset = 0 }) {
      return this.queryProducts({ q, division, limit, offset, sort: "sku" });
    },

    async updateProduct(sku, patch) {
      const existing = await this.getProductBySku(sku);
      if (!existing) return { ok: false, status: 404, error: "Product not found." };
      const nextStatus = patch.status ?? existing.status;
      const nextPrice = patch.priceINR ?? existing.priceINR;
      if (nextStatus === "live" && nextPrice <= 0) {
        return {
          ok: false,
          status: 400,
          error: "Active ('live') formulations must have a price greater than 0 INR.",
        };
      }
      await supabase.update(
        "products",
        { sku: `eq.${sku}` },
        { status: nextStatus, price_inr: nextPrice },
      );
      const updated = await this.getProductBySku(sku);
      return { ok: true, product: updated };
    },

    async getOutboxCounts() {
      const [pending, processing, synced, failed] = await Promise.all([
        supabase.headCount("sheets_sync_outbox", { status: "eq.pending" }),
        supabase.headCount("sheets_sync_outbox", { status: "eq.processing" }),
        supabase.headCount("sheets_sync_outbox", { status: "eq.synced" }),
        supabase.headCount("sheets_sync_outbox", { status: "eq.failed" }),
      ]);
      return { pending, processing, synced, failed };
    },

    async listOutboxEvents(limit = 30) {
      const safeLimit = Math.min(100, Math.max(1, Number.parseInt(String(limit), 10) || 30));
      const res = await supabase.select("sheets_sync_outbox", {
        select:
          "event_id,entity_type,reference_id,status,attempts,max_attempts,last_error,next_retry_at,synced_at,created_at,updated_at",
        order: "id.desc",
        limit: safeLimit,
      });
      return (Array.isArray(res.data) ? res.data : []).map((r) => ({
        eventId: r.event_id,
        entityType: r.entity_type,
        referenceId: r.reference_id,
        status: r.status,
        attempts: Number(r.attempts ?? 0),
        maxAttempts: Number(r.max_attempts ?? 5),
        lastError: r.last_error ?? null,
        nextRetryAt: r.next_retry_at ?? null,
        syncedAt: r.synced_at ?? null,
        outcome: null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    },

    async getNotificationCounts() {
      const [queued, sent, delivered, read, failed] = await Promise.all([
        supabase.headCount("notification_logs", { status: "eq.queued" }),
        supabase.headCount("notification_logs", { status: "eq.sent" }),
        supabase.headCount("notification_logs", { status: "eq.delivered" }),
        supabase.headCount("notification_logs", { status: "eq.read" }),
        supabase.headCount("notification_logs", { status: "eq.failed" }),
      ]);
      return { queued, sent, delivered, read, failed };
    },

    async listNotifications(limit = 50) {
      const safeLimit = Math.min(100, Math.max(1, Number.parseInt(String(limit), 10) || 50));
      const res = await supabase.select("notification_logs", {
        select: "*",
        order: "id.desc",
        limit: safeLimit,
      });
      return (Array.isArray(res.data) ? res.data : []).map((r) => ({
        id: r.id,
        channel: r.channel || "whatsapp",
        eventType: r.event_type,
        referenceId: r.reference_id ?? null,
        recipient: r.recipient,
        templateName: r.template_name,
        providerMessageId: r.provider_message_id ?? null,
        status: r.status,
        attempts: Number(r.attempts ?? 0),
        lastError: r.last_error ?? null,
        sentAt: r.sent_at ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    },
  };
}

export function createStorageAdapter({
  db,
  env = process.env,
  fetchImpl,
  allowInsecureHttp = false,
} = {}) {
  const requestedRaw =
    typeof env.STORAGE_BACKEND === "string" ? env.STORAGE_BACKEND.trim().toLowerCase() : "sqlite";
  const requestedBackend = requestedRaw === "supabase" ? "supabase" : "sqlite";
  const supabaseConfigured = isSupabaseConfigComplete(env);

  let supabaseClient = null;
  let fallbackReason = null;

  if (supabaseConfigured) {
    try {
      supabaseClient = createSupabaseClient({
        url: env.SUPABASE_URL,
        serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
        fetchImpl,
        allowInsecureHttp,
      });
    } catch (err) {
      fallbackReason = err?.message || "Invalid Supabase configuration.";
    }
  } else if (requestedBackend === "supabase") {
    fallbackReason =
      "STORAGE_BACKEND=supabase is set, but SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are missing.";
  }

  const useSupabase = requestedBackend === "supabase" && Boolean(supabaseClient);
  const storage = useSupabase ? createSupabaseStorage(supabaseClient) : createSqliteStorage(db);

  return {
    storage,
    supabaseClient,
    meta: {
      activeStorageBackend: useSupabase ? "supabase" : "sqlite",
      requestedBackend,
      supabaseConfigured: Boolean(supabaseClient),
      dbUrlConfigured: Boolean(env.SUPABASE_DB_URL && env.SUPABASE_DB_URL.trim().length > 0),
      fallbackReason,
    },
  };
}
