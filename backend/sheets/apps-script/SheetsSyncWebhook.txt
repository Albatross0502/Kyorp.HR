/**
 * KYORP — Phase 2D: Google Sheets Sync Webhook (Google Apps Script)
 *
 * Setup (see backend/sheets/SETUP.md):
 *   1. Open your KYORP Operations Google Sheet -> Extensions -> Apps Script.
 *   2. Paste this file into Code.gs.
 *   3. In Project Settings -> Script Properties, add:
 *        - SHARED_SECRET   (same 32+ char secret as server GOOGLE_APPS_SCRIPT_SHARED_SECRET)
 *        - SPREADSHEET_ID  (optional; defaults to active bound spreadsheet)
 *   4. Run initializeKyorpWorkbook() once to create all 6 tabs + headers.
 *   5. Deploy -> New deployment -> Web app (Execute as: Me, Access: Anyone).
 *      NOTE: Web app relies on strict HMAC-SHA256 signature verification +
 *            5-minute timestamp window + LockService mutex against duplicates.
 */

var TABS = {
  orders: 'Orders',
  orderItems: 'Order_Items',
  institutional: 'Institutional_Enquiries',
  contact: 'Contact_Messages',
  newsletter: 'Newsletter',
  syncAudit: 'Sync_Audit',
};

var HEADERS = {
  Orders: [
    'Order ID', 'Order Date (UTC)', 'Order Status', 'Customer Name', 'Email',
    'Phone', 'Shipping Address', 'Item Count', 'SKUs', 'Subtotal (INR)',
    'Shipping (INR)', 'Total (INR)', 'Currency Preference', 'Notes', 'Last Synced (UTC)',
  ],
  Order_Items: [
    'Line Key', 'Order ID', 'Order Date (UTC)', 'SKU', 'Product Name',
    'Quantity', 'Unit Price (INR)', 'Line Total (INR)', 'Order Status',
  ],
  Institutional_Enquiries: [
    'Reference ID', 'Date (UTC)', 'Status', 'Organisation Name', 'Organisation Type',
    'Contact Person', 'Email', 'Phone', 'Monthly Volume', 'Requirements',
  ],
  Contact_Messages: [
    'Reference ID', 'Date (UTC)', 'Status', 'Name', 'Email', 'Phone', 'Topic', 'Message',
  ],
  Newsletter: [
    'Reference ID', 'Email', 'Status', 'Subscribed Date (UTC)',
  ],
  Sync_Audit: [
    'Event ID', 'Entity Type', 'Reference ID', 'Outcome', 'Details', 'Processed At (UTC)',
  ],
};

function getSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function initializeKyorpWorkbook() {
  var ss = getSpreadsheet_();
  Object.keys(HEADERS).forEach(function (tabName) {
    var sheet = ss.getSheetByName(tabName) || ss.insertSheet(tabName);
    var header = HEADERS[tabName];
    sheet.getRange(1, 1, 1, header.length).setValues([header]);
    sheet.getRange(1, 1, 1, header.length).setFontWeight('bold').setBackground('#EDE5D4');
    sheet.setFrozenRows(1);
  });
  return verifyKyorpWorkbookHealth();
}

function verifyKyorpWorkbookHealth() {
  var ss = getSpreadsheet_();
  var report = {};
  Object.keys(HEADERS).forEach(function (tabName) {
    var sheet = ss.getSheetByName(tabName);
    report[tabName] = sheet ? Math.max(0, sheet.getLastRow() - 1) : -1;
  });
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}

