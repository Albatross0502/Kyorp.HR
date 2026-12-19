export const SHEET_TABS = Object.freeze({
  orders: "Orders",
  orderItems: "Order_Items",
  institutional: "Institutional_Enquiries",
  contact: "Contact_Messages",
  newsletter: "Newsletter",
  syncAudit: "Sync_Audit",
});

export const SHEET_HEADERS = Object.freeze({
  [SHEET_TABS.orders]: [
    "Order ID",
    "Order Date (UTC)",
    "Order Status",
    "Customer Name",
    "Email",
    "Phone",
    "Shipping Address",
    "Item Count",
    "SKUs",
    "Subtotal (INR)",
    "Shipping (INR)",
    "Total (INR)",
    "Currency Preference",
    "Notes",
    "Last Synced (UTC)",
  ],
  [SHEET_TABS.orderItems]: [
    "Line Key",
    "Order ID",
    "Order Date (UTC)",
    "SKU",
    "Product Name",
    "Quantity",
    "Unit Price (INR)",
    "Line Total (INR)",
    "Order Status",
  ],
  [SHEET_TABS.institutional]: [
    "Reference ID",
    "Date (UTC)",
    "Status",
    "Organisation Name",
    "Organisation Type",
    "Contact Person",
    "Email",
    "Phone",
    "Monthly Volume",
    "Requirements",
  ],
  [SHEET_TABS.contact]: [
    "Reference ID",
    "Date (UTC)",
    "Status",
    "Name",
    "Email",
    "Phone",
    "Topic",
    "Message",
  ],
  [SHEET_TABS.newsletter]: [
    "Reference ID",
    "Email",
    "Status",
    "Subscribed Date (UTC)",
  ],
  [SHEET_TABS.syncAudit]: [
    "Event ID",
    "Entity Type",
    "Reference ID",
    "Outcome",
    "Details",
    "Processed At (UTC)",
  ],
});

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) on untrusted strings.
 * Preserves pure numbers as numbers so INR sums work naturally in Sheets.
 */
export function escapeSheetCell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  const str = String(value);
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

export function mapOrderToRow(order, syncedAt = new Date().toISOString()) {
  const items = Array.isArray(order.items) ? order.items : [];
  const totalQty = items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
  const skuList = items.map((i) => `${i.sku}×${i.quantity}`).join(", ");
  return [
    escapeSheetCell(order.referenceId),
    escapeSheetCell(order.createdAt),
    escapeSheetCell(order.status ?? "pending"),
    escapeSheetCell(order.customerName ?? order.customer?.name ?? ""),
    escapeSheetCell(order.customerEmail ?? order.customer?.email ?? ""),
    escapeSheetCell(order.customerPhone ?? order.customer?.phone ?? ""),
    escapeSheetCell(order.shippingAddress ?? order.customer?.address ?? ""),
    totalQty,
    escapeSheetCell(skuList),
    Number(order.subtotalINR ?? 0),
    Number(order.shippingINR ?? 0),
    Number(order.totalINR ?? 0),
    escapeSheetCell(order.currencyPreference ?? "INR"),
    escapeSheetCell(order.customerNotes ?? order.customer?.notes ?? ""),
    escapeSheetCell(syncedAt),
  ];
}

export function mapOrderItemsToRows(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  return items.map((item) => [
    escapeSheetCell(`${order.referenceId}:${item.sku}`),
    escapeSheetCell(order.referenceId),
    escapeSheetCell(order.createdAt),
    escapeSheetCell(item.sku),
    escapeSheetCell(item.productName ?? item.name ?? ""),
    Number(item.quantity ?? 0),
    Number(item.unitPriceINR ?? 0),
    Number(item.lineTotalINR ?? 0),
    escapeSheetCell(order.status ?? "pending"),
  ]);
}

export function mapInstitutionalToRow(enq) {
  return [
    escapeSheetCell(enq.referenceId),
    escapeSheetCell(enq.createdAt),
    escapeSheetCell(enq.status ?? "new"),
    escapeSheetCell(enq.organisationName ?? ""),
    escapeSheetCell(enq.organisationType ?? ""),
    escapeSheetCell(enq.contactPerson ?? enq.contactName ?? ""),
    escapeSheetCell(enq.email ?? ""),
    escapeSheetCell(enq.phone ?? ""),
    escapeSheetCell(enq.monthlyVolume ?? ""),
    escapeSheetCell(enq.requirements ?? enq.message ?? ""),
  ];
}

export function mapContactToRow(msg) {
  return [
    escapeSheetCell(msg.referenceId),
    escapeSheetCell(msg.createdAt),
    escapeSheetCell(msg.status ?? "new"),
    escapeSheetCell(msg.name ?? msg.contactName ?? ""),
    escapeSheetCell(msg.email ?? ""),
    escapeSheetCell(msg.phone ?? ""),
    escapeSheetCell(msg.topic ?? ""),
    escapeSheetCell(msg.message ?? ""),
  ];
}

export function mapNewsletterToRow(sub) {
  return [
    escapeSheetCell(sub.referenceId),
    escapeSheetCell(sub.email ?? ""),
    escapeSheetCell(sub.status ?? "active"),
    escapeSheetCell(sub.createdAt),
  ];
}

/**
 * Builds the canonical signed event envelope sent from backend to Apps Script.
 */
export function buildSyncEnvelope({ eventId, entityType, referenceId, payload, nowIso = new Date().toISOString() }) {
  if (!eventId || !entityType || !referenceId) {
    throw new Error("eventId, entityType, and referenceId are required for Sheets sync.");
  }

  let rows = null;
  let itemRows = null;

  switch (entityType) {
    case "order":
      rows = [mapOrderToRow(payload, nowIso)];
      itemRows = mapOrderItemsToRows(payload);
      break;
    case "order_status":
      rows = null; // Apps Script updates existing Order ID & Order_Items status in place
      break;
    case "institutional":
      rows = [mapInstitutionalToRow(payload)];
      break;
    case "contact":
      rows = [mapContactToRow(payload)];
      break;
    case "newsletter":
      rows = [mapNewsletterToRow(payload)];
      break;
    default:
      throw new Error(`Unsupported Sheets sync entityType: "${entityType}".`);
  }

  return {
    eventId: String(eventId),
    entityType,
    referenceId: String(referenceId),
    occurredAt: nowIso,
    status: payload?.status ?? null,
    rows,
    itemRows,
  };
}
