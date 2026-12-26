import express from "express";
import { createDatabase } from "./db.js";
import { createStorageAdapter } from "./storage.js";
import { SupabaseApiError } from "./supabaseClient.js";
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
import { createIntegrationRuntime } from "./integrations.js";
import { verifyMetaSignature, verifyWebhookSubscription } from "../backend/whatsapp/whatsappClient.js";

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

function handleStorageError(res, err, fallbackMessage) {
  if (err instanceof SupabaseApiError) {
    const status = err.status >= 400 && err.status < 600 ? err.status : 502;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  console.error(fallbackMessage, err?.message || err);
  return res.status(500).json({ error: fallbackMessage });
}

export function createApiRouter(options = {}) {
  const env = options.env ?? process.env;
  const db = options.db ?? createDatabase(options.dbPath);
  const storageAdapter = createStorageAdapter({
    db,
    env,
    fetchImpl: options.fetchImpl,
    allowInsecureHttp: options.allowInsecureHttp === true,
  });
  const store = storageAdapter.storage;
  const router = express.Router();

  const publicWriteLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 15 });
  const lookupLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  const adminGuard = requireAdmin(db);
  const integrations = createIntegrationRuntime(db, {
    storageAdapter,
    env,
    fetchImpl: options.driveFetchImpl ?? options.sheetsFetchImpl ?? options.fetchImpl,
    whatsAppFetchImpl: options.whatsAppFetchImpl ?? options.fetchImpl,
    allowInsecureHttp: options.allowInsecureHttp === true,
  });

  const allowedOrigins = new Set(
    String(env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim().replace(/\/+$/, ""))
      .filter(Boolean),
  );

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
  router.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");

    const origin = typeof req.headers.origin === "string" ? req.headers.origin.replace(/\/+$/, "") : "";
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      if (req.method === "OPTIONS") {
        return res.status(204).end();
      }
    }
    return next();
  });

  // Health check
  router.get("/health", async (_req, res) => {
    try {
      const catalogCount = await store.getCatalogCount();
      return res.json({
        ok: true,
        phase: 3,
        storage: storageAdapter.meta.activeStorageBackend,
        requestedStorage: storageAdapter.meta.requestedBackend,
        ...(storageAdapter.meta.fallbackReason
          ? { storageNotice: storageAdapter.meta.fallbackReason }
          : {}),
        catalogCount,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      return handleStorageError(res, err, "Unable to read catalog health status.");
    }
  });

  // ---------------- CATALOG (READ-ONLY PUBLIC) ----------------

  router.get("/catalog/divisions", async (_req, res) => {
    try {
      const divisions = await store.getDivisions();
      return res.json({ ok: true, divisions });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load divisions.");
    }
  });

  router.get("/catalog/products", async (req, res) => {
    const division = typeof req.query.division === "string" ? req.query.division.trim() : "";
    const type = typeof req.query.type === "string" ? req.query.type.trim().toLowerCase() : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
    const sortRaw = typeof req.query.sort === "string" ? req.query.sort.trim() : "sku";
    const sort = SORT_OPTIONS.has(sortRaw) ? sortRaw : "sku";

    const limitParsed = Number.parseInt(String(req.query.limit ?? "50"), 10);
    const offsetParsed = Number.parseInt(String(req.query.offset ?? "0"), 10);
    const limit = Number.isFinite(limitParsed) ? Math.min(100, Math.max(1, limitParsed)) : 50;
    const offset = Number.isFinite(offsetParsed) ? Math.max(0, offsetParsed) : 0;

    try {
      const result = await store.queryProducts({ division, type, q, sort, limit, offset });
      return res.json({
        ok: true,
        total: result.total,
        limit,
        offset,
        products: result.products,
      });
    } catch (err) {
      return handleStorageError(res, err, "Unable to query products.");
    }
  });

  router.get("/catalog/live-summary", async (_req, res) => {
    try {
      const items = await store.getLiveSummary();
      return res.json({ ok: true, items });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load catalog live summary.");
    }
  });

  router.get("/catalog/products/:sku", async (req, res) => {
    const sku = String(req.params.sku || "").trim();
    if (!isValidSku(sku)) {
      return res.status(400).json({ error: "Invalid SKU format. Expected 3 digits." });
    }
    try {
      const product = await store.getProductBySku(sku);
      if (!product) {
        return res.status(404).json({ error: "Product not found." });
      }
      return res.json({ ok: true, product });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load product.");
    }
  });

  // ---------------- ORDERS (SERVER-AUTHORITATIVE PRICING) ----------------

  router.post("/orders", publicWriteLimiter, async (req, res) => {
    const validation = validateOrderInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Please check your order details.", errors: validation.errors });
    }

    try {
      const result = await store.createOrder(validation.data);
      if (!result.ok) {
        return res.status(result.status || 400).json({ error: result.error });
      }
      await integrations.notifyOrderCreated(result.data);
      return res.status(201).json({
        ok: true,
        mode: "server_saved",
        notice: "Order request saved to the KYORP database. Payment collection and courier dispatch are handled separately.",
        data: result.data,
      });
    } catch (err) {
      return handleStorageError(res, err, "Unable to save order request right now. Please try again.");
    }
  });

  // Customer self-lookup requires matching referenceId + email (prevents enumeration)
  router.get("/orders/:referenceId", lookupLimiter, async (req, res) => {
    const referenceId = String(req.params.referenceId || "").trim().toUpperCase();
    const email = typeof req.query.email === "string" ? req.query.email.trim().toLowerCase() : "";

    if (!isValidReferenceId(referenceId) || !isValidEmail(email)) {
      return res.status(400).json({ error: "Valid order reference and matching email address are required." });
    }

    try {
      const order = await store.lookupOrder(referenceId, email);
      if (!order) {
        return res.status(404).json({ error: "No matching order found for that reference and email." });
      }
      return res.json({ ok: true, data: order });
    } catch (err) {
      return handleStorageError(res, err, "Unable to look up order right now.");
    }
  });

  // ---------------- ENQUIRIES & NEWSLETTER ----------------

  router.post("/enquiries/institutional", publicWriteLimiter, async (req, res) => {
    const validation = validateInstitutionalInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Please check your institutional enquiry fields.", errors: validation.errors });
    }

    try {
      const data = await store.createInstitutionalEnquiry(validation.data);
      await integrations.notifyEnquiryCreated("institutional", data);
      return res.status(201).json({
        ok: true,
        mode: "server_saved",
        notice: "Institutional enquiry saved to the KYORP database for B2B review.",
        data,
      });
    } catch (err) {
      return handleStorageError(res, err, "Unable to save institutional enquiry right now.");
    }
  });

  router.post("/enquiries/contact", publicWriteLimiter, async (req, res) => {
    const validation = validateContactInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Please check your message fields.", errors: validation.errors });
    }

    try {
      const data = await store.createContactEnquiry(validation.data);
      await integrations.notifyEnquiryCreated("contact", data);
      return res.status(201).json({
        ok: true,
        mode: "server_saved",
        notice: "Message saved to the KYORP database for concierge follow-up.",
        data,
      });
    } catch (err) {
      return handleStorageError(res, err, "Unable to save message right now.");
    }
  });

  router.post("/newsletter", publicWriteLimiter, async (req, res) => {
    const validation = validateNewsletterInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Please enter a valid email address.", errors: validation.errors });
    }

    try {
      const data = await store.upsertNewsletterSubscriber(validation.data.email);
      return res.status(201).json({
        ok: true,
        mode: "server_saved",
        notice: "Subscribed to the KYORP Formulation Bulletin.",
        data,
      });
    } catch (err) {
      return handleStorageError(res, err, "Unable to subscribe right now.");
    }
  });

  // ---------------- AUTHENTICATION (LOCAL FALLBACK + ENV PASSCODE) ----------------

  router.get("/auth/status", (_req, res) => {
    res.json({ ok: true, ...getAuthStatus(db, env) });
  });

  router.post("/auth/admin/claim", authLimiter, (req, res) => {
    const status = getAuthStatus(db, env);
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

    const result = verifyAdminLogin(db, validation.data, env);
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

  // ---------------- PROTECTED ADMIN API ----------------

  router.get("/admin/overview", adminGuard, async (_req, res) => {
    try {
      const metrics = await store.getAdminOverview();
      return res.json({ ok: true, metrics });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load overview metrics.");
    }
  });

  router.get("/admin/orders", adminGuard, async (req, res) => {
    const limitParsed = Number.parseInt(String(req.query.limit ?? "50"), 10);
    const limit = Number.isFinite(limitParsed) ? Math.min(100, Math.max(1, limitParsed)) : 50;
    try {
      const orders = await store.listOrders(limit);
      return res.json({ ok: true, orders });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load orders.");
    }
  });

  router.patch("/admin/orders/:referenceId/status", adminGuard, async (req, res) => {
    const referenceId = String(req.params.referenceId || "").trim().toUpperCase();
    const status = typeof req.body?.status === "string" ? req.body.status.trim() : "";
    if (!isValidReferenceId(referenceId) || !ORDER_STATUSES.has(status)) {
      return res.status(400).json({ error: "Invalid order reference or status value." });
    }
    try {
      const updated = await store.updateOrderStatus(referenceId, status);
      if (!updated) {
        return res.status(404).json({ error: "Order not found." });
      }
      if (status !== "pending") {
        const fullOrder = await store.getOrderByReferenceId(referenceId);
        if (fullOrder) {
          await integrations.notifyOrderStatusUpdated({ ...fullOrder, status });
        }
      }
      return res.json({ ok: true, ...updated });
    } catch (err) {
      return handleStorageError(res, err, "Unable to update order status.");
    }
  });

  router.get("/admin/enquiries/institutional", adminGuard, async (_req, res) => {
    try {
      const enquiries = await store.listInstitutionalEnquiries();
      return res.json({ ok: true, enquiries });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load institutional enquiries.");
    }
  });

  router.patch("/admin/enquiries/institutional/:referenceId/status", adminGuard, async (req, res) => {
    const referenceId = String(req.params.referenceId || "").trim().toUpperCase();
    const status = typeof req.body?.status === "string" ? req.body.status.trim() : "";
    if (!isValidReferenceId(referenceId) || !INSTITUTIONAL_STATUSES.has(status)) {
      return res.status(400).json({ error: "Invalid enquiry reference or status value." });
    }
    try {
      const updated = await store.updateInstitutionalStatus(referenceId, status);
      if (!updated) {
        return res.status(404).json({ error: "Enquiry not found." });
      }
      return res.json({ ok: true, ...updated });
    } catch (err) {
      return handleStorageError(res, err, "Unable to update enquiry status.");
    }
  });

  router.get("/admin/enquiries/contact", adminGuard, async (_req, res) => {
    try {
      const enquiries = await store.listContactEnquiries();
      return res.json({ ok: true, enquiries });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load contact enquiries.");
    }
  });

  router.patch("/admin/enquiries/contact/:referenceId/status", adminGuard, async (req, res) => {
    const referenceId = String(req.params.referenceId || "").trim().toUpperCase();
    const status = typeof req.body?.status === "string" ? req.body.status.trim() : "";
    if (!isValidReferenceId(referenceId) || !CONTACT_STATUSES.has(status)) {
      return res.status(400).json({ error: "Invalid enquiry reference or status value." });
    }
    try {
      const updated = await store.updateContactStatus(referenceId, status);
      if (!updated) {
        return res.status(404).json({ error: "Enquiry not found." });
      }
      return res.json({ ok: true, ...updated });
    } catch (err) {
      return handleStorageError(res, err, "Unable to update enquiry status.");
    }
  });

  router.get("/admin/newsletter", adminGuard, async (_req, res) => {
    try {
      const subscribers = await store.listNewsletterSubscribers();
      return res.json({ ok: true, subscribers });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load newsletter subscribers.");
    }
  });

  router.get("/admin/products", adminGuard, async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
    const division = typeof req.query.division === "string" ? req.query.division.trim() : "";
    const limitParsed = Number.parseInt(String(req.query.limit ?? "50"), 10);
    const offsetParsed = Number.parseInt(String(req.query.offset ?? "0"), 10);
    const limit = Number.isFinite(limitParsed) ? Math.min(100, Math.max(1, limitParsed)) : 50;
    const offset = Number.isFinite(offsetParsed) ? Math.max(0, offsetParsed) : 0;

    try {
      const result = await store.listAdminProducts({ q, division, limit, offset });
      return res.json({
        ok: true,
        total: result.total,
        products: result.products,
      });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load products.");
    }
  });

  router.patch("/admin/products/:sku", adminGuard, async (req, res) => {
    const sku = String(req.params.sku || "").trim();
    if (!isValidSku(sku)) {
      return res.status(400).json({ error: "Invalid SKU format. Expected 3 digits." });
    }

    const validation = validateProductUpdateInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: "Invalid product update values.", errors: validation.errors });
    }

    try {
      const result = await store.updateProduct(sku, validation.data);
      if (!result.ok) {
        return res.status(result.status || 400).json({ error: result.error });
      }
      return res.json({ ok: true, product: result.product });
    } catch (err) {
      return handleStorageError(res, err, "Unable to update product.");
    }
  });

  // ---------------- PART 3: INTEGRATIONS & WEBHOOKS ----------------

  router.get("/admin/integrations/status", adminGuard, async (_req, res) => {
    try {
      const status = await integrations.getStatus();
      return res.json({ ok: true, integrations: status });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load integration status.");
    }
  });

  router.post("/admin/integrations/supabase/verify", adminGuard, async (_req, res) => {
    if (!storageAdapter.supabaseClient) {
      return res.status(503).json({
        error: "External Supabase credentials are not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the server.",
        code: "SUPABASE_UNCONFIGURED",
      });
    }
    try {
      const report = await storageAdapter.supabaseClient.verifySchema();
      return res.json({
        ok: true,
        activeStorageBackend: storageAdapter.meta.activeStorageBackend,
        ...report,
      });
    } catch (err) {
      return handleStorageError(res, err, "Supabase schema verification failed.");
    }
  });

  router.get("/admin/integrations/drive/manifest", adminGuard, (_req, res) => {
    const manifest = integrations.loadDriveManifestSummary();
    if (!manifest) {
      return res.status(404).json({ error: "Drive media manifest has not been generated yet." });
    }
    return res.json({ ok: true, manifest });
  });

  router.get("/admin/integrations/drive/unmapped", adminGuard, (req, res) => {
    const category = typeof req.query.category === "string" ? req.query.category.trim().toLowerCase() : "all";
    const limitParsed = Number.parseInt(String(req.query.limit ?? "50"), 10);
    const offsetParsed = Number.parseInt(String(req.query.offset ?? "0"), 10);
    try {
      const review = integrations.loadDriveUnmappedReview({
        category,
        limit: Number.isFinite(limitParsed) ? limitParsed : 50,
        offset: Number.isFinite(offsetParsed) ? offsetParsed : 0,
      });
      if (!review) {
        return res.status(404).json({ error: "Drive media manifest has not been generated yet." });
      }
      return res.json({ ok: true, ...review });
    } catch (err) {
      console.error("Drive unmapped review error:", err?.message || err);
      return res.status(500).json({ error: "Unable to load unmapped Drive media list." });
    }
  });

  router.get("/admin/integrations/drive/seed-preview", adminGuard, (_req, res) => {
    try {
      const preview = integrations.getDriveSeedPreview();
      if (!preview) {
        return res.status(404).json({ error: "Drive media manifest has not been generated yet." });
      }
      return res.json({ ok: true, ...preview });
    } catch (err) {
      console.error("Drive seed preview error:", err?.message || err);
      return res.status(500).json({ error: "Unable to generate Drive SQL seed preview." });
    }
  });

  router.post("/admin/integrations/drive/verify", adminGuard, async (_req, res) => {
    if (!integrations.driveConfigured || !integrations.driveClient || !integrations.driveRootFolderId) {
      return res.status(503).json({
        error: "Google Drive is not fully configured. Set both GOOGLE_DRIVE_ROOT_FOLDER_ID and GOOGLE_DRIVE_ACCESS_TOKEN on the server.",
        code: "DRIVE_UNCONFIGURED",
      });
    }
    try {
      const report = await integrations.driveClient.verifyRootFolder(integrations.driveRootFolderId);
      return res.json({ ok: true, ...report });
    } catch (err) {
      console.error("Drive folder verification failed:", err?.message || err);
      return res.status(502).json({
        error: err?.message || "Google Drive folder verification failed.",
        code: "DRIVE_VERIFY_FAILED",
      });
    }
  });

  router.get("/admin/integrations/sheets/outbox", adminGuard, async (req, res) => {
    const limitParsed = Number.parseInt(String(req.query.limit ?? "30"), 10);
    const limit = Number.isFinite(limitParsed) ? Math.min(100, Math.max(1, limitParsed)) : 30;
    try {
      const events = await store.listOutboxEvents(limit);
      return res.json({ ok: true, events });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load Google Sheets outbox events.");
    }
  });

  router.post("/admin/integrations/sheets/verify", adminGuard, async (_req, res) => {
    if (!integrations.sheetsConfigured || !integrations.sheetsWorker) {
      return res.status(503).json({
        error: "Google Sheets webhook is not configured. Set GOOGLE_APPS_SCRIPT_WEBHOOK_URL and GOOGLE_APPS_SCRIPT_SHARED_SECRET on the server.",
        code: "SHEETS_UNCONFIGURED",
      });
    }
    try {
      const report = await integrations.sheetsWorker.pingWebhook();
      return res.json({ ok: true, ...report });
    } catch (err) {
      console.error("Sheets webhook verification failed:", err?.message || err);
      return res.status(502).json({
        error: err?.message || "Google Sheets webhook verification failed.",
        code: "SHEETS_VERIFY_FAILED",
      });
    }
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

  router.post("/admin/integrations/sheets/replay/:eventId", adminGuard, async (req, res) => {
    if (!integrations.sheetsConfigured || !integrations.sheetsWorker) {
      return res.status(503).json({
        error: "Google Sheets webhook is not configured. Set GOOGLE_APPS_SCRIPT_WEBHOOK_URL and GOOGLE_APPS_SCRIPT_SHARED_SECRET on the server.",
        code: "SHEETS_UNCONFIGURED",
      });
    }
    const eventId = String(req.params.eventId || "").trim();
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(eventId)) {
      return res.status(400).json({ error: "Invalid outbox event ID." });
    }
    try {
      const result = await integrations.sheetsWorker.replayEvent(eventId);
      return res.json({ ok: true, result });
    } catch (err) {
      if (err?.code === "EVENT_NOT_FOUND") {
        return res.status(404).json({ error: "Outbox event not found." });
      }
      console.error("Sheets outbox replay failed:", err?.message || err);
      return res.status(500).json({ error: "Outbox event replay failed." });
    }
  });

  router.get("/admin/integrations/notifications", adminGuard, async (req, res) => {
    const limitParsed = Number.parseInt(String(req.query.limit ?? "50"), 10);
    const limit = Number.isFinite(limitParsed) ? Math.min(100, Math.max(1, limitParsed)) : 50;
    try {
      const notifications = await store.listNotifications(limit);
      return res.json({ ok: true, notifications });
    } catch (err) {
      return handleStorageError(res, err, "Unable to load notification logs.");
    }
  });

  router.get("/admin/integrations/whatsapp/templates", adminGuard, (_req, res) => {
    return res.json({
      ok: true,
      templates: integrations.getWhatsAppTemplatesList(),
    });
  });

  router.post("/admin/integrations/whatsapp/verify", adminGuard, async (_req, res) => {
    if (!integrations.whatsAppClient.configured) {
      return res.status(503).json({
        error: "WhatsApp Cloud API credentials are not configured. Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID on the server.",
        code: "WHATSAPP_UNCONFIGURED",
      });
    }
    const report = await integrations.whatsAppClient.verifyConnection();
    if (!report.ok) {
      return res.status(502).json({
        error: report.error || "WhatsApp API verification failed.",
        code: "WHATSAPP_VERIFY_FAILED",
      });
    }
    return res.json(report);
  });

  router.post("/admin/integrations/whatsapp/test", adminGuard, async (req, res) => {
    if (!integrations.whatsAppClient.configured) {
      return res.status(503).json({
        error: "WhatsApp Cloud API credentials are not configured. Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID on the server.",
        code: "WHATSAPP_UNCONFIGURED",
      });
    }
    const recipient =
      typeof req.body?.recipient === "string" && req.body.recipient.trim().length > 0
        ? req.body.recipient.trim()
        : integrations.waAdminNotifyNumber;
    if (!recipient) {
      return res.status(400).json({
        error: "No test recipient available. Set WHATSAPP_ADMIN_NOTIFY_NUMBER or provide a recipient number.",
        code: "WHATSAPP_RECIPIENT_MISSING",
      });
    }
    const referenceId =
      typeof req.body?.referenceId === "string" && req.body.referenceId.trim().length > 0
        ? req.body.referenceId.trim().slice(0, 40)
        : "KY-TEST-CHECK";
    const reminderText =
      typeof req.body?.reminderText === "string" && req.body.reminderText.trim().length > 0
        ? req.body.reminderText.trim().slice(0, 160)
        : "KYORP Operations Console live WhatsApp test alert";

    try {
      const result = await integrations.notificationService.notifyReminder({
        recipient,
        referenceId,
        reminderText,
      });
      if (result.mode === "invalid_recipient" || result.mode === "skipped_no_recipient") {
        return res.status(400).json({ error: result.error || "Invalid recipient number.", code: "WHATSAPP_INVALID_RECIPIENT" });
      }
      if (!result.ok) {
        return res.status(502).json({
          error: result.error || "WhatsApp test alert failed to send.",
          code: "WHATSAPP_SEND_FAILED",
          result,
        });
      }
      return res.json({ ok: true, result });
    } catch (err) {
      console.error("WhatsApp test alert error:", err?.message || err);
      return res.status(500).json({ error: "Unable to send WhatsApp test alert." });
    }
  });

  // Official Meta WhatsApp Business webhook verification (GET handshake)
  router.get("/webhooks/whatsapp", (req, res) => {
    const verifyToken = env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim();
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
    const appSecret = env.WHATSAPP_APP_SECRET?.trim();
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

  return { router, db, storageAdapter };
}
