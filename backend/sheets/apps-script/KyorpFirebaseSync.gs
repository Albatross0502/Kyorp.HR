/**
 * KYORP — Firebase + Google Apps Script Backend Sync (Code.gs)
 *
 * Setup (takes ~2 minutes):
 *   1. Open your Google Sheet -> Extensions -> Apps Script.
 *   2. Paste this entire file into Code.gs (replacing any default code).
 *   3. Click Project Settings (gear icon) -> Script Properties -> Add:
 *        - ADMIN_EMAIL      = hardikgautam.2002@gmail.com
 *        - FIREBASE_API_KEY = (your Firebase web apiKey from firebase-applet-config.json)
 *        - DRIVE_FOLDER_ID  = 1ijnRILWst3_sOYrZ30Ezxm4CdL1InBIg  (for direct photo uploads)
 *        - SPREADSHEET_ID   = (optional if bound to a Sheet; paste Sheet ID if standalone)
 *      Optional for WhatsApp alerts via Apps Script:
 *        - WHATSAPP_ACCESS_TOKEN       = (Meta permanent token)
 *        - WHATSAPP_PHONE_NUMBER_ID    = (Meta phone number ID)
 *        - WHATSAPP_ADMIN_NOTIFY_NUMBER = (digits with country code, e.g. 9198XXXXXXXX)
 *   4. Select initializeKyorpWorkbook from the toolbar and click Run once (creates all 6 tabs).
 *   5. Click Deploy -> New deployment -> Web app (or Manage deployments -> Edit -> New version):
 *        - Execute as: Me
 *        - Who has access: Anyone
 *      Copy the Web App URL ending in /exec and paste it into KYORP Admin -> Integrations!
 *
 * Security:
 *   - Every request verifies the caller's Firebase Google ID token via Identity Toolkit
 *     AND requires email_verified === true AND email matching ADMIN_EMAIL allowlist.
 *   - Uses LockService mutex + idempotent Event IDs + spreadsheet formula neutralization.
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

function isWhatsAppConfigured_() {
  var props = PropertiesService.getScriptProperties();
  return Boolean(
    props.getProperty('WHATSAPP_ACCESS_TOKEN') &&
    props.getProperty('WHATSAPP_PHONE_NUMBER_ID') &&
    props.getProperty('WHATSAPP_ADMIN_NOTIFY_NUMBER')
  );
}

function verifyAdminIdToken_(idToken, fallbackApiKey) {
  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty('FIREBASE_API_KEY') || fallbackApiKey || '';
  var allowedRaw = props.getProperty('ADMIN_EMAIL') || '';
  if (!idToken || !apiKey || !allowedRaw) {
    throw new Error('Missing ADMIN_EMAIL / FIREBASE_API_KEY Script Property or sign-in token.');
  }
  var allowedEmails = allowedRaw.split(',').map(function (e) {
    return e.trim().toLowerCase();
  }).filter(Boolean);

  var resp = UrlFetchApp.fetch(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(apiKey),
    {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ idToken: String(idToken) }),
      muteHttpExceptions: true,
    }
  );
  if (resp.getResponseCode() !== 200) {
    return { ok: false, error: 'Invalid or expired Firebase sign-in token.' };
  }
  var data = JSON.parse(resp.getContentText() || '{}');
  var user = data.users && data.users[0];
  if (!user || !user.email || user.emailVerified !== true) {
    return { ok: false, error: 'Verified Google email required.' };
  }
  var email = String(user.email).trim().toLowerCase();
  if (allowedEmails.indexOf(email) === -1) {
    return { ok: false, error: 'This Google account is not authorized in ADMIN_EMAIL.' };
  }
  return { ok: true, email: email };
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

function sendWhatsAppText_(textBody) {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('WHATSAPP_ACCESS_TOKEN');
  var phoneId = props.getProperty('WHATSAPP_PHONE_NUMBER_ID');
  var recipient = props.getProperty('WHATSAPP_ADMIN_NOTIFY_NUMBER');
  if (!token || !phoneId || !recipient) {
    throw new Error('WhatsApp Script Properties are not configured yet.');
  }
  var url = 'https://graph.facebook.com/v21.0/' + encodeURIComponent(phoneId) + '/messages';
  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({
      messaging_product: 'whatsapp',
      to: recipient.replace(/\D/g, ''),
      type: 'text',
      text: { body: String(textBody).slice(0, 1024) },
    }),
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  var json = JSON.parse(res.getContentText() || '{}');
  if (code < 200 || code >= 300) {
    throw new Error((json.error && json.error.message) || ('WhatsApp API HTTP ' + code));
  }
  return json;
}

function doGet() {
  return jsonOut_({ ok: true, service: 'KYORP Firebase + Apps Script Sync', note: 'Use authenticated POST requests.' });
}

function extractDriveFolderId_(raw) {
  if (!raw) return '';
  var s = String(raw).trim();
  var m = s.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (m && m[1]) return m[1];
  return /^[a-zA-Z0-9_-]{10,}$/.test(s) ? s : '';
}

function getDriveFolderId_(fallbackFolderId) {
  var prop = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID');
  return extractDriveFolderId_(prop) || extractDriveFolderId_(fallbackFolderId) || '1ijnRILWst3_sOYrZ30Ezxm4CdL1InBIg';
}

function uploadPhotoToDrive_(payload) {
  var ALLOWED_MIME = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
  var mimeType = String(payload.mimeType || 'image/jpeg').trim().toLowerCase();
  if (!ALLOWED_MIME[mimeType]) {
    throw new Error('Only JPG, PNG, or WEBP image uploads are supported.');
  }
  var base64Data = String(payload.base64Data || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!base64Data) {
    throw new Error('Empty image data.');
  }
  // Cap base64 size (~8 MB text ≈ ~6 MB binary image)
  if (base64Data.length > 8500000) {
    throw new Error('Image is too large. Please upload a smaller photo (under 6 MB).');
  }

  var folderId = getDriveFolderId_(payload.folderId);
  var folder = DriveApp.getFolderById(folderId);
  var rawName = String(payload.fileName || ('kyorp-photo-' + new Date().getTime() + ALLOWED_MIME[mimeType]));
  var safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  if (!/\.(jpe?g|png|webp)$/i.test(safeName)) {
    safeName += ALLOWED_MIME[mimeType];
  }

  var bytes = Utilities.base64Decode(base64Data);
  var blob = Utilities.newBlob(bytes, mimeType, safeName);
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  var fileId = file.getId();
  return {
    ok: true,
    status: 'uploaded',
    fileId: fileId,
    fileName: safeName,
    imageUrl: 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w1200',
  };
}

function doPost(e) {
  try {
    var rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(rawBody);
    var authResult = verifyAdminIdToken_(payload._idToken, payload._apiKey);
    if (!authResult.ok) {
      return jsonOut_({ ok: false, error: authResult.error });
    }

    if (payload.entityType === 'ping') {
      var tabs = verifyKyorpWorkbookHealth();
      var allTabsPresent = Object.keys(HEADERS).every(function (tabName) {
        return tabs[tabName] >= 0;
      });
      return jsonOut_({
        ok: true,
        status: 'pong',
        allTabsPresent: allTabsPresent,
        tabs: tabs,
        whatsappConfigured: isWhatsAppConfigured_(),
        driveUploadEnabled: true,
        driveFolderId: getDriveFolderId_(payload.folderId),
        checkedAt: new Date().toISOString(),
      });
    }

    if (payload.entityType === 'drive_upload') {
      return jsonOut_(uploadPhotoToDrive_(payload));
    }

    if (payload.entityType === 'whatsapp_test') {
      var waRes = sendWhatsAppText_('KYORP Admin Test: Your Google Apps Script WhatsApp relay is connected.');
      return jsonOut_({ ok: true, status: 'sent', outcome: 'whatsapp_sent', response: waRes });
    }
  } catch (preErr) {
    return jsonOut_({ ok: false, error: String((preErr && preErr.message) || preErr).slice(0, 200) });
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return jsonOut_({ ok: false, error: 'Workbook busy; retry shortly.' });
  }

  try {
    var event = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var ss = getSpreadsheet_();
    var auditSheet = ss.getSheetByName(TABS.syncAudit);
    if (auditSheet && event.eventId && findRowByColumnValue_(auditSheet, 1, event.eventId) !== -1) {
      return jsonOut_({ ok: true, status: 'duplicate', outcome: 'duplicate', eventId: event.eventId });
    }

    var outcome = 'inserted';

    if (event.entityType === 'order') {
      var ordersSheet = ss.getSheetByName(TABS.orders);
      if (findRowByColumnValue_(ordersSheet, 1, event.referenceId) !== -1) {
        outcome = 'duplicate';
      } else {
        ordersSheet.appendRow((event.orderRow || []).map(sanitizeCell_));
        var itemsSheet = ss.getSheetByName(TABS.orderItems);
        (event.itemRows || []).forEach(function (ir) {
          if (findRowByColumnValue_(itemsSheet, 1, ir[0]) === -1) {
            itemsSheet.appendRow(ir.map(sanitizeCell_));
          }
        });
      }
    } else if (event.entityType === 'order_status') {
      var ordSheet = ss.getSheetByName(TABS.orders);
      var ordRowIdx = findRowByColumnValue_(ordSheet, 1, event.referenceId);
      if (ordRowIdx === -1) {
        return jsonOut_({ ok: false, error: 'Order reference not found in Orders tab yet. Sync the order first.' });
      }
      ordSheet.getRange(ordRowIdx, 3).setValue(sanitizeCell_(event.status));
      ordSheet.getRange(ordRowIdx, 15).setValue(new Date().toISOString());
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
        instSheet.appendRow((event.row || []).map(sanitizeCell_));
      }
    } else if (event.entityType === 'contact') {
      var contactSheet = ss.getSheetByName(TABS.contact);
      if (findRowByColumnValue_(contactSheet, 1, event.referenceId) !== -1) {
        outcome = 'duplicate';
      } else {
        contactSheet.appendRow((event.row || []).map(sanitizeCell_));
      }
    } else if (event.entityType === 'newsletter') {
      var subSheet = ss.getSheetByName(TABS.newsletter);
      var rowArr = event.row || [];
      if (findRowByColumnValue_(subSheet, 2, rowArr[1] || '', true) !== -1) {
        outcome = 'duplicate';
      } else {
        subSheet.appendRow(rowArr.map(sanitizeCell_));
      }
    } else {
      return jsonOut_({ ok: false, error: 'Unsupported entityType.' });
    }

    appendAudit_(ss, event.eventId || '', event.entityType, event.referenceId || '', outcome, '');
    return jsonOut_({ ok: true, status: 'synced', outcome: outcome, eventId: event.eventId, referenceId: event.referenceId });
  } catch (err) {
    return jsonOut_({ ok: false, error: String((err && err.message) || err).slice(0, 200) });
  } finally {
    lock.releaseLock();
  }
}
