import crypto from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createApiRouter } from "./api.js";

async function startTestApp() {
  const app = express();
  const { router, db } = createApiRouter({ dbPath: ":memory:" });
  app.use("/api", router);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    db,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}

test("health and catalog endpoints return all 15 divisions and 429 SKUs", async () => {
  const ctx = await startTestApp();
  try {
    const health = await fetch(`${ctx.baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.catalogCount, 429);

    const divs = await fetch(`${ctx.baseUrl}/api/catalog/divisions`).then((r) => r.json());
    assert.equal(divs.divisions.length, 15);

    const prods = await fetch(`${ctx.baseUrl}/api/catalog/products?division=skin-science&limit=100`).then((r) =>
      r.json(),
    );
    assert.equal(prods.total, 76);
    assert.equal(prods.products.length, 76);

    const badSku = await fetch(`${ctx.baseUrl}/api/catalog/products/abc`);
    assert.equal(badSku.status, 400);

    const missingSku = await fetch(`${ctx.baseUrl}/api/catalog/products/999`);
    assert.equal(missingSku.status, 404);
  } finally {
    await ctx.close();
  }
});

test("POST /api/orders enforces server-authoritative pricing, rejects dev SKUs, and guards self-lookup by email", async () => {
  const ctx = await startTestApp();
  try {
    // Attempt to tamper with price (ignored) and check SKU 076 authoritative INR pricing
    const sku076 = await fetch(`${ctx.baseUrl}/api/catalog/products/076`).then((r) => r.json());
    const createRes = await fetch(`${ctx.baseUrl}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: {
          name: "Riya Sharma",
          phone: "+91 98200 12345",
          email: "riya@example.com",
          address: "12 Marine Drive, Mumbai 400001",
        },
        currencyPreference: "USD",
        items: [{ sku: "076", quantity: 2, unitPriceINR: 1, lineTotalINR: 2 }],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.mode, "server_saved");
    assert.match(created.data.referenceId, /^KY-ORD-/);
    assert.equal(created.data.items[0].unitPriceINR, sku076.product.priceINR);
    const expectedSubtotal = sku076.product.priceINR * 2;
    const expectedShipping = expectedSubtotal >= 1999 ? 0 : 150;
    assert.equal(created.data.subtotalINR, expectedSubtotal);
    assert.equal(created.data.shippingINR, expectedShipping);
    assert.equal(created.data.totalINR, expectedSubtotal + expectedShipping);

    // Self-lookup with wrong email must NOT leak order
    const wrongEmail = await fetch(
      `${ctx.baseUrl}/api/orders/${created.data.referenceId}?email=other@example.com`,
    );
    assert.equal(wrongEmail.status, 404);

    // Self-lookup with matching email succeeds (case-insensitive)
    const rightEmail = await fetch(
      `${ctx.baseUrl}/api/orders/${created.data.referenceId}?email=RIYA@example.com`,
    );
    assert.equal(rightEmail.status, 200);
    const found = await rightEmail.json();
    assert.equal(found.data.referenceId, created.data.referenceId);

    // Development SKU must be rejected (find a dev SKU)
    const devProd = await fetch(`${ctx.baseUrl}/api/catalog/products?division=pharma-otc&limit=1`).then((r) =>
      r.json(),
    );
    if (devProd.products[0]) {
      const devOrder = await fetch(`${ctx.baseUrl}/api/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer: {
            name: "Riya Sharma",
            phone: "+91 98200 12345",
            email: "riya@example.com",
            address: "12 Marine Drive, Mumbai 400001",
          },
          items: [{ sku: devProd.products[0].sku, quantity: 1 }],
        }),
      });
      assert.equal(devOrder.status, 400);
    }
  } finally {
    await ctx.close();
  }
});

test("enquiries and newsletter persist and validate inputs", async () => {
  const ctx = await startTestApp();
  try {
    const instRes = await fetch(`${ctx.baseUrl}/api/enquiries/institutional`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organisationName: "Taj Heritage Hotels",
        organisationType: "hospitality",
        contactPerson: "Vikram Singh",
        email: "procurement@example.com",
        phone: "+91 22 6665 3366",
        monthlyVolume: "2500 units",
        requirements: "Saffron amenities kit for 120 suites.",
      }),
    });
    assert.equal(instRes.status, 201);
    const inst = await instRes.json();
    assert.match(inst.data.referenceId, /^KY-INST-/);

    const contactRes = await fetch(`${ctx.baseUrl}/api/enquiries/contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Meera Nair",
        email: "meera@example.com",
        phone: "",
        topic: "clinical",
        message: "Interested in clinical barrier tolerance dossiers.",
      }),
    });
    assert.equal(contactRes.status, 201);
    const contact = await contactRes.json();
    assert.match(contact.data.referenceId, /^KY-MSG-/);

    const nl1 = await fetch(`${ctx.baseUrl}/api/newsletter`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "reader@example.com" }),
    });
    assert.equal(nl1.status, 201);
    // Duplicate subscription is idempotent
    const nl2 = await fetch(`${ctx.baseUrl}/api/newsletter`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "READER@example.com" }),
    });
    assert.equal(nl2.status, 201);

    const badNl = await fetch(`${ctx.baseUrl}/api/newsletter`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "not-an-email" }),
    });
    assert.equal(badNl.status, 400);
  } finally {
    await ctx.close();
  }
});

