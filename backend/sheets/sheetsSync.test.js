import test from "node:test";
import assert from "node:assert/strict";
import {
  SHEET_HEADERS,
  SHEET_TABS,
  buildSyncEnvelope,
  escapeSheetCell,
  mapOrderToRow,
} from "./schema.js";
import {
  computeNextRetryIso,
  createSheetsSyncWorker,
  signWebhookPayload,
  verifyWebhookSignature,
} from "./sheetsSyncWorker.js";

function makeOutboxRepo(seedEvents = []) {
  const events = new Map(seedEvents.map((e) => [e.id, { ...e }]));
  return {
    events,
    async fetchPendingEvents(_nowIso, limit) {
      return [...events.values()]
        .filter((e) => e.status === "pending" || e.status === "failed")
        .slice(0, limit);
    },
    async markProcessing(id, attempts) {
      const e = events.get(id);
      events.set(id, { ...e, status: "processing", attempts });
    },
    async markSynced(id, syncedAt, outcome) {
      const e = events.get(id);
      events.set(id, { ...e, status: "synced", synced_at: syncedAt, outcome, last_error: null });
    },
    async markFailed(id, message, nextRetryAt, attempts) {
      const e = events.get(id);
      events.set(id, {
        ...e,
        status: "failed",
        attempts,
        last_error: message,
        next_retry_at: nextRetryAt,
      });
    },
    async resetForReplay(eventId, nowIso) {
      for (const e of events.values()) {
        if (e.event_id === eventId) {
          const reset = { ...e, status: "pending", attempts: 0, next_retry_at: nowIso, last_error: null };
          events.set(e.id, reset);
          return reset;
        }
      }
      return null;
    },
  };
}

const SECRET = "kyorp-test-shared-secret-32chars-minimum";

