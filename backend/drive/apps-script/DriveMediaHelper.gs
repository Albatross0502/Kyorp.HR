/**
 * KYORP — Phase 2C: Google Apps Script Drive Media Helper
 *
 * Purpose:
 *   Run inside script.google.com under the KYORP owner Google account to:
 *   1. Initialize the root KYORP_MEDIA folder hierarchy.
 *   2. Audit total files, folder counts, and remaining Drive quota.
 *   3. Locate unmapped staging files awaiting SKU assignment.
 *
 * Note:
 *   Do NOT store secrets in code. Use Script Properties if adding webhooks later (Phase 2D).
 */

var KYORP_ROOT_NAME = 'KYORP_MEDIA';

function getOrCreateFolder_(name, parent) {
  var iter = parent
    ? parent.getFoldersByName(name)
    : DriveApp.getFoldersByName(name);
  if (iter.hasNext()) return iter.next();
  return parent ? parent.createFolder(name) : DriveApp.createFolder(name);
}

/**
 * Creates KYORP_MEDIA/{divisions, brand-reels, staging-unmapped} idempotently.
 */
function initializeKyorpMediaStructure() {
  var root = getOrCreateFolder_(KYORP_ROOT_NAME, null);
  var divisions = getOrCreateFolder_('divisions', root);
  var brandReels = getOrCreateFolder_('brand-reels', root);
  var staging = getOrCreateFolder_('staging-unmapped', root);

  var result = {
    rootFolderId: root.getId(),
    divisionsFolderId: divisions.getId(),
    brandReelsFolderId: brandReels.getId(),
    stagingUnmappedFolderId: staging.getId(),
  };
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * Returns storage quota and staging file count without modifying anything.
 */
function auditKyorpDriveQuota() {
  var totalBytes = DriveApp.getStorageLimit();
  var usedBytes = DriveApp.getStorageUsed();
  var rootIter = DriveApp.getFoldersByName(KYORP_ROOT_NAME);
  var stagingCount = 0;

  if (rootIter.hasNext()) {
    var root = rootIter.next();
    var stagingIter = root.getFoldersByName('staging-unmapped');
    if (stagingIter.hasNext()) {
      var files = stagingIter.next().getFiles();
      while (files.hasNext()) {
        files.next();
        stagingCount++;
      }
    }
  }

  var report = {
    storageLimitGB: Number((totalBytes / (1024 * 1024 * 1024)).toFixed(2)),
    storageUsedMB: Number((usedBytes / (1024 * 1024)).toFixed(2)),
    stagingUnmappedFiles: stagingCount,
  };
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}