test("auth claim, login, Bearer protection, status updates, and logout revocation work end-to-end", async () => {
  const prevPass = process.env.ADMIN_PASSCODE;
  delete process.env.ADMIN_PASSCODE;
  const ctx = await startTestApp();
  try {
    // Initially unclaimed
    const status0 = await fetch(`${ctx.baseUrl}/api/auth/status`).then((r) => r.json());
    assert.equal(status0.claimAllowed, true);
    assert.equal(status0.authMode, "unclaimed");

    // Admin routes reject unauthenticated calls
    const unauth = await fetch(`${ctx.baseUrl}/api/admin/overview`);
    assert.equal(unauth.status, 401);

    // Claim admin once
    const claimRes = await fetch(`${ctx.baseUrl}/api/auth/admin/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "owner@kyorp.com", password: "StrongPassword123!" }),
    });
    assert.equal(claimRes.status, 201);
    const claim = await claimRes.json();
    assert.ok(claim.token);

    // Second claim must be blocked (locked once claimed)
    const claim2 = await fetch(`${ctx.baseUrl}/api/auth/admin/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "attacker@example.com", password: "AnotherStrongPassword!" }),
    });
    assert.equal(claim2.status, 409);

    // Wrong password rejected
    const badLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "owner@kyorp.com", password: "wrongpassword" }),
    });
    assert.equal(badLogin.status, 401);

    // Create an order and test protected admin overview + status update
    const order = await fetch(`${ctx.baseUrl}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: {
          name: "Kabir Rao",
          phone: "+91 98200 54321",
          email: "kabir@example.com",
          address: "24 C-Scheme, Jaipur 302001",
        },
        items: [{ sku: "001", quantity: 1 }],
      }),
    }).then((r) => r.json());

    const overview = await fetch(`${ctx.baseUrl}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${claim.token}` },
    }).then((r) => r.json());
    assert.equal(overview.metrics.orders, 1);
    assert.equal(overview.metrics.pendingOrders, 1);

    const patchBad = await fetch(
      `${ctx.baseUrl}/api/admin/orders/${order.data.referenceId}/status`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${claim.token}`,
        },
        body: JSON.stringify({ status: "bogus_status" }),
      },
    );
    assert.equal(patchBad.status, 400);

    const patchOk = await fetch(
      `${ctx.baseUrl}/api/admin/orders/${order.data.referenceId}/status`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${claim.token}`,
        },
        body: JSON.stringify({ status: "confirmed" }),
      },
    );
    assert.equal(patchOk.status, 200);

    // Logout revokes token
    const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${claim.token}` },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${ctx.baseUrl}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${claim.token}` },
    });
    assert.equal(afterLogout.status, 401);
  } finally {
    if (prevPass !== undefined) process.env.ADMIN_PASSCODE = prevPass;
    await ctx.close();
  }
});

test("admin product updates validate inputs and sync via live-summary endpoint", async () => {
  const prevPass = process.env.ADMIN_PASSCODE;
  process.env.ADMIN_PASSCODE = "TestEnvPasscode#2026";
  const ctx = await startTestApp();
  try {
    const unauth = await fetch(`${ctx.baseUrl}/api/admin/products/076`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ priceINR: 999 }),
    });
    assert.equal(unauth.status, 401);

    const login = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "TestEnvPasscode#2026" }),
    }).then((r) => r.json());
    assert.ok(login.token);

    const badPrice = await fetch(`${ctx.baseUrl}/api/admin/products/076`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${login.token}`,
      },
      body: JSON.stringify({ priceINR: -10, status: "live" }),
    });
    assert.equal(badPrice.status, 400);

    const patchRes = await fetch(`${ctx.baseUrl}/api/admin/products/076`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${login.token}`,
      },
      body: JSON.stringify({ priceINR: 1099, status: "live" }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.product.priceINR, 1099);

    const summary = await fetch(`${ctx.baseUrl}/api/catalog/live-summary`).then((r) => r.json());
    const item076 = summary.items.find((i) => i.sku === "076");
    assert.equal(item076?.priceINR, 1099);
    assert.equal(summary.items.length, 429);
  } finally {
    if (prevPass === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prevPass;
    await ctx.close();
  }
});

test("Part 3: exact shipping threshold (>= 1999), outbox enqueueing, integrations status, and fail-closed webhooks", async () => {
  const envKeys = [
    "ADMIN_PASSCODE",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_DB_URL",
    "GOOGLE_DRIVE_ROOT_FOLDER_ID",
    "GOOGLE_APPS_SCRIPT_WEBHOOK_URL",
    "GOOGLE_APPS_SCRIPT_SHARED_SECRET",
    "WHATSAPP_ACCESS_TOKEN",
    "WHATSAPP_PHONE_NUMBER_ID",
    "WHATSAPP_APP_SECRET",
    "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
    "WHATSAPP_ADMIN_NOTIFY_NUMBER",
  ];
  const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  for (const k of envKeys) delete process.env[k];
  process.env.ADMIN_PASSCODE = "Part3TestPass#2026";

  const ctx = await startTestApp();
  try {
    // 1. Admin auth required on all integration endpoints
    for (const ep of [
      "/api/admin/integrations/status",
      "/api/admin/integrations/drive/manifest",
      "/api/admin/integrations/notifications",
    ]) {
      const res = await fetch(`${ctx.baseUrl}${ep}`);
      assert.equal(res.status, 401, `${ep} must require admin auth`);
    }
    const unauthSync = await fetch(`${ctx.baseUrl}/api/admin/integrations/sheets/sync`, { method: "POST" });
    assert.equal(unauthSync.status, 401);

    // 2. Exact ₹1,999 shipping threshold grants free shipping
    ctx.db.prepare("UPDATE products SET price_inr = 1999, status = 'live' WHERE sku = '001'").run();
    const exactOrderRes = await fetch(`${ctx.baseUrl}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: {
          name: "Asha Mehta",
          phone: "+91 98200 11111",
          email: "asha@example.com",
          address: "5 Linking Road, Mumbai 400050",
        },
        items: [{ sku: "001", quantity: 1 }],
      }),
    });
    assert.equal(exactOrderRes.status, 201);
    const exactOrder = await exactOrderRes.json();
    assert.equal(exactOrder.data.subtotalINR, 1999);
    assert.equal(exactOrder.data.shippingINR, 0);
    assert.equal(exactOrder.data.totalINR, 1999);

    // Enqueue institutional, contact, newsletter, and status update events
    await fetch(`${ctx.baseUrl}/api/enquiries/institutional`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organisationName: "Oberoi Spa",
        organisationType: "hospitality",
        contactPerson: "Dev Patel",
        email: "dev@example.com",
        phone: "+91 22 6632 5757",
        monthlyVolume: "1000 units",
        requirements: "Turnkey bath line.",
      }),
    });
    await fetch(`${ctx.baseUrl}/api/enquiries/contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Neha Verma",
        email: "neha@example.com",
        phone: "",
        topic: "general",
        message: "Checking formulation lead times.",
      }),
    });
    await fetch(`${ctx.baseUrl}/api/newsletter`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "bulletin@example.com" }),
    });

    const login = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "Part3TestPass#2026" }),
    }).then((r) => r.json());
    assert.ok(login.token);

    const statusPatch = await fetch(
      `${ctx.baseUrl}/api/admin/orders/${exactOrder.data.referenceId}/status`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${login.token}`,
        },
        body: JSON.stringify({ status: "confirmed" }),
      },
    );
    assert.equal(statusPatch.status, 200);

    // Verify all 5 events reached integration_outbox
    const outboxRows = ctx.db.prepare("SELECT entity_type, status FROM integration_outbox ORDER BY id ASC").all();
    assert.deepEqual(
      outboxRows.map((r) => r.entity_type),
      ["order", "institutional", "contact", "newsletter", "order_status"],
    );
    assert.ok(outboxRows.every((r) => r.status === "pending"));

    // 3. Integrations status reflects unconfigured state honestly and includes real Drive manifest count
    const statusRes = await fetch(`${ctx.baseUrl}/api/admin/integrations/status`, {
      headers: { Authorization: `Bearer ${login.token}` },
    });
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    const rawJson = JSON.stringify(statusBody);
    assert.equal(rawJson.includes("Part3TestPass#2026"), false);
    assert.equal(statusBody.integrations.activeStorageBackend, "sqlite");
    assert.equal(statusBody.integrations.supabase.configured, false);
    assert.equal(statusBody.integrations.googleDrive.configured, false);
    assert.equal(statusBody.integrations.googleDrive.manifest?.totalUniqueMediaFiles, 337);
    assert.equal(statusBody.integrations.googleSheets.configured, false);
    assert.equal(statusBody.integrations.googleSheets.outbox.pending, 5);
    assert.equal(statusBody.integrations.whatsapp.configured, false);
    assert.equal(statusBody.integrations.whatsapp.webhookConfigured, false);

    // Drive manifest & notifications endpoints respond cleanly
    const manifestRes = await fetch(`${ctx.baseUrl}/api/admin/integrations/drive/manifest`, {
      headers: { Authorization: `Bearer ${login.token}` },
    });
    assert.equal(manifestRes.status, 200);
    const manifestBody = await manifestRes.json();
    assert.equal(manifestBody.manifest.summary.totalUniqueMediaFiles, 337);

    const notifRes = await fetch(`${ctx.baseUrl}/api/admin/integrations/notifications`, {
      headers: { Authorization: `Bearer ${login.token}` },
    });
    assert.equal(notifRes.status, 200);
    const notifBody = await notifRes.json();
    assert.ok(Array.isArray(notifBody.notifications));

    // 4. Sheets sync returns honest 503 when unconfigured
    const syncRes = await fetch(`${ctx.baseUrl}/api/admin/integrations/sheets/sync`, {
      method: "POST",
      headers: { Authorization: `Bearer ${login.token}` },
    });
    assert.equal(syncRes.status, 503);
    const syncBody = await syncRes.json();
    assert.equal(syncBody.code, "SHEETS_UNCONFIGURED");

    // 5. WhatsApp webhooks fail closed (503 when unset)
    const waGetUnset = await fetch(
      `${ctx.baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test&hub.challenge=12345`,
    );
    assert.equal(waGetUnset.status, 503);
    const waPostUnset = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entry: [] }),
    });
    assert.equal(waPostUnset.status, 503);

    // 6. WhatsApp webhooks validate token & HMAC signature when configured
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "kyorp-verify-token-secret";
    process.env.WHATSAPP_APP_SECRET = "kyorp-app-secret-value";

    const waGetBad = await fetch(
      `${ctx.baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345`,
    );
    assert.equal(waGetBad.status, 403);

    const waGetOk = await fetch(
      `${ctx.baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=kyorp-verify-token-secret&hub.challenge=98765`,
    );
    assert.equal(waGetOk.status, 200);
    assert.equal(await waGetOk.text(), "98765");

    const webhookPayload = JSON.stringify({ entry: [] });
    const waPostBad = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Hub-Signature-256": "sha256=" + "0".repeat(64),
      },
      body: webhookPayload,
    });
    assert.equal(waPostBad.status, 403);

    const goodSig =
      "sha256=" +
      crypto.createHmac("sha256", process.env.WHATSAPP_APP_SECRET).update(webhookPayload).digest("hex");
    const waPostOk = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Hub-Signature-256": goodSig,
      },
      body: webhookPayload,
    });
    assert.equal(waPostOk.status, 200);
  } finally {
    for (const k of envKeys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await ctx.close();
  }
});

