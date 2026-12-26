/**
 * Browser-side image preparation helper for direct Google Drive uploads.
 * Resizes large phone photos so uploads stay fast and crisp without hitting
 * Apps Script request limits.
 */

export interface PreparedDriveImage {
  readonly fileName: string;
  readonly mimeType: "image/jpeg" | "image/png" | "image/webp";
  readonly base64Data: string;
}

export function extractDriveFolderId(urlOrId: string): string | undefined {
  const trimmed = urlOrId.trim();
  if (!trimmed) return undefined;
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch?.[1]) return folderMatch[1];
  return /^[a-zA-Z0-9_-]{10,}$/.test(trimmed) ? trimmed : undefined;
}

export function sanitizeUploadFileName(sku: string, originalName: string): string {
  const padded = sku.padStart(3, "0");
  const base = originalName
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  const stamp = Date.now();
  return `KYORP_SKU_${padded}_${base || "photo"}_${stamp}.jpg`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not decode image file. Please select a JPG, PNG, or WEBP photo."));
    };
    img.src = objectUrl;
  });
}

export async function prepareImageForDriveUpload(
  sku: string,
  file: File,
  maxDimension = 1400,
  quality = 0.85,
): Promise<PreparedDriveImage> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please select an image file (JPG, PNG, or WEBP).");
  }

  const fileName = sanitizeUploadFileName(sku, file.name);
  const img = await loadHtmlImage(file);
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;

  const scale = Math.min(1, maxDimension / Math.max(naturalW, naturalH, 1));
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Your browser could not prepare the image for upload.");
  }
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const jpegBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", quality),
  );
  if (!jpegBlob) {
    throw new Error("Could not compress image for upload.");
  }
  const base64Data = await blobToBase64(jpegBlob);
  return {
    fileName,
    mimeType: "image/jpeg",
    base64Data,
  };
}
