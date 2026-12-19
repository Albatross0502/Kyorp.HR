import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { createApiRouter } from "./api.js";
import {
  normalizeSupabaseUrl,
  parseContentRangeCount,
  sanitizePostgrestLikeTerm,
  createSupabaseClient,
} from "./supabaseClient.js";
import {
  createSupabaseOutboxRepository,
  createSupabaseNotificationRepository,
} from "./integrations.js";

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  });
}

async function startTestApp(router) {
  const app = express();
  app.use("/api", router);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("Supabase URL validation, PostgREST sanitization, and range count parsing", () => {
  assert.equal(normalizeSupabaseUrl("https://proj.supabase.co/"), "https://proj.supabase.co");
  assert.throws(() => normalizeSupabaseUrl("http://proj.supabase.co"), /https/);
  assert.equal(
    normalizeSupabaseUrl("http://127.0.0.1:54321", { allowInsecureHttp: true }),
    "http://127.0.0.1:54321",
  );
  assert.equal(sanitizePostgrestLikeTerm("saffron,name.eq.x(y)*"), "saffron name eq x y");
  assert.equal(parseContentRangeCount("0-24/429"), 429);
  assert.equal(parseContentRangeCount("*/15"), 15);
  assert.equal(parseContentRangeCount(null), null);
});

test("STORAGE_BACKEND=supabase without credentials stays honestly on sqlite and fails closed on verify", async () => {
  const { router, db } = createApiRouter({
    dbPath: ":memory:",
    env: {
      STORAGE_BACKEND: "supabase",
      ADMIN_PASSCODE: "SupabaseCutoverTest#2026",
    },
  });
  const srv = await startTestApp(router);
  try {
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.storage, "sqlite");
    assert.equal(health.requestedStorage, "supabase");
    assert.match(health.storageNotice, /SUPABASE_URL/);

    const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "ops@kyorp.com", password: "SupabaseCutoverTest#2026" }),
    });
    const login = await loginRes.json();
    assert.equal(loginRes.status, 200);

    const statusRes = await fetch(`${srv.baseUrl}/api/admin/integrations/status`, {
      headers: { authorization: `Bearer ${login.token}` },
    });
    const statusJson = await statusRes.json();
    assert.equal(statusJson.integrations.activeStorageBackend, "sqlite");
    assert.equal(statusJson.integrations.supabase.configured, false);
    assert.equal(statusJson.integrations.supabase.requestedBackend, "supabase");

    const verifyRes = await fetch(`${srv.baseUrl}/api/admin/integrations/supabase/verify`, {
      method: "POST",
      headers: { authorization: `Bearer ${login.token}` },
    });
    assert.equal(verifyRes.status, 503);
    const verifyJson = await verifyRes.json();
    assert.equal(verifyJson.code, "SUPABASE_UNCONFIGURED");
  } finally {
    await srv.close();
    db.close();
  }
});