function sanitizeCell_(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  var str = String(value);
  return /^[=+\-@\t\r]/.test(str) ? "'" + str : str;
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function toHex_(bytes) {
  return bytes.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function constantTimeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function verifySignature_(rawBody, timestamp, signatureHex) {
  var secret = PropertiesService.getScriptProperties().getProperty('SHARED_SECRET');
  if (!secret || secret.length < 16) {
    throw new Error('SHARED_SECRET Script Property is missing or too short.');
  }
  var tsSec = Number(timestamp);
  var nowSec = Math.floor(Date.now() / 1000);
  if (!isFinite(tsSec) || Math.abs(nowSec - tsSec) > 300) {
    return false;
  }
  var macBytes = Utilities.computeHmacSha256Signature(timestamp + '.' + rawBody, secret);
  var expected = toHex_(macBytes);
  return constantTimeEqual_(expected, String(signatureHex || '').toLowerCase());
}

function findRowByColumnValue_(sheet, colIndexOneBased, value, caseInsensitive) {
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) return -1;
  var values = sheet.getRange(2, colIndexOneBased, lastRow - 1, 1).getValues();
  var target = caseInsensitive ? String(value).trim().toLowerCase() : String(value).trim();
  for (var i = 0; i < values.length; i++) {
    var cell = caseInsensitive ? String(values[i][0]).trim().toLowerCase() : String(values[i][0]).trim();
    if (cell === target) {
      return i + 2;
    }
  }
  return -1;
}

function appendAudit_(ss, eventId, entityType, referenceId, outcome, details) {
  var sheet = ss.getSheetByName(TABS.syncAudit);
  if (!sheet) return;
  sheet.appendRow([
    sanitizeCell_(eventId),
    sanitizeCell_(entityType),
    sanitizeCell_(referenceId),
    sanitizeCell_(outcome),
    sanitizeCell_(details || ''),
    new Date().toISOString(),
  ]);
}

function doGet() {
  return jsonOut_({ ok: false, error: 'Use signed POST requests.' });
}

function doPost(e) {
  try {
    var rawBodyPre = (e && e.postData && e.postData.contents) ? e.postData.contents : '';
    var paramsPre = (e && e.parameter) ? e.parameter : {};
    var payloadPre = JSON.parse(rawBodyPre || '{}');
    var timestampPre = paramsPre.ts || payloadPre._ts || '';
    var signaturePre = paramsPre.sig || payloadPre._sig || '';
    var signedBodyPre = payloadPre._body || rawBodyPre;

    if (!verifySignature_(signedBodyPre, timestampPre, signaturePre)) {
      return jsonOut_({ ok: false, error: 'Invalid or expired signature.' });
    }

    var eventPre = typeof payloadPre._body === 'string' ? JSON.parse(payloadPre._body) : payloadPre;
    if (eventPre.entityType === 'ping') {
      var tabs = verifyKyorpWorkbookHealth();
      var allTabsPresent = Object.keys(HEADERS).every(function (tabName) {
        return tabs[tabName] >= 0;
      });
      return jsonOut_({
        ok: true,
        status: 'pong',
        allTabsPresent: allTabsPresent,
        tabs: tabs,
        checkedAt: new Date().toISOString(),
      });
    }
  } catch (preErr) {
    return jsonOut_({ ok: false, error: String(preErr && preErr.message || preErr).slice(0, 200) });
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return jsonOut_({ ok: false, error: 'Workbook busy; retry shortly.' });
  }

  try {
    var rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '';
    var params = (e && e.parameter) ? e.parameter : {};
    // Apps Script Web Apps do not expose arbitrary custom HTTP headers in all modes;
    // support signature/timestamp either inside query/header envelope or body wrapper.
    var payload = JSON.parse(rawBody || '{}');
    var timestamp = params.ts || payload._ts || '';
    var signature = params.sig || payload._sig || '';
    var signedBody = payload._body || rawBody;

    if (!verifySignature_(signedBody, timestamp, signature)) {
      return jsonOut_({ ok: false, error: 'Invalid or expired signature.' });
    }

    var event = typeof payload._body === 'string' ? JSON.parse(payload._body) : payload;
    var ss = getSpreadsheet_();
    var auditSheet = ss.getSheetByName(TABS.syncAudit);
    if (auditSheet && findRowByColumnValue_(auditSheet, 1, event.eventId) !== -1) {
      return jsonOut_({ ok: true, status: 'duplicate', eventId: event.eventId });
    }

    var outcome = 'inserted';

    if (event.entityType === 'order') {
      var ordersSheet = ss.getSheetByName(TABS.orders);
      if (findRowByColumnValue_(ordersSheet, 1, event.referenceId) !== -1) {
        outcome = 'duplicate';
      } else {
        var orderRow = (event.rows && event.rows[0] || []).map(sanitizeCell_);
        ordersSheet.appendRow(orderRow);
        var itemsSheet = ss.getSheetByName(TABS.orderItems);
        (event.itemRows || []).forEach(function (ir) {
          var lineKey = ir[0];
          if (findRowByColumnValue_(itemsSheet, 1, lineKey) === -1) {
            itemsSheet.appendRow(ir.map(sanitizeCell_));
          }
        });
      }
    } else if (event.entityType === 'order_status') {
      var ordSheet = ss.getSheetByName(TABS.orders);
      var ordRowIdx = findRowByColumnValue_(ordSheet, 1, event.referenceId);
      if (ordRowIdx === -1) {
        return jsonOut_({ ok: false, error: 'Order reference not found in Orders tab yet.' });
      }
      ordSheet.getRange(ordRowIdx, 3).setValue(sanitizeCell_(event.status)); // Order Status col
      ordSheet.getRange(ordRowIdx, 15).setValue(new Date().toISOString());  // Last Synced col
      var itmSheet = ss.getSheetByName(TABS.orderItems);
      var lastItm = itmSheet.getLastRow();
      if (lastItm > 1) {
        var refs = itmSheet.getRange(2, 2, lastItm - 1, 1).getValues();
        for (var r = 0; r < refs.length; r++) {
          if (String(refs[r][0]).trim() === String(event.referenceId).trim()) {
            itmSheet.getRange(r + 2, 9).setValue(sanitizeCell_(event.status));
          }
        }
      }
      outcome = 'updated';
    } else if (event.entityType === 'institutional') {
      var instSheet = ss.getSheetByName(TABS.institutional);
      if (findRowByColumnValue_(instSheet, 1, event.referenceId) !== -1) {
        outcome = 'duplicate';
      } else {
        instSheet.appendRow((event.rows && event.rows[0] || []).map(sanitizeCell_));
      }
    } else if (event.entityType === 'contact') {
      var contactSheet = ss.getSheetByName(TABS.contact);
      if (findRowByColumnValue_(contactSheet, 1, event.referenceId) !== -1) {
        outcome = 'duplicate';
      } else {
        contactSheet.appendRow((event.rows && event.rows[0] || []).map(sanitizeCell_));
      }
    } else if (event.entityType === 'newsletter') {
      var subSheet = ss.getSheetByName(TABS.newsletter);
      var emailVal = event.rows && event.rows[0] ? event.rows[0][1] : '';
      if (findRowByColumnValue_(subSheet, 2, emailVal, true) !== -1) {
        outcome = 'duplicate';
      } else {
        subSheet.appendRow((event.rows && event.rows[0] || []).map(sanitizeCell_));
      }
    } else {
      return jsonOut_({ ok: false, error: 'Unsupported entityType.' });
    }

    appendAudit_(ss, event.eventId, event.entityType, event.referenceId, outcome, '');
    return jsonOut_({ ok: true, status: outcome, eventId: event.eventId, referenceId: event.referenceId });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message || err).slice(0, 200) });
  } finally {
    lock.releaseLock();
  }
}
