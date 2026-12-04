/**
 * Client-side photo compression: phones take 4000 px photos of several MB, which would not fit a
 * patchy connection or the outbox. Photos are scaled to ≤ 1600 px on the long side as JPEG 0.7.
 */

export const PHOTO_MAX_PX = 1600;
export const PHOTO_QUALITY = 0.7;
/** If a photo is still bigger than this, it is shrunk further (CONTRACT-PROPOSAL: ≤ 1 MB, CQ-10). */
export const PHOTO_MAX_BYTES = 1_000_000;

/** Size that fits within `max` on the long side, keeping the aspect ratio (never enlarges). */
export function fitWithin(width: number, height: number, max = PHOTO_MAX_PX): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= max || long === 0) return { width, height };
  const scale = max / long;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export interface CompressedPhoto {
  blob: Blob;
  /** data:image/jpeg;base64,… — how problem reports carry their photo. */
  dataUrl: string;
  width: number;
  height: number;
}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === "function") {
    // imageOrientation keeps phone photos the right way up.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  await image.decode();
  return { source: image, width: image.naturalWidth, height: image.naturalHeight, release: () => URL.revokeObjectURL(url) };
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The photo could not be compressed"))), "image/jpeg", quality),
  );
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the photo"));
    reader.readAsDataURL(blob);
  });
}

/** Scales and re-encodes a photo as JPEG (≤ 1600 px, quality 0.7; smaller if still over 1 MB). */
export async function compressPhoto(file: Blob, options: { maxPx?: number; quality?: number } = {}): Promise<CompressedPhoto> {
  if (!file.type.startsWith("image/")) throw new Error("Choose a photo (JPEG or PNG)");
  const decoded = await decode(file);
  try {
    let maxPx = options.maxPx ?? PHOTO_MAX_PX;
    let quality = options.quality ?? PHOTO_QUALITY;
    for (;;) {
      const size = fitWithin(decoded.width, decoded.height, maxPx);
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This phone cannot prepare the photo");
      context.drawImage(decoded.source, 0, 0, size.width, size.height);
      const blob = await toBlob(canvas, quality);
      if (blob.size <= PHOTO_MAX_BYTES || maxPx <= 800) {
        return { blob, dataUrl: await blobToDataUrl(blob), ...size };
      }
      maxPx = Math.round(maxPx * 0.75);
      quality = Math.max(0.5, quality - 0.1);
    }
  } finally {
    decoded.release();
  }
}
