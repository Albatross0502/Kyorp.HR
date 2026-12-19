import crypto from "node:crypto";
import express from "express";
import { createDatabase, mapDivisionRow, mapProductRow, SHIPPING_CONFIG } from "./db.js";
import {
  cleanupExpiredRevocations,
  extractBearerToken,
  getAuthStatus,
  hashPassword,
  requireAdmin,
  signSessionToken,
  verifyAdminLogin,
  verifySessionToken,
} from "./auth.js";
import {
  CONTACT_STATUSES,
  INSTITUTIONAL_STATUSES,
  ORDER_STATUSES,
  SORT_OPTIONS,
  isValidEmail,
  isValidReferenceId,
  isValidSku,
  validateAdminClaimInput,
  validateContactInput,
  validateInstitutionalInput,
  validateLoginInput,
  validateNewsletterInput,
  validateOrderInput,
  validateProductUpdateInput,
} from "./validators.js";
import { createIntegrationRuntime, enqueueOutboxEvent } from "./integrations.js";
import { verifyMetaSignature, verifyWebhookSubscription } from "../backend/whatsapp/whatsappClient.js";

function generateReference(prefix) {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

function createRateLimiter({ windowMs, max }) {
  const buckets = new Map();
  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();
    const entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      if (buckets.size > 5000) {
        for (const [k, v] of buckets) {
          if (v.resetAt <= now) buckets.delete(k);
        }
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      return res.status(429).json({ error: "Too many requests. Please wait a moment and try again." });
    }
    return next();
  };
}