test("STORAGE_BACKEND=supabase with configured credentials routes catalog, orders RPC, enquiries, outbox, and verify through Supabase", async () => {
  const calls = [];
  const secretKey = "sb_service_role_super_secret_do_not_leak";

  const mockFetch = async (url, init = {}) => {
    const parsed = new URL(url);
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path: parsed.pathname, search: parsed.search, body, headers: init.headers });

    assert.equal(init.headers?.apikey, secretKey);
    assert.equal(init.headers?.Authorization, `Bearer ${secretKey}`);

    if (method === "HEAD" && parsed.pathname === "/rest/v1/products") {
      const statusFilter = parsed.searchParams.get("status");
      const priceFilter = parsed.searchParams.get("price_inr");
      if (priceFilter === "lte.0") return new Response(null, { status: 200, headers: { "content-range": "*/0" } });
      if (statusFilter === "eq.live") return new Response(null, { status: 200, headers: { "content-range": "*/287" } });
      if (statusFilter === "eq.development") return new Response(null, { status: 200, headers: { "content-range": "*/142" } });
      return new Response(null, { status: 200, headers: { "content-range": "*/429" } });
    }
    if (method === "HEAD" && parsed.pathname === "/rest/v1/divisions") {
      return new Response(null, { status: 200, headers: { "content-range": "*/15" } });
    }
    if (method === "HEAD" && parsed.pathname === "/rest/v1/sheets_sync_outbox") {
      return new Response(null, { status: 200, headers: { "content-range": "*/1" } });
    }
    if (method === "HEAD" && parsed.pathname === "/rest/v1/notification_logs") {
      return new Response(null, { status: 200, headers: { "content-range": "*/0" } });
    }
    if (method === "GET" && parsed.pathname === "/rest/v1/public_division_summary_view") {
      const rows = Array.from({ length: 15 }, (_, idx) => ({
        id: idx === 0 ? "skin-science" : `div-${idx + 1}`,
        num: String(idx + 1).padStart(2, "0"),
        name: idx === 0 ? "Skin Science" : `Division ${idx + 1}`,
        sku_range: "001–076",
        total_sku_count: 10,
        status: "live",
        description: "Desc",
        min_price_inr: 499,
        max_price_inr: 2699,
        tone: "#1B2A22",
        preview_sku: "001",
      }));
      return jsonResponse(rows);
    }
    if (method === "GET" && parsed.pathname === "/rest/v1/public_catalog_view") {
      return jsonResponse(
        [
          {
            id: "sku-001",
            sku: "001",
            sku_num: 1,
            name: "Kyorp Saffron Radiance Serum",
            formulation: "Radiance serum",
            division_id: "skin-science",
            division_name: "Skin Science",
            type: "serum",
            status: "live",
            price_inr: 2699,
            tone: "#1B2A22",
          },
        ],
        { headers: { "content-range": "0-0/1" } },
      );
    }
    if (method === "POST" && parsed.pathname === "/rest/v1/rpc/create_order_request") {
      return jsonResponse([
        {
          reference_id: "KY-ORD-20261219-ABC123",
          status: "pending",
          subtotal_inr: 2699,
          shipping_inr: 0,
          total_inr: 2699,
          created_at: "2026-12-19T13:30:00.000Z",
        },
      ]);
    }
    if (method === "GET" && parsed.pathname === "/rest/v1/order_items") {
      return jsonResponse([
        {
          product_id: "sku-001",
          sku: "001",
          product_name: "Kyorp Saffron Radiance Serum",
          quantity: 1,
          unit_price_inr: 2699,
          line_total_inr: 2699,
        },
      ]);
    }
    if (method === "GET" && parsed.pathname === "/rest/v1/orders") {
      return jsonResponse([
        {
          reference_id: "KY-ORD-20261219-ABC123",
          created_at: "2026-12-19T13:30:00.000Z",
          updated_at: "2026-12-19T13:30:00.000Z",
          status: "pending",
          currency_preference: "INR",
          billing_currency: "INR",
          customer_name: "Aarav Mehta",
          customer_phone: "+91 9876543210",
          customer_email: "aarav@example.com",
          shipping_address: "12 MG Road, Mumbai 400001",
          subtotal_inr: 2699,
          shipping_inr: 0,
          total_inr: 2699,
        },
      ]);
    }
    if (method === "POST" && parsed.pathname === "/rest/v1/enquiries") {
      return jsonResponse([body], { status: 201 });
    }
    if (method === "POST" && parsed.pathname === "/rest/v1/sheets_sync_outbox") {
      return jsonResponse(undefined, { status: 201 });
    }
    return jsonResponse({ message: `Unexpected mock call: ${method} ${parsed.pathname}` }, { status: 404 });
  };

  const { router, db } = createApiRouter({
    dbPath: ":memory:",
    fetchImpl: mockFetch,
    env: {
      STORAGE_BACKEND: "supabase",
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: secretKey,
      ADMIN_PASSCODE: "LiveCutoverPass#2026",
    },
  });
  const srv = await startTestApp(router);
  try {
    // 1. Health reports supabase
    const health = await (await fetch(`${srv.baseUrl}/api/health`)).json();
    assert.equal(health.storage, "supabase");
    assert.equal(health.catalogCount, 429);

    // 2. Divisions & products read from views
    const divJson = await (await fetch(`${srv.baseUrl}/api/catalog/divisions`)).json();
    assert.equal(divJson.divisions.length, 15);
    assert.equal(divJson.divisions[0].minPrice, 499);

    const prodJson = await (await fetch(`${srv.baseUrl}/api/catalog/products?q=saffron,drop()`)).json();
    assert.equal(prodJson.total, 1);
    assert.equal(prodJson.products[0].sku, "001");
    const lastCatalogCall = calls.find((c) => c.path === "/rest/v1/public_catalog_view");
    assert.ok(!lastCatalogCall.search.includes("%29%2C"));

    // 3. Order creation calls create_order_request RPC
    const orderRes = await fetch(`${srv.baseUrl}/api/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customer: {
          name: "Aarav Mehta",
          phone: "+91 9876543210",
          email: "aarav@example.com",
          address: "12 MG Road, Mumbai 400001",
        },
        currencyPreference: "INR",
        items: [{ sku: "001", quantity: 1 }],
      }),
    });
    assert.equal(orderRes.status, 201);
    const orderJson = await orderRes.json();
    assert.equal(orderJson.data.referenceId, "KY-ORD-20261219-ABC123");
    assert.equal(orderJson.data.shippingINR, 0);
    assert.equal(orderJson.data.totalINR, 2699);

    // 4. Customer self-lookup reads orders + order_items
    const lookupJson = await (
      await fetch(`${srv.baseUrl}/api/orders/KY-ORD-20261219-ABC123?email=aarav@example.com`)
    ).json();
    assert.equal(lookupJson.data.customer.address, "12 MG Road, Mumbai 400001");

    // 5. Contact enquiry writes enquiries + sheets_sync_outbox
    const msgRes = await fetch(`${srv.baseUrl}/api/enquiries/contact`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Priya",
        email: "priya@example.com",
        phone: "+91 9999999999",
        topic: "general",
        message: "Checking order lead times for Mumbai.",
      }),
    });
    assert.equal(msgRes.status, 201);
    assert.ok(calls.some((c) => c.method === "POST" && c.path === "/rest/v1/sheets_sync_outbox"));

    // 6. Admin verify schema + status never leaks secrets
    const login = await (
      await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "ops@kyorp.com", password: "LiveCutoverPass#2026" }),
      })
    ).json();

    const statusText = await (
      await fetch(`${srv.baseUrl}/api/admin/integrations/status`, {
        headers: { authorization: `Bearer ${login.token}` },
      })
    ).text();
    assert.ok(!statusText.includes(secretKey));
    const statusJson = JSON.parse(statusText);
    assert.equal(statusJson.integrations.activeStorageBackend, "supabase");
    assert.equal(statusJson.integrations.supabase.configured, true);
    assert.equal(statusJson.integrations.googleSheets.outbox.pending, 1);

    const verifyJson = await (
      await fetch(`${srv.baseUrl}/api/admin/integrations/supabase/verify`, {
        method: "POST",
        headers: { authorization: `Bearer ${login.token}` },
      })
    ).json();
    assert.equal(verifyJson.matchesExpectedCatalog, true);
    assert.equal(verifyJson.checks.divisionsCount, 15);
    assert.equal(verifyJson.checks.productsTotal, 429);
    assert.equal(verifyJson.checks.liveMissingPrice, 0);
  } finally {
    await srv.close();
    db.close();
  }
});

test("Supabase outbox and notification repositories map cleanly to 001_schema.sql columns", async () => {
  const seen = [];
  const client = createSupabaseClient({
    url: "https://example.supabase.co",
    serviceRoleKey: "test-key",
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      seen.push({ method: init.method, path: parsed.pathname, body });
      if (init.method === "GET") {
        return jsonResponse([{ id: 1, attempts: 0, max_attempts: 5, status: "pending" }]);
      }
      return jsonResponse([{ id: 1, ...(body || {}) }]);
    },
  });

  const outbox = createSupabaseOutboxRepository(client);
  const pending = await outbox.fetchPendingEvents("2026-12-19T13:30:00.000Z", 10);
  assert.equal(pending.length, 1);
  await outbox.markSynced(1, "2026-12-19T13:31:00.000Z", "inserted");
  const syncedPatch = seen.find((s) => s.method === "PATCH" && s.path === "/rest/v1/sheets_sync_outbox");
  assert.equal("outcome" in syncedPatch.body, false);

  const notif = createSupabaseNotificationRepository(client);
  await notif.insertLog({
    channel: "whatsapp",
    event_type: "new_order",
    reference_id: "KY-ORD-20261219-ABC123",
    recipient: "+919876543210",
    template_name: "kyorp_new_order_admin",
    status: "queued",
  });
  await notif.updateLogByProviderMessageId("wamid.123", { status: "delivered" });
  assert.ok(seen.some((s) => s.method === "POST" && s.path === "/rest/v1/notification_logs"));
  assert.ok(seen.some((s) => s.method === "PATCH" && s.path === "/rest/v1/notification_logs"));
});