test("schema defines all 6 tabs and neutralizes formula injection cleanly", () => {
  assert.equal(Object.keys(SHEET_TABS).length, 6);
  for (const tabName of Object.values(SHEET_TABS)) {
    assert.ok(Array.isArray(SHEET_HEADERS[tabName]) && SHEET_HEADERS[tabName].length >= 4);
  }

  assert.equal(escapeSheetCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(escapeSheetCell("+91 98765"), "'+91 98765");
  assert.equal(escapeSheetCell("@cmd"), "'@cmd");
  assert.equal(escapeSheetCell(1099), 1099);

  const row = mapOrderToRow({
    referenceId: "KY-ORD-20261219-ABC123",
    createdAt: "2026-12-19T00:00:00.000Z",
    status: "confirmed",
    customerName: "=HYPERLINK(\"bad\")",
    customerEmail: "test@kyorp.test",
    customerPhone: "+91 98765 00000",
    shippingAddress: "Jaipur",
    subtotalINR: 949,
    shippingINR: 150,
    totalINR: 1099,
    items: [{ sku: "076", name: "DERMALOCK™ Cream", quantity: 1, unitPriceINR: 949, lineTotalINR: 949 }],
  });
  assert.equal(row.length, SHEET_HEADERS.Orders.length);
  assert.equal(row[3], "'=HYPERLINK(\"bad\")");
  assert.equal(row[5], "'+91 98765 00000");
  assert.equal(row[11], 1099);
});

test("HMAC-SHA256 signing verifies valid timestamps and rejects tampering or stale replays", () => {
  const body = JSON.stringify({ eventId: "ev-1", referenceId: "KY-ORD-20261219-ABC123" });
  const nowMs = Date.UTC(2026, 11, 19, 6, 0, 0);
  const ts = String(Math.floor(nowMs / 1000));
  const sig = signWebhookPayload(body, ts, SECRET);

  assert.equal(verifyWebhookSignature(body, ts, sig, SECRET, { nowMs }), true);
  assert.equal(verifyWebhookSignature(body + "x", ts, sig, SECRET, { nowMs }), false);
  assert.equal(verifyWebhookSignature(body, String(Number(ts) - 400), sig, SECRET, { nowMs }), false);
  assert.throws(() => signWebhookPayload(body, ts, "short"));
});

test("sheetsSyncWorker handles fresh sync, idempotent duplicates, retries, dead letters, and replay", async () => {
  const repo = makeOutboxRepo([
    {
      id: 1,
      event_id: "ev-order-1",
      entity_type: "order",
      reference_id: "KY-ORD-20261219-AAA111",
      status: "pending",
      attempts: 0,
      max_attempts: 2,
      payload_json: {
        referenceId: "KY-ORD-20261219-AAA111",
        createdAt: "2026-12-19T00:00:00.000Z",
        status: "pending",
        customerName: "Ananya",
        customerEmail: "ananya@kyorp.test",
        customerPhone: "+91 98765 11111",
        shippingAddress: "Delhi",
        subtotalINR: 2699,
        shippingINR: 0,
        totalINR: 2699,
        items: [{ sku: "001", name: "Saffron Serum", quantity: 1, unitPriceINR: 2699, lineTotalINR: 2699 }],
      },
    },
    {
      id: 2,
      event_id: "ev-order-dup",
      entity_type: "order",
      reference_id: "KY-ORD-20261219-DUP222",
      status: "pending",
      attempts: 0,
      max_attempts: 2,
      payload_json: {
        referenceId: "KY-ORD-20261219-DUP222",
        createdAt: "2026-12-19T00:00:00.000Z",
        status: "pending",
        customerName: "Dup",
        customerEmail: "dup@kyorp.test",
        customerPhone: "+91 98765 22222",
        shippingAddress: "Mumbai",
        subtotalINR: 949,
        shippingINR: 150,
        totalINR: 1099,
        items: [{ sku: "076", name: "DERMALOCK", quantity: 1, unitPriceINR: 949, lineTotalINR: 949 }],
      },
    },
    {
      id: 3,
      event_id: "ev-fail-1",
      entity_type: "contact",
      reference_id: "KY-MSG-20261219-FAIL33",
      status: "pending",
      attempts: 0,
      max_attempts: 2,
      payload_json: {
        referenceId: "KY-MSG-20261219-FAIL33",
        createdAt: "2026-12-19T00:00:00.000Z",
        status: "new",
        name: "Retry Tester",
        email: "retry@kyorp.test",
        phone: "+91 98765 33333",
        topic: "general",
        message: "Testing retry backoff",
      },
    },
  ]);

  let failToggle = true;
  const fetchImpl = async (_url, init) => {
    const wrapper = JSON.parse(init.body);
    assert.equal(verifyWebhookSignature(wrapper._body, wrapper._ts, wrapper._sig, SECRET), true);
    const ev = JSON.parse(wrapper._body);
    if (ev.eventId === "ev-order-1") {
      return new Response(JSON.stringify({ ok: true, status: "inserted" }), { status: 200 });
    }
    if (ev.eventId === "ev-order-dup") {
      return new Response(JSON.stringify({ ok: true, status: "duplicate" }), { status: 200 });
    }
    if (ev.eventId === "ev-fail-1" && failToggle) {
      return new Response(JSON.stringify({ ok: false, error: "Temporary quota error" }), { status: 503 });
    }
    return new Response(JSON.stringify({ ok: true, status: "inserted" }), { status: 200 });
  };

  const worker = createSheetsSyncWorker({
    webhookUrl: "https://script.google.com/macros/s/test/exec",
    sharedSecret: SECRET,
    repository: repo,
    fetchImpl,
  });

  const run1 = await worker.drainOnce();
  assert.equal(run1.synced, 2);
  assert.equal(run1.retryScheduled, 1);
  assert.equal(repo.events.get(2).outcome, "duplicate");

  // Second failure hits max_attempts -> dead_letter
  const run2 = await worker.drainOnce();
  assert.equal(run2.deadLetter, 1);
  assert.equal(repo.events.get(3).next_retry_at, null);

  // Manual replay after transient outage clears
  failToggle = false;
  const replayed = await worker.replayEvent("ev-fail-1");
  assert.equal(replayed.status, "synced");
  assert.equal(repo.events.get(3).status, "synced");

  // Backoff strictly grows
  const r1 = Date.parse(computeNextRetryIso(1, { nowMs: 0, jitterMs: 0 }));
  const r2 = Date.parse(computeNextRetryIso(2, { nowMs: 0, jitterMs: 0 }));
  assert.ok(r2 > r1);

  // Order status envelope sends null rows for in-place status update
  const statusEnv = buildSyncEnvelope({
    eventId: "ev-status-1",
    entityType: "order_status",
    referenceId: "KY-ORD-20261219-AAA111",
    payload: { status: "confirmed" },
  });
  assert.equal(statusEnv.rows, null);
  assert.equal(statusEnv.status, "confirmed");
});

test("sheetsSyncWorker enforces HTTPS, handles timeouts, verifies pingWebhook, and maps all 5 entity envelopes", async () => {
  const repo = makeOutboxRepo();

  assert.throws(
    () =>
      createSheetsSyncWorker({
        webhookUrl: "http://example.com/exec",
        sharedSecret: SECRET,
        repository: repo,
        fetchImpl: async () => new Response("{}"),
      }),
    /HTTPS/,
  );

  // pingWebhook sends valid HMAC envelope and returns tab counts
  const pingWorker = createSheetsSyncWorker({
    webhookUrl: "https://script.google.com/macros/s/test/exec",
    sharedSecret: SECRET,
    repository: repo,
    fetchImpl: async (_url, init) => {
      const wrapper = JSON.parse(init.body);
      assert.equal(verifyWebhookSignature(wrapper._body, wrapper._ts, wrapper._sig, SECRET), true);
      const env = JSON.parse(wrapper._body);
      assert.equal(env.entityType, "ping");
      return new Response(
        JSON.stringify({
          ok: true,
          status: "pong",
          allTabsPresent: true,
          tabs: { Orders: 2, Order_Items: 5, Institutional_Enquiries: 1, Contact_Messages: 0, Newsletter: 3, Sync_Audit: 6 },
        }),
        { status: 200 },
      );
    },
  });

  const pingReport = await pingWorker.pingWebhook();
  assert.equal(pingReport.verified, true);
  assert.equal(pingReport.allTabsPresent, true);
  assert.equal(pingReport.tabs.Orders, 2);

  // AbortController timeout produces clean error message
  const slowWorker = createSheetsSyncWorker({
    webhookUrl: "https://script.google.com/macros/s/test/exec",
    sharedSecret: SECRET,
    repository: repo,
    timeoutMs: 100,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      }),
  });
  await assert.rejects(() => slowWorker.pingWebhook(), /timed out/i);

  // Exact column counts across all sheet tabs
  const orderEnv = buildSyncEnvelope({
    eventId: "e1",
    entityType: "order",
    referenceId: "KY-ORD-20261219-ABC123",
    payload: {
      referenceId: "KY-ORD-20261219-ABC123",
      createdAt: "2026-12-19T00:00:00.000Z",
      status: "pending",
      customer: { name: "Riya", email: "riya@example.com", phone: "+91 98200 12345", address: "Mumbai", notes: "Leave at desk" },
      currencyPreference: "USD",
      subtotalINR: 1999,
      shippingINR: 0,
      totalINR: 1999,
      items: [{ sku: "001", name: "Saffron Serum", quantity: 1, unitPriceINR: 1999, lineTotalINR: 1999 }],
    },
  });
  assert.equal(orderEnv.rows[0].length, SHEET_HEADERS.Orders.length);
  assert.equal(orderEnv.itemRows[0].length, SHEET_HEADERS.Order_Items.length);
  assert.equal(orderEnv.rows[0][6], "Mumbai");
  assert.equal(orderEnv.rows[0][13], "Leave at desk");

  const instEnv = buildSyncEnvelope({
    eventId: "e2",
    entityType: "institutional",
    referenceId: "KY-INST-20261219-ABC123",
    payload: {
      referenceId: "KY-INST-20261219-ABC123",
      createdAt: "2026-12-19T00:00:00.000Z",
      status: "new",
      organisationName: "Taj",
      organisationType: "hospitality",
      contactPerson: "Vikram",
      email: "vikram@example.com",
      phone: "+91 22 6665 3366",
      monthlyVolume: "1000",
      requirements: "Bulk kits",
    },
  });
  assert.equal(instEnv.rows[0].length, SHEET_HEADERS.Institutional_Enquiries.length);

  const contactEnv = buildSyncEnvelope({
    eventId: "e3",
    entityType: "contact",
    referenceId: "KY-MSG-20261219-ABC123",
    payload: {
      referenceId: "KY-MSG-20261219-ABC123",
      createdAt: "2026-12-19T00:00:00.000Z",
      status: "new",
      name: "Meera",
      email: "meera@example.com",
      phone: "",
      topic: "clinical",
      message: "Hello",
    },
  });
  assert.equal(contactEnv.rows[0].length, SHEET_HEADERS.Contact_Messages.length);

  const subEnv = buildSyncEnvelope({
    eventId: "e4",
    entityType: "newsletter",
    referenceId: "KY-SUB-20261219-ABC123",
    payload: {
      referenceId: "KY-SUB-20261219-ABC123",
      email: "reader@example.com",
      status: "active",
      createdAt: "2026-12-19T00:00:00.000Z",
    },
  });
  assert.equal(subEnv.rows[0].length, SHEET_HEADERS.Newsletter.length);
});