function mapOrderRow(row, items = []) {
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

export function createApiRouter(options = {}) {
  const db = options.db ?? createDatabase(options.dbPath);
  const router = express.Router();

  const publicWriteLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 15 });
  const lookupLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  const adminGuard = requireAdmin(db);
  const integrations = createIntegrationRuntime(db);

  // Strict JSON body limit and headers for API endpoints (capture rawBody for webhook HMAC check)
  router.use(
    express.json({
      limit: "100kb",
      verify: (req, _res, buf) => {
        if (req.originalUrl?.includes("/webhooks/whatsapp")) {
          req.rawBody = buf.toString("utf8");
        }
      },
    }),
  );
  router.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Health check
  router.get("/health", (_req, res) => {
    const counts = db.prepare("SELECT COUNT(*) AS count FROM products").get();
    res.json({
      ok: true,
      phase: 2,
      storage: "sqlite",
      catalogCount: counts?.count ?? 0,
      timestamp: new Date().toISOString(),
    });
  });

  // ---------------- CATALOG (READ-ONLY PUBLIC) ----------------

  router.get("/catalog/divisions", (_req, res) => {
    const rows = db.prepare("SELECT * FROM divisions ORDER BY num ASC").all();
    res.json({ ok: true, divisions: rows.map(mapDivisionRow) });
  });

  router.get("/catalog/products", (req, res) => {
    const division = typeof req.query.division === "string" ? req.query.division.trim() : "";
    const type = typeof req.query.type === "string" ? req.query.type.trim().toLowerCase() : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
    const sortRaw = typeof req.query.sort === "string" ? req.query.sort.trim() : "sku";
    const sort = SORT_OPTIONS.has(sortRaw) ? sortRaw : "sku";

    const limitParsed = Number.parseInt(String(req.query.limit ?? "50"), 10);
    const offsetParsed = Number.parseInt(String(req.query.offset ?? "0"), 10);
    const limit = Number.isFinite(limitParsed) ? Math.min(100, Math.max(1, limitParsed)) : 50;
    const offset = Number.isFinite(offsetParsed) ? Math.max(0, offsetParsed) : 0;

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
      where.push("(LOWER(sku) LIKE ? OR LOWER(name) LIKE ? OR LOWER(formulation) LIKE ? OR LOWER(division_name) LIKE ? OR LOWER(type) LIKE ?)");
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

    res.json({
      ok: true,
      total: totalRow?.count ?? 0,
      limit,
      offset,
      products: rows.map(mapProductRow),
    });
  });

  router.get("/catalog/live-summary", (_req, res) => {
    const rows = db.prepare("SELECT sku, status, price_inr FROM products ORDER BY sku_num ASC").all();
    res.json({
      ok: true,
      items: rows.map((r) => ({
        sku: r.sku,
        status: r.status,
        priceINR: r.price_inr,
      })),
    });
  });

  router.get("/catalog/products/:sku", (req, res) => {
    const sku = String(req.params.sku || "").trim();
    if (!isValidSku(sku)) {
      return res.status(400).json({ error: "Invalid SKU format. Expected 3 digits." });
    }
    const row = db.prepare("SELECT * FROM products WHERE sku = ?").get(sku);
    if (!row) {
      return res.status(404).json({ error: "Product not found." });
    }
    return res.json({ ok: true, product: mapProductRow(row) });
  });

  // ---------------- ORDERS (SERVER-AUTHORITATIVE PRICING) ----------------

  router.post("/orders", publicWriteLimiter, (req, res) => {
    const validation = validateOrderInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Please check your order details.", errors: validation.errors });
    }

    const { customer, items, currencyPreference } = validation.data;
    const findProduct = db.prepare("SELECT * FROM products WHERE sku = ?");

    const authoritativeItems = [];
    for (const item of items) {
      const prod = findProduct.get(item.sku);
      if (!prod) {
        return res.status(400).json({ error: `Unknown SKU in order: ${item.sku}.` });
      }
      if (prod.status !== "live" || prod.price_inr <= 0) {
        return res.status(400).json({ error: `${prod.name} (SKU ${prod.sku}) is in development and cannot be ordered yet.` });
      }
      const lineTotalINR = prod.price_inr * item.quantity;
      authoritativeItems.push({
        productId: prod.id,
        sku: prod.sku,
        name: prod.name,
        quantity: item.quantity,
        unitPriceINR: prod.price_inr,
        lineTotalINR,
      });
    }

    const subtotalINR = authoritativeItems.reduce((sum, x) => sum + x.lineTotalINR, 0);
    const shippingINR = subtotalINR >= SHIPPING_CONFIG.thresholdINR ? 0 : SHIPPING_CONFIG.flatShippingINR;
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
      console.error("Failed to save order:", err?.message || err);
      return res.status(500).json({ error: "Unable to save order request right now. Please try again." });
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
      enqueueOutboxEvent(db, { entityType: "order", referenceId, payload: orderPayload });
    } catch (err) {
      console.error("Outbox enqueue error (order):", err?.message || err);
    }

    return res.status(201).json({
      ok: true,
      mode: "server_saved",
      notice: "Order request saved to the KYORP database. Payment collection and courier dispatch are handled separately.",
      data: {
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
      },
    });
  });

  // Customer self-lookup requires matching referenceId + email (prevents enumeration)
  router.get("/orders/:referenceId", lookupLimiter, (req, res) => {
    const referenceId = String(req.params.referenceId || "").trim().toUpperCase();
    const email = typeof req.query.email === "string" ? req.query.email.trim().toLowerCase() : "";

    if (!isValidReferenceId(referenceId) || !isValidEmail(email)) {
      return res.status(400).json({ error: "Valid order reference and matching email address are required." });
    }

    const row = db
      .prepare("SELECT * FROM orders WHERE reference_id = ? AND customer_email_norm = ?")
      .get(referenceId, email);
    if (!row) {
      return res.status(404).json({ error: "No matching order found for that reference and email." });
    }

    const items = db
      .prepare("SELECT * FROM order_items WHERE order_reference_id = ? ORDER BY id ASC")
      .all(referenceId);
    return res.json({ ok: true, data: mapOrderRow(row, items) });
  });

  // ---------------- ENQUIRIES & NEWSLETTER ----------------

  router.post("/enquiries/institutional", publicWriteLimiter, (req, res) => {
    const validation = validateInstitutionalInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Please check your institutional enquiry fields.", errors: validation.errors });
    }

    const d = validation.data;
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
      enqueueOutboxEvent(db, {
        entityType: "institutional",
        referenceId,
        payload: { referenceId, createdAt: nowIso, status: "new", ...d },
      });
    } catch (err) {
      console.error("Outbox enqueue error (institutional):", err?.message || err);
    }

    return res.status(201).json({
      ok: true,
      mode: "server_saved",
      notice: "Institutional enquiry saved to the KYORP database for B2B review.",
      data: {
        referenceId,
        createdAt: nowIso,
        status: "new",
        submissionMode: "server_saved",
        ...d,
      },
    });
  });

  router.post("/enquiries/contact", publicWriteLimiter, (req, res) => {
    const validation = validateContactInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Please check your message fields.", errors: validation.errors });
    }

    const d = validation.data;
    const referenceId = generateReference("KY-MSG");
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO contact_enquiries (
        reference_id, created_at, updated_at, status,
        name, email, phone, topic, message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(referenceId, nowIso, nowIso, "new", d.name, d.email, d.phone, d.topic, d.message);

    try {
      enqueueOutboxEvent(db, {
        entityType: "contact",
        referenceId,
        payload: { referenceId, createdAt: nowIso, status: "new", ...d },
      });
    } catch (err) {
      console.error("Outbox enqueue error (contact):", err?.message || err);
    }

    return res.status(201).json({
      ok: true,
      mode: "server_saved",
      notice: "Message saved to the KYORP database for concierge follow-up.",
      data: {
        referenceId,
        createdAt: nowIso,
        status: "new",
        submissionMode: "server_saved",
        ...d,
      },
    });
  });

  router.post("/newsletter", publicWriteLimiter, (req, res) => {
    const validation = validateNewsletterInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Please enter a valid email address.", errors: validation.errors });
    }

    const email = validation.data.email;
    const emailNorm = email.toLowerCase();
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO newsletter_subscribers (email_norm, email, created_at, status)
      VALUES (?, ?, ?, 'active')
      ON CONFLICT(email_norm) DO UPDATE SET status = 'active'
    `).run(emailNorm, email, nowIso);

    try {
      enqueueOutboxEvent(db, {
        entityType: "newsletter",
        referenceId: `KY-SUB-${nowIso.slice(0, 10).replace(/-/g, "")}-${crypto.createHash("sha256").update(emailNorm).digest("hex").slice(0, 6).toUpperCase()}`,
        payload: {
          referenceId: `KY-SUB-${nowIso.slice(0, 10).replace(/-/g, "")}-${crypto.createHash("sha256").update(emailNorm).digest("hex").slice(0, 6).toUpperCase()}`,
          email,
          status: "active",
          createdAt: nowIso,
        },
      });
    } catch (err) {
      console.error("Outbox enqueue error (newsletter):", err?.message || err);
    }

    return res.status(201).json({
      ok: true,
      mode: "server_saved",
      notice: "Subscribed to the KYORP Formulation Bulletin.",
      data: {
        email,
        createdAt: nowIso,
        submissionMode: "server_saved",
      },
    });
  });

  // ---------------- AUTHENTICATION (PHASE 3 ADMIN FOUNDATION) ----------------

  router.get("/auth/status", (_req, res) => {
    res.json({ ok: true, ...getAuthStatus(db) });
  });

  router.post("/auth/admin/claim", authLimiter, (req, res) => {
    const status = getAuthStatus(db);
    if (!status.claimAllowed) {
      return res.status(409).json({ error: "Admin account is already configured." });
    }

    const validation = validateAdminClaimInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Please provide a valid email and strong password.", errors: validation.errors });
    }

    const passwordHash = hashPassword(validation.data.password);
    const nowIso = new Date().toISOString();

    try {
      db.prepare(`
        INSERT INTO admin_credentials (id, email, email_norm, password_hash, claimed_at)
        VALUES (1, ?, ?, ?, ?)
      `).run(validation.data.email, validation.data.email.toLowerCase(), passwordHash, nowIso);
    } catch {
      return res.status(409).json({ error: "Admin account is already configured." });
    }

    const session = signSessionToken({ email: validation.data.email, role: "admin" });
    return res.status(201).json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: { email: validation.data.email, role: "admin" },
    });
  });

  router.post("/auth/login", authLimiter, (req, res) => {
    const validation = validateLoginInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Invalid credentials.", errors: validation.errors });
    }

    const result = verifyAdminLogin(db, validation.data);
    if (!result.ok) {
      return res.status(401).json({ error: result.error });
    }

    cleanupExpiredRevocations(db);
    const session = signSessionToken({ email: result.email, role: "admin" });
    return res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: { email: result.email, role: "admin" },
    });
  });

  router.get("/auth/me", adminGuard, (req, res) => {
    res.json({
      ok: true,
      authenticated: true,
      user: { email: req.admin.email, role: req.admin.role },
    });
  });

  router.post("/auth/logout", (req, res) => {
    const token = extractBearerToken(req);
    const claims = verifySessionToken(token, db);
    if (claims) {
      db.prepare("INSERT OR IGNORE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)").run(
        claims.jti,
        claims.exp,
      );
    }
    res.json({ ok: true });
  });

  // ---------------- PROTECTED ADMIN API (READY FOR PHASE 3 UI) ----------------

  router.get("/admin/overview", adminGuard, (_req, res) => {
    const orders = db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(total_inr), 0) AS volume FROM orders").get();
    const pendingOrders = db.prepare("SELECT COUNT(*) AS count FROM orders WHERE status = 'pending'").get();
    const inst = db.prepare("SELECT COUNT(*) AS count FROM institutional_enquiries").get();
    const contact = db.prepare("SELECT COUNT(*) AS count FROM contact_enquiries").get();
    const newsletter = db.prepare("SELECT COUNT(*) AS count FROM newsletter_subscribers WHERE status = 'active'").get();
    const catalog = db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'live' THEN 1 ELSE 0 END) AS live FROM products").get();

    res.json({
      ok: true,
      metrics: {
        orders: orders?.count ?? 0,
        pendingOrders: pendingOrders?.count ?? 0,
        orderVolumeINR: orders?.volume ?? 0,
        institutionalEnquiries: inst?.count ?? 0,
        contactEnquiries: contact?.count ?? 0,
        newsletterSubscribers: newsletter?.count ?? 0,
        catalogTotal: catalog?.total ?? 0,
        liveSkus: catalog?.live ?? 0,
      },
    });
  });

  router.get("/admin/orders", adminGuard, (req, res) => {
    const limitParsed = Number.parseInt(String(req.query.limit ?? "50"), 10);
    const limit = Number.isFinite(limitParsed) ? Math.min(100, Math.max(1, limitParsed)) : 50;
    const rows = db.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT ?").all(limit);
    const findItems = db.prepare("SELECT * FROM order_items WHERE order_reference_id = ? ORDER BY id ASC");
    res.json({
      ok: true,
      orders: rows.map((r) => mapOrderRow(r, findItems.all(r.reference_id))),
    });
  });

  router.patch("/admin/orders/:referenceId/status", adminGuard, (req, res) => {
    const referenceId = String(req.params.referenceId || "").trim().toUpperCase();
    const status = typeof req.body?.status === "string" ? req.body.status.trim() : "";
    if (!isValidReferenceId(referenceId) || !ORDER_STATUSES.has(status)) {
      return res.status(400).json({ error: "Invalid order reference or status value." });
    }
    const nowIso = new Date().toISOString();
    const info = db
      .prepare("UPDATE orders SET status = ?, updated_at = ? WHERE reference_id = ?")
      .run(status, nowIso, referenceId);
    if (info.changes === 0) {
      return res.status(404).json({ error: "Order not found." });
    }
    try {
      enqueueOutboxEvent(db, {
        entityType: "order_status",
        referenceId,
        payload: { referenceId, status, updatedAt: nowIso },
      });
    } catch (err) {
      console.error("Outbox enqueue error (order_status):", err?.message || err);
    }
    return res.json({ ok: true, referenceId, status, updatedAt: nowIso });
  });

  router.get("/admin/enquiries/institutional", adminGuard, (_req, res) => {
    const rows = db.prepare("SELECT * FROM institutional_enquiries ORDER BY created_at DESC LIMIT 100").all();
    res.json({
      ok: true,
      enquiries: rows.map((r) => ({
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
      })),
    });
  });

  router.patch("/admin/enquiries/institutional/:referenceId/status", adminGuard, (req, res) => {
    const referenceId = String(req.params.referenceId || "").trim().toUpperCase();
    const status = typeof req.body?.status === "string" ? req.body.status.trim() : "";
    if (!isValidReferenceId(referenceId) || !INSTITUTIONAL_STATUSES.has(status)) {
      return res.status(400).json({ error: "Invalid enquiry reference or status value." });
    }
    const nowIso = new Date().toISOString();
    const info = db
      .prepare("UPDATE institutional_enquiries SET status = ?, updated_at = ? WHERE reference_id = ?")
      .run(status, nowIso, referenceId);
    if (info.changes === 0) {
      return res.status(404).json({ error: "Enquiry not found." });
    }
    return res.json({ ok: true, referenceId, status, updatedAt: nowIso });
  });

  router.get("/admin/enquiries/contact", adminGuard, (_req, res) => {
    const rows = db.prepare("SELECT * FROM contact_enquiries ORDER BY created_at DESC LIMIT 100").all();
    res.json({
      ok: true,
      enquiries: rows.map((r) => ({
        referenceId: r.reference_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        status: r.status,
        name: r.name,
        email: r.email,
        phone: r.phone,
        topic: r.topic,
        message: r.message,
      })),
    });
  });

  router.patch("/admin/enquiries/contact/:referenceId/status", adminGuard, (req, res) => {
    const referenceId = String(req.params.referenceId || "").trim().toUpperCase();
    const status = typeof req.body?.status === "string" ? req.body.status.trim() : "";
    if (!isValidReferenceId(referenceId) || !CONTACT_STATUSES.has(status)) {
      return res.status(400).json({ error: "Invalid enquiry reference or status value." });
    }
    const nowIso = new Date().toISOString();
    const info = db
      .prepare("UPDATE contact_enquiries SET status = ?, updated_at = ? WHERE reference_id = ?")
      .run(status, nowIso, referenceId);
    if (info.changes === 0) {
      return res.status(404).json({ error: "Enquiry not found." });
    }
    return res.json({ ok: true, referenceId, status, updatedAt: nowIso });
  });

  router.get("/admin/newsletter", adminGuard, (_req, res) => {
    const rows = db.prepare("SELECT email, created_at, status FROM newsletter_subscribers ORDER BY created_at DESC LIMIT 200").all();
    res.json({
      ok: true,
      subscribers: rows.map((r) => ({
        email: r.email,
        createdAt: r.created_at,
        status: r.status,
      })),
    });
  });

  router.get("/admin/products", adminGuard, (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
    const division = typeof req.query.division === "string" ? req.query.division.trim() : "";
    const limitParsed = Number.parseInt(String(req.query.limit ?? "50"), 10);
    const offsetParsed = Number.parseInt(String(req.query.offset ?? "0"), 10);
    const limit = Number.isFinite(limitParsed) ? Math.min(100, Math.max(1, limitParsed)) : 50;
    const offset = Number.isFinite(offsetParsed) ? Math.max(0, offsetParsed) : 0;

    const where = [];
    const params = [];
    if (division && division !== "all") {
      where.push("division_id = ?");
      params.push(division);
    }
    if (q) {
      const pattern = `%${q.toLowerCase()}%`;
      where.push("(LOWER(sku) LIKE ? OR LOWER(name) LIKE ? OR LOWER(division_name) LIKE ? OR LOWER(type) LIKE ?)");
      params.push(pattern, pattern, pattern, pattern);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const totalRow = db.prepare(`SELECT COUNT(*) AS count FROM products ${whereSql}`).get(...params);
    const rows = db
      .prepare(`SELECT * FROM products ${whereSql} ORDER BY sku_num ASC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset);

    res.json({
      ok: true,
      total: totalRow?.count ?? 0,
      products: rows.map(mapProductRow),
    });
  });

  router.patch("/admin/products/:sku", adminGuard, (req, res) => {
    const sku = String(req.params.sku || "").trim();
    if (!isValidSku(sku)) {
      return res.status(400).json({ error: "Invalid SKU format. Expected 3 digits." });
    }
    const existing = db.prepare("SELECT * FROM products WHERE sku = ?").get(sku);
    if (!existing) {
      return res.status(404).json({ error: "Product not found." });
    }

    const validation = validateProductUpdateInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Invalid product update values.", errors: validation.errors });
    }

    const nextStatus = validation.data.status ?? existing.status;
    const nextPrice = validation.data.priceINR ?? existing.price_inr;
    if (nextStatus === "live" && nextPrice <= 0) {
      return res.status(400).json({ error: "Active ('live') formulations must have a price greater than 0 INR." });
    }

    db.prepare("UPDATE products SET status = ?, price_inr = ? WHERE sku = ?").run(nextStatus, nextPrice, sku);
    const updated = db.prepare("SELECT * FROM products WHERE sku = ?").get(sku);
    return res.json({ ok: true, product: mapProductRow(updated) });
  });

  // ---------------- PART 3: INTEGRATIONS & WEBHOOKS ----------------

  router.get("/admin/integrations/status", adminGuard, (_req, res) => {
    res.json({ ok: true, integrations: integrations.getStatus() });
  });

  router.get("/admin/integrations/drive/manifest", adminGuard, (_req, res) => {
    const manifest = integrations.loadDriveManifestSummary();
    if (!manifest) {
      return res.status(404).json({ error: "Drive media manifest has not been generated yet." });
    }
    return res.json({ ok: true, manifest });
  });

  router.post("/admin/integrations/sheets/sync", adminGuard, async (_req, res) => {
    if (!integrations.sheetsConfigured || !integrations.sheetsWorker) {
      return res.status(503).json({
        error: "Google Sheets webhook is not configured. Set GOOGLE_APPS_SCRIPT_WEBHOOK_URL and GOOGLE_APPS_SCRIPT_SHARED_SECRET on the server.",
        code: "SHEETS_UNCONFIGURED",
      });
    }
    try {
      const result = await integrations.sheetsWorker.drainOnce();
      return res.json({ ok: true, result });
    } catch (err) {
      console.error("Sheets sync drain failed:", err?.message || err);
      return res.status(500).json({ error: "Sheets outbox sync failed. Pending events remain safely queued." });
    }
  });

  router.get("/admin/integrations/notifications", adminGuard, (_req, res) => {
    const rows = db
      .prepare("SELECT * FROM notification_log_entries ORDER BY id DESC LIMIT 50")
      .all();
    res.json({ ok: true, notifications: rows });
  });

  // Official Meta WhatsApp Business webhook verification (GET handshake)
  router.get("/webhooks/whatsapp", (req, res) => {
    const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim();
    if (!verifyToken) {
      return res.status(503).json({ error: "WhatsApp webhook verify token is not configured." });
    }
    try {
      const check = verifyWebhookSubscription(req.query, verifyToken);
      if (check.verified) {
        return res.status(200).send(check.challenge);
      }
      return res.status(403).json({ error: "Webhook verification failed." });
    } catch {
      return res.status(403).json({ error: "Webhook verification failed." });
    }
  });

  // Official Meta WhatsApp Business delivery status webhook (POST HMAC verified)
  router.post("/webhooks/whatsapp", async (req, res) => {
    const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
    if (!appSecret) {
      return res.status(503).json({ error: "WhatsApp app secret is not configured." });
    }
    const sigHeader = req.get("x-hub-signature-256") || "";
    const rawBody = typeof req.rawBody === "string" ? req.rawBody : JSON.stringify(req.body || {});
    if (!verifyMetaSignature(rawBody, sigHeader, appSecret)) {
      return res.status(403).json({ error: "Invalid webhook signature." });
    }
    try {
      const outcome = await integrations.notificationService.processDeliveryWebhook(req.body);
      return res.status(200).json({ ok: true, ...outcome });
    } catch (err) {
      console.error("WhatsApp webhook processing error:", err?.message || err);
      return res.status(500).json({ error: "Unable to process webhook event." });
    }
  });

  // Unknown API routes return JSON 404 (never HTML SPA fallback)
  router.use((_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  // JSON parse / unexpected error handler (no stack traces leaked)
  router.use((err, _req, res, _next) => {
    if (err?.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Malformed JSON request body." });
    }
    if (err?.type === "entity.too.large") {
      return res.status(413).json({ error: "Request body is too large." });
    }
    console.error("API error:", err?.message || err);
    return res.status(500).json({ error: "Internal server error." });
  });

  return { router, db };
}
