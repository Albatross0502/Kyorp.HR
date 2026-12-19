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