test("Step 2: Google Sheets live outbox list, HMAC verify, 5-entity sync drain, and replay endpoints", async () => {
  const secret = "kyorp-sheets-live-test-secret-32chars";
  const env = {
    ADMIN_PASSCODE: "SheetsTestPass#2026",
    GOOGLE_APPS_SCRIPT_WEBHOOK_URL: "https://script.google.com/macros/s/test-live/exec",
    GOOGLE_APPS_SCRIPT_SHARED_SECRET: secret,
  };

  let failContactOnce = true;
  const received = [];

  const mockSheetsFetch = async (_url, init) => {
    const wrapper = JSON.parse(init.body);
    const ev = JSON.parse(wrapper._body);
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(`${wrapper._ts}.${wrapper._body}`, "utf8")
      .digest("hex");
    assert.equal(wrapper._sig, expectedSig, "Signature must match Apps Script HMAC-SHA256 format");

    if (ev.entityType === "ping") {
      return new Response(
        JSON.stringify({
          ok: true,
          status: "pong",
          allTabsPresent: true,
          tabs: {
            Orders: 0,
            Order_Items: 0,
            Institutional_Enquiries: 0,
            Contact_Messages: 0,
            Newsletter: 0,
            Sync_Audit: 0,
          },
        }),
        { status: 200 },
      );
    }

    if (ev.entityType === "contact" && failContactOnce) {
      failContactOnce = false;
      return new Response(JSON.stringify({ ok: false, error: "Temporary quota error" }), { status: 503 });
    }

    received.push(ev);
    return new Response(JSON.stringify({ ok: true, status: "inserted", eventId: ev.eventId }), { status: 200 });
  };

  const app = express();
  const { router, db } = createApiRouter({ dbPath: ":memory:", env, sheetsFetchImpl: mockSheetsFetch });
  app.use("/api", router);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. All new admin endpoints require Bearer auth
    assert.equal((await fetch(`${baseUrl}/api/admin/integrations/sheets/outbox`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/admin/integrations/sheets/verify`, { method: "POST" })).status, 401);
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/integrations/sheets/replay/ev-1234`, { method: "POST" })).status,
      401,
    );

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: env.ADMIN_PASSCODE }),
    }).then((r) => r.json());
    const authHeaders = { Authorization: `Bearer ${login.token}` };

    // 2. Verify webhook ping returns tab counts cleanly
    const verifyRes = await fetch(`${baseUrl}/api/admin/integrations/sheets/verify`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = await verifyRes.json();
    assert.equal(verifyBody.verified, true);
    assert.equal(verifyBody.allTabsPresent, true);
    assert.equal(Object.keys(verifyBody.tabs).length, 6);

    // 3. Create order, institutional, contact, newsletter, and order_status events
    const order = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: {
          name: "Priya Kapoor",
          phone: "+91 98200 44444",
          email: "priya@example.com",
          address: "10 Park Street, Kolkata 700016",
          notes: "Call on arrival",
        },
        items: [{ sku: "001", quantity: 1 }],
      }),
    }).then((r) => r.json());

    await fetch(`${baseUrl}/api/enquiries/institutional`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organisationName: "ITC Wellness",
        organisationType: "hospitality",
        contactPerson: "Arjun Rao",
        email: "arjun@example.com",
        phone: "+91 33 2288 9393",
        monthlyVolume: "500 units",
        requirements: "Spa amenities.",
      }),
    });
    await fetch(`${baseUrl}/api/enquiries/contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Sana Ali",
        email: "sana@example.com",
        phone: "+91 98200 55555",
        topic: "general",
        message: "Formula enquiry",
      }),
    });
    await fetch(`${baseUrl}/api/newsletter`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "sheets@example.com" }),
    });
    await fetch(`${baseUrl}/api/admin/orders/${order.data.referenceId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ status: "confirmed" }),
    });

    // 4. Drain outbox: 4 succeed, 1 contact retries
    const syncRes = await fetch(`${baseUrl}/api/admin/integrations/sheets/sync`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(syncRes.status, 200);
    const syncBody = await syncRes.json();
    assert.equal(syncBody.result.processed, 5);
    assert.equal(syncBody.result.synced, 4);
    assert.equal(syncBody.result.retryScheduled, 1);

    // Check order envelope row completeness
    const orderEvent = received.find((e) => e.entityType === "order");
    assert.equal(orderEvent.rows[0].length, 15);
    assert.equal(orderEvent.itemRows.length, 1);
    assert.equal(orderEvent.itemRows[0].length, 9);
    assert.equal(orderEvent.rows[0][6], "10 Park Street, Kolkata 700016");
    assert.equal(orderEvent.rows[0][13], "Call on arrival");

    // 5. Outbox list returns safe metadata only (no secret or raw customer email)
    const outboxRes = await fetch(`${baseUrl}/api/admin/integrations/sheets/outbox`, { headers: authHeaders });
    assert.equal(outboxRes.status, 200);
    const outboxBody = await outboxRes.json();
    assert.equal(outboxBody.events.length, 5);
    assert.equal(JSON.stringify(outboxBody).includes(secret), false);
    assert.equal(JSON.stringify(outboxBody).includes("priya@example.com"), false);

    // 6. Replay failed contact event succeeds and unknown event returns 404
    const failedEv = outboxBody.events.find((e) => e.entityType === "contact");
    assert.equal(failedEv.status, "failed");

    const missingReplay = await fetch(`${baseUrl}/api/admin/integrations/sheets/replay/nonexistent-event-id`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(missingReplay.status, 404);

    const replayRes = await fetch(`${baseUrl}/api/admin/integrations/sheets/replay/${failedEv.eventId}`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(replayRes.status, 200);
    const replayBody = await replayRes.json();
    assert.equal(replayBody.result.status, "synced");
    assert.equal(received.find((e) => e.entityType === "contact")?.rows[0].length, 8);
  } finally {
    await new Promise((resolve) => server.close(() => { db.close(); resolve(); }));
  }
});

