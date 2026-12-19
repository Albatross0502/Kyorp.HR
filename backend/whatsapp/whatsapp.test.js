import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  WHATSAPP_TEMPLATES,
  buildTemplateMessage,
  normalizeWhatsAppPhone,
} from "./templates.js";
import {
  createWhatsAppClient,
  extractStatusUpdates,
  verifyMetaSignature,
  verifyWebhookSubscription,
} from "./whatsappClient.js";
import { createNotificationService } from "./notificationService.js";

function makeLogRepo() {
  const logs = new Map();
  let seq = 1;
  return {
    logs,
    async insertLog(row) {
      const id = seq++;
      const rec = { id, ...row };
      logs.set(id, rec);
      return rec;
    },
    async updateLog(id, patch) {
      logs.set(id, { ...logs.get(id), ...patch });
    },
    async updateLogByProviderMessageId(msgId, patch) {
      for (const [id, row] of logs.entries()) {
        if (row.provider_message_id === msgId) {
          logs.set(id, { ...row, ...patch });
        }
      }
    },
  };
}

test("normalizeWhatsAppPhone normalizes Indian 10-digit and E.164 numbers and rejects invalid values", () => {
  assert.equal(normalizeWhatsAppPhone("98765 43210"), "919876543210");
  assert.equal(normalizeWhatsAppPhone("+91-98765-43210"), "919876543210");
  assert.equal(normalizeWhatsAppPhone("+44 7700 900123"), "447700900123");
  assert.throws(() => normalizeWhatsAppPhone("12345"), /Invalid WhatsApp phone/);
});

test("all 5 templates build valid Meta Cloud API payloads and reject wrong parameter counts", () => {
  assert.equal(Object.keys(WHATSAPP_TEMPLATES).length, 5);
  const msg = buildTemplateMessage({
    to: "+91 98765 43210",
    eventType: "order_confirmed",
    params: ["Ananya\nSharma", "KY-ORD-20261219-ABC123", "1099"],
  });
  assert.equal(msg.messaging_product, "whatsapp");
  assert.equal(msg.to, "919876543210");
  assert.equal(msg.template.name, "kyorp_order_confirmed");
  assert.equal(msg.template.components[0].parameters[0].text, "Ananya Sharma");

  assert.throws(() =>
    buildTemplateMessage({
      to: "9876543210",
      eventType: "order_confirmed",
      params: ["only-one"],
    }),
  );
});

test("webhook handshake verification, X-Hub-Signature-256 check, and status extraction work strictly", () => {
  const verify = verifyWebhookSubscription(
    {
      "hub.mode": "subscribe",
      "hub.verify_token": "kyorp-verify-token-999",
      "hub.challenge": "123456",
    },
    "kyorp-verify-token-999",
  );
  assert.deepEqual(verify, { verified: true, challenge: "123456" });

  const badVerify = verifyWebhookSubscription(
    { "hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "123456" },
    "kyorp-verify-token-999",
  );
  assert.equal(badVerify.verified, false);

  const rawBody = JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              statuses: [
                { id: "wamid.HBg123", status: "delivered", recipient_id: "919876543210", timestamp: "1766120000" },
              ],
            },
          },
        ],
      },
    ],
  });
  const appSecret = "meta-app-secret-test";
  const sig = "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  assert.equal(verifyMetaSignature(rawBody, sig, appSecret), true);
  assert.equal(verifyMetaSignature(rawBody + "!", sig, appSecret), false);

  const updates = extractStatusUpdates(JSON.parse(rawBody));
  assert.equal(updates.length, 1);
  assert.equal(updates[0].providerMessageId, "wamid.HBg123");
  assert.equal(updates[0].status, "delivered");
});

test("notificationService queues honestly when unconfigured and dispatches + updates delivery status when configured", async () => {
  // Unconfigured mode must NEVER fake 'sent'
  const repo1 = makeLogRepo();
  const unconfiguredClient = createWhatsAppClient({ fetchImpl: async () => new Response() });
  const svc1 = createNotificationService({
    whatsAppClient: unconfiguredClient,
    repository: repo1,
    adminNotifyNumber: "9876543210",
  });
  const qRes = await svc1.notifyNewOrder({
    referenceId: "KY-ORD-20261219-AAA111",
    customerName: "Riya",
    totalINR: 2699,
    items: [{ sku: "001", quantity: 1 }],
  });
  assert.equal(qRes.ok, false);
  assert.equal(qRes.mode, "queued_unconfigured");
  assert.equal(repo1.logs.get(qRes.logId).status, "queued");

  // Configured mode dispatches all events & processes delivery webhooks
  const repo2 = makeLogRepo();
  const sentUrls = [];
  const client = createWhatsAppClient({
    accessToken: "test-token",
    phoneNumberId: "123456789",
    fetchImpl: async (url) => {
      sentUrls.push(String(url));
      return new Response(
        JSON.stringify({ messages: [{ id: `wamid.MSG_${sentUrls.length}` }] }),
        { status: 200 },
      );
    },
  });
  const svc2 = createNotificationService({
    whatsAppClient: client,
    repository: repo2,
    adminNotifyNumber: "+91 98765 00000",
  });

  const r1 = await svc2.notifyOrderConfirmed({
    referenceId: "KY-ORD-20261219-AAA111",
    customerName: "Riya",
    customerPhone: "9876543210",
    totalINR: 2699,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.providerMessageId, "wamid.MSG_1");
  assert.ok(sentUrls[0].includes("graph.facebook.com/v21.0/123456789/messages"));

  await svc2.notifyNewEnquiry({
    referenceId: "KY-INST-20261219-BBB222",
    kind: "institutional",
    contactName: "Hotel Owner",
    organisationName: "Grand Heritage",
  });
  await svc2.notifyOrderStatusChanged({
    referenceId: "KY-ORD-20261219-AAA111",
    customerName: "Riya",
    customerPhone: "9876543210",
    status: "dispatched",
  });
  await svc2.notifyReminder({
    recipient: "9876543210",
    referenceId: "KY-ORD-20261219-AAA111",
    reminderText: "Dispatch pending review",
  });

  // Process Meta delivery webhook updating MSG_1 to 'read'
  const wh = await svc2.processDeliveryWebhook({
    entry: [{ changes: [{ value: { statuses: [{ id: "wamid.MSG_1", status: "read" }] } }] }],
  });
  assert.equal(wh.processedCount, 1);
  assert.equal(repo2.logs.get(r1.logId).status, "read");
});