test("Step 3: Google Drive unmapped review, seed preview, partial credentials honesty, and verify endpoint", async () => {
  // 1. Partial config (only root folder ID, no token) stays honestly unconfigured
  const partialEnv = {
    ADMIN_PASSCODE: "DrivePartialPass#2026",
    GOOGLE_DRIVE_ROOT_FOLDER_ID: "root_folder_123",
  };
  const appPartial = express();
  const partialCtx = createApiRouter({ dbPath: ":memory:", env: partialEnv });
  appPartial.use("/api", partialCtx.router);
  const partialSrv = await new Promise((resolve) => {
    const s = appPartial.listen(0, "127.0.0.1", () => resolve(s));
  });
  const partialBase = `http://127.0.0.1:${partialSrv.address().port}`;
  try {
    assert.equal((await fetch(`${partialBase}/api/admin/integrations/drive/unmapped`)).status, 401);
    assert.equal((await fetch(`${partialBase}/api/admin/integrations/drive/seed-preview`)).status, 401);
    assert.equal((await fetch(`${partialBase}/api/admin/integrations/drive/verify`, { method: "POST" })).status, 401);

    const login = await fetch(`${partialBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: partialEnv.ADMIN_PASSCODE }),
    }).then((r) => r.json());
    const authHeaders = { Authorization: `Bearer ${login.token}` };

    const status = await (await fetch(`${partialBase}/api/admin/integrations/status`, { headers: authHeaders })).json();
    assert.equal(status.integrations.googleDrive.configured, false);
    assert.equal(status.integrations.googleDrive.rootFolderConfigured, true);
    assert.equal(status.integrations.googleDrive.tokenConfigured, false);

    const verifyFail = await fetch(`${partialBase}/api/admin/integrations/drive/verify`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(verifyFail.status, 503);
    assert.equal((await verifyFail.json()).code, "DRIVE_UNCONFIGURED");

    // Unmapped review returns real 158 count + SKU 167 suggestion
    const reviewRes = await fetch(`${partialBase}/api/admin/integrations/drive/unmapped?category=named`, {
      headers: authHeaders,
    });
    assert.equal(reviewRes.status, 200);
    const review = await reviewRes.json();
    assert.equal(review.counts.total, 158);
    assert.equal(review.total, review.counts.named);
    assert.ok(review.suggestions.some((s) => s.sku === "167"));

    // Seed preview returns honest 0 uploaded / 337 pending SQL state
    const seedRes = await fetch(`${partialBase}/api/admin/integrations/drive/seed-preview`, { headers: authHeaders });
    assert.equal(seedRes.status, 200);
    const seed = await seedRes.json();
    assert.equal(seed.uploadedCount, 0);
    assert.equal(seed.pendingCount, 337);
    assert.equal(seed.readyToImport, false);
    assert.ok(seed.sql.includes("BEGIN;") && seed.sql.includes("COMMIT;"));
  } finally {
    await new Promise((resolve) => partialSrv.close(() => { partialCtx.db.close(); resolve(); }));
  }

  // 2. Full config verifies root folder through mocked Drive API without leaking token
  const driveSecretToken = "ya29.fake-drive-access-token-secret";
  const fullEnv = {
    ADMIN_PASSCODE: "DriveFullPass#2026",
    GOOGLE_DRIVE_ROOT_FOLDER_ID: "root_folder_ok",
    GOOGLE_DRIVE_ACCESS_TOKEN: driveSecretToken,
  };
  const mockDriveFetch = async (url, init) => {
    assert.equal(init.headers.get("Authorization"), `Bearer ${driveSecretToken}`);
    const u = new URL(url);
    if (u.pathname.endsWith("/drive/v3/files/root_folder_ok")) {
      return new Response(
        JSON.stringify({
          id: "root_folder_ok",
          name: "KYORP_MEDIA",
          mimeType: "application/vnd.google-apps.folder",
          trashed: false,
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        files: [
          { id: "d1", name: "divisions", mimeType: "application/vnd.google-apps.folder" },
          { id: "d2", name: "brand-reels", mimeType: "application/vnd.google-apps.folder" },
          { id: "d3", name: "staging-unmapped", mimeType: "application/vnd.google-apps.folder" },
        ],
      }),
      { status: 200 },
    );
  };
  const appFull = express();
  const fullCtx = createApiRouter({ dbPath: ":memory:", env: fullEnv, driveFetchImpl: mockDriveFetch });
  appFull.use("/api", fullCtx.router);
  const fullSrv = await new Promise((resolve) => {
    const s = appFull.listen(0, "127.0.0.1", () => resolve(s));
  });
  const fullBase = `http://127.0.0.1:${fullSrv.address().port}`;
  try {
    const login = await fetch(`${fullBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: fullEnv.ADMIN_PASSCODE }),
    }).then((r) => r.json());
    const authHeaders = { Authorization: `Bearer ${login.token}` };

    const verifyRes = await fetch(`${fullBase}/api/admin/integrations/drive/verify`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(verifyRes.status, 200);
    const body = await verifyRes.json();
    assert.equal(body.verified, true);
    assert.equal(body.folderName, "KYORP_MEDIA");
    assert.deepEqual(body.subfolders, ["divisions", "brand-reels", "staging-unmapped"]);
    assert.equal(JSON.stringify(body).includes(driveSecretToken), false);
  } finally {
    await new Promise((resolve) => fullSrv.close(() => { fullCtx.db.close(); resolve(); }));
  }
});

test("Step 4: WhatsApp Business Cloud API templates, auth guards, outbound alerts, verify, test, and delivery webhook", async () => {
  // 1. Unconfigured / partial server stays honestly unconfigured
  const partialEnv = {
    ADMIN_PASSCODE: "WaPartialPass#2026",
    WHATSAPP_ADMIN_NOTIFY_NUMBER: "+91 98200 11111",
  };
  const appPartial = express();
  const partialCtx = createApiRouter({ dbPath: ":memory:", env: partialEnv });
  appPartial.use("/api", partialCtx.router);
  const partialSrv = await new Promise((resolve) => {
    const s = appPartial.listen(0, "127.0.0.1", () => resolve(s));
  });
  const partialBase = `http://127.0.0.1:${partialSrv.address().port}`;
  try {
    assert.equal((await fetch(`${partialBase}/api/admin/integrations/whatsapp/templates`)).status, 401);
    assert.equal((await fetch(`${partialBase}/api/admin/integrations/whatsapp/verify`, { method: "POST" })).status, 401);
    assert.equal((await fetch(`${partialBase}/api/admin/integrations/whatsapp/test`, { method: "POST" })).status, 401);

    const login = await fetch(`${partialBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: partialEnv.ADMIN_PASSCODE }),
    }).then((r) => r.json());
    const authHeaders = { Authorization: `Bearer ${login.token}` };

    const status = await (await fetch(`${partialBase}/api/admin/integrations/status`, { headers: authHeaders })).json();
    assert.equal(status.integrations.whatsapp.configured, false);
    assert.equal(status.integrations.whatsapp.adminNotifyConfigured, true);
    assert.equal(status.integrations.whatsapp.templateCount, 5);

    const verifyFail = await fetch(`${partialBase}/api/admin/integrations/whatsapp/verify`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(verifyFail.status, 503);
    assert.equal((await verifyFail.json()).code, "WHATSAPP_UNCONFIGURED");

    const testFail = await fetch(`${partialBase}/api/admin/integrations/whatsapp/test`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(testFail.status, 503);
    assert.equal((await testFail.json()).code, "WHATSAPP_UNCONFIGURED");

    // Templates endpoint returns all 5 UTILITY templates
    const tplRes = await fetch(`${partialBase}/api/admin/integrations/whatsapp/templates`, { headers: authHeaders });
    assert.equal(tplRes.status, 200);
    const tplBody = await tplRes.json();
    assert.equal(tplBody.templates.length, 5);
    assert.ok(tplBody.templates.every((t) => t.category === "UTILITY"));

    // Creating an order queues honestly as 'queued' (never fakes 'sent')
    await fetch(`${partialBase}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: {
          name: "Asha Mehta",
          phone: "9876543210",
          email: "asha@example.com",
          address: "5 Marine Drive, Mumbai 400002",
        },
        items: [{ sku: "001", quantity: 1 }],
      }),
    });
    const notifBody = await (
      await fetch(`${partialBase}/api/admin/integrations/notifications`, { headers: authHeaders })
    ).json();
    assert.equal(notifBody.notifications.length, 1);
    assert.equal(notifBody.notifications[0].status, "queued");
    assert.equal(notifBody.notifications[0].templateName, "kyorp_admin_new_order");
  } finally {
    await new Promise((resolve) => partialSrv.close(() => { partialCtx.db.close(); resolve(); }));
  }

  // 2. Full config dispatches all outbound alerts, verify, test, and updates status via HMAC webhook
  const waToken = "EAA-test-permanent-token-do-not-leak";
  const waAppSecret = "meta-webhook-app-secret-step4";
  const fullEnv = {
    ADMIN_PASSCODE: "WaFullPass#2026",
    WHATSAPP_ACCESS_TOKEN: waToken,
    WHATSAPP_PHONE_NUMBER_ID: "1122334455",
    WHATSAPP_BUSINESS_ACCOUNT_ID: "5544332211",
    WHATSAPP_APP_SECRET: waAppSecret,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: "kyorp-wa-verify-2026",
    WHATSAPP_ADMIN_NOTIFY_NUMBER: "+91 98200 11111",
  };
  const sentMessages = [];
  const mockWhatsAppFetch = async (url, init) => {
    assert.equal(init.headers.Authorization, `Bearer ${waToken}`);
    if (init.method === "GET") {
      return new Response(
        JSON.stringify({
          id: "1122334455",
          display_phone_number: "+91 98200 11111",
          verified_name: "KYORP Purity",
          quality_rating: "GREEN",
        }),
        { status: 200 },
      );
    }
    const payload = JSON.parse(init.body);
    sentMessages.push(payload);
    return new Response(
      JSON.stringify({ messages: [{ id: `wamid.LIVE_${sentMessages.length}` }] }),
      { status: 200 },
    );
  };

  const appFull = express();
  const fullCtx = createApiRouter({ dbPath: ":memory:", env: fullEnv, whatsAppFetchImpl: mockWhatsAppFetch });
  appFull.use("/api", fullCtx.router);
  const fullSrv = await new Promise((resolve) => {
    const s = appFull.listen(0, "127.0.0.1", () => resolve(s));
  });
  const fullBase = `http://127.0.0.1:${fullSrv.address().port}`;
  try {
    const login = await fetch(`${fullBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: fullEnv.ADMIN_PASSCODE }),
    }).then((r) => r.json());
    const authHeaders = { Authorization: `Bearer ${login.token}` };

    const verifyRes = await fetch(`${fullBase}/api/admin/integrations/whatsapp/verify`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = await verifyRes.json();
    assert.equal(verifyBody.verified, true);
    assert.equal(verifyBody.verifiedName, "KYORP Purity");
    assert.equal(JSON.stringify(verifyBody).includes(waToken), false);

    // Trigger order, institutional, contact, order confirmed, order dispatched
    const order = await fetch(`${fullBase}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: {
          name: "Kabir Sen",
          phone: "+91 98765 12345",
          email: "kabir@example.com",
          address: "22 Ballygunge, Kolkata 700019",
        },
        items: [{ sku: "001", quantity: 1 }],
      }),
    }).then((r) => r.json());

    const instRes = await fetch(`${fullBase}/api/enquiries/institutional`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organisationName: "Oberoi Spa",
        organisationType: "hospitality",
        contactPerson: "Devika Roy",
        email: "devika@example.com",
        phone: "+91 33 2249 2323",
        monthlyVolume: "200 units",
        requirements: "Amenity kits.",
      }),
    });
    assert.equal(instRes.status, 201);
    const contactRes = await fetch(`${fullBase}/api/enquiries/contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Neha Das",
        email: "neha@example.com",
        phone: "+91 98200 77777",
        topic: "general",
        message: "Ingredient query",
      }),
    });
    assert.equal(contactRes.status, 201);
    await fetch(`${fullBase}/api/admin/orders/${order.data.referenceId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ status: "confirmed" }),
    });
    await fetch(`${fullBase}/api/admin/orders/${order.data.referenceId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ status: "dispatched" }),
    });

    // Trigger manual admin test alert
    const testRes = await fetch(`${fullBase}/api/admin/integrations/whatsapp/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ reminderText: "Step 4 health check" }),
    });
    assert.equal(testRes.status, 200);
    const testBody = await testRes.json();
    assert.equal(testBody.result.mode, "sent");
    assert.equal(JSON.stringify(testBody).includes(waToken), false);

    assert.deepEqual(
      sentMessages.map((m) => m.template.name),
      [
        "kyorp_admin_new_order",
        "kyorp_admin_new_enquiry",
        "kyorp_admin_new_enquiry",
        "kyorp_order_confirmed",
        "kyorp_order_status_update",
        "kyorp_order_reminder",
      ],
    );

    // HMAC-signed Meta delivery webhook updates wamid.LIVE_4 to 'delivered'
    const whBody = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [{ id: "wamid.LIVE_4", status: "delivered", recipient_id: "919876512345" }],
              },
            },
          ],
        },
      ],
    });
    const sig = "sha256=" + crypto.createHmac("sha256", waAppSecret).update(whBody).digest("hex");
    const whRes = await fetch(`${fullBase}/api/webhooks/whatsapp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sig },
      body: whBody,
    });
    assert.equal(whRes.status, 200);
    assert.equal((await whRes.json()).processedCount, 1);

    const status = await (await fetch(`${fullBase}/api/admin/integrations/status`, { headers: authHeaders })).json();
    assert.equal(status.integrations.whatsapp.configured, true);
    assert.equal(status.integrations.whatsapp.businessAccountConfigured, true);
    assert.equal(status.integrations.whatsapp.webhookConfigured, true);
    assert.equal(status.integrations.whatsapp.notifications.sent, 5);
    assert.equal(status.integrations.whatsapp.notifications.delivered, 1);
  } finally {
    await new Promise((resolve) => fullSrv.close(() => { fullCtx.db.close(); resolve(); }));
  }
});

test("ALLOWED_ORIGINS enables exact-match CORS and preflight while rejecting unlisted origins", async () => {
  const app = express();
  const ctx = createApiRouter({
    dbPath: ":memory:",
    env: { ALLOWED_ORIGINS: "https://kyorp-store.netlify.app, https://www.kyorp.com/" },
  });
  app.use("/api", ctx.router);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const preflightOk = await fetch(`${baseUrl}/api/auth/status`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://kyorp-store.netlify.app",
        "Access-Control-Request-Method": "GET",
      },
    });
    assert.equal(preflightOk.status, 204);
    assert.equal(preflightOk.headers.get("access-control-allow-origin"), "https://kyorp-store.netlify.app");
    assert.equal(preflightOk.headers.get("vary"), "Origin");

    const getOk = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://www.kyorp.com" },
    });
    assert.equal(getOk.status, 200);
    assert.equal(getOk.headers.get("access-control-allow-origin"), "https://www.kyorp.com");

    const getDenied = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(getDenied.status, 200);
    assert.equal(getDenied.headers.get("access-control-allow-origin"), null);
  } finally {
    await new Promise((resolve) => server.close(() => { ctx.db.close(); resolve(); }));
  }
});
