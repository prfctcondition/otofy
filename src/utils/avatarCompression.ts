export interface AvatarCropRect {
  x: number;
  y: number;
  size: number;
}

export interface CompressedAvatarResult {
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  bytes: number;
}

const MAX_INPUT_BYTES = 15 * 1024 * 1024; // 15 MB safety guard
const TARGET_SIZE = 512;
const FALLBACK_SIZE = 384;
const TARGET_MAX_BYTES = 45 * 1024; // ~45 KB target for crisp 512x512 WebP
const HARD_MAX_BYTES = 120 * 1024; // Worker accepts up to 128 KB

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to decode image file.'));
    };
    img.src = objectUrl;
  });
}

function renderCroppedSquare(
  img: HTMLImageElement,
  targetPx: number,
  crop?: AvatarCropRect
): HTMLCanvasElement {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const defaultSide = Math.min(srcW, srcH);

  const side = crop
    ? Math.max(16, Math.min(Math.min(srcW, srcH), Math.round(crop.size)))
    : defaultSide;
  const sx = crop
    ? Math.max(0, Math.min(srcW - side, Math.round(crop.x)))
    : Math.floor((srcW - side) / 2);
  const sy = crop
    ? Math.max(0, Math.min(srcH - side, Math.round(crop.y)))
    : Math.floor((srcH - side) / 2);

  // Two-step downscale when source is > 2x larger for noticeably sharper edges
  let sourceCanvas: CanvasImageSource = img;
  let drawSx = sx;
  let drawSy = sy;
  let drawSw = side;
  let drawSh = side;

  if (side > targetPx * 2) {
    const mid = targetPx * 2;
    const midCanvas = document.createElement('canvas');
    midCanvas.width = mid;
    midCanvas.height = mid;
    const midCtx = midCanvas.getContext('2d');
    if (midCtx) {
      midCtx.imageSmoothingEnabled = true;
      midCtx.imageSmoothingQuality = 'high';
      midCtx.drawImage(img, sx, sy, side, side, 0, 0, mid, mid);
      sourceCanvas = midCanvas;
      drawSx = 0;
      drawSy = 0;
      drawSw = mid;
      drawSh = mid;
    }
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetPx;
  outCanvas.height = targetPx;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, drawSx, drawSy, drawSw, drawSh, 0, 0, targetPx, targetPx);
  return outCanvas;
}

function canvasToWebP(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('WebP encoding failed.'));
          return;
        }
        resolve(blob);
      },
      'image/webp',
      quality
    );
  });
}

/**
 * Center-crops and compresses any user-selected image into a crisp 512x512 WebP avatar
 * using adaptive quality stepping for maximum quality at minimal byte size.
 */
export async function compressAvatarToWebP(
  file: File,
  crop?: AvatarCropRect
): Promise<CompressedAvatarResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (PNG, JPG, WebP, GIF).');
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error('Image is too large (max 15 MB).');
  }

  const img = await loadImageElement(file);
  const canvas512 = renderCroppedSquare(img, TARGET_SIZE, crop);

  const qualities = [0.88, 0.82, 0.76, 0.7, 0.62];
  let bestBlob: Blob | null = null;
  let finalWidth = TARGET_SIZE;

  for (const q of qualities) {
    const blob = await canvasToWebP(canvas512, q);
    bestBlob = blob;
    if (blob.size <= TARGET_MAX_BYTES) {
      break;
    }
  }

  // Fallback to 384x384 only if an extremely noisy photo still exceeds 60 KB at 512x512
  if (bestBlob && bestBlob.size > 60 * 1024) {
    const canvas384 = renderCroppedSquare(img, FALLBACK_SIZE, crop);
    for (const q of [0.82, 0.74, 0.66]) {
      const blob = await canvasToWebP(canvas384, q);
      bestBlob = blob;
      finalWidth = FALLBACK_SIZE;
      if (blob.size <= TARGET_MAX_BYTES) {
        break;
      }
    }
  }

  if (!bestBlob || bestBlob.size > HARD_MAX_BYTES) {
    throw new Error('Could not compress avatar under 120 KB. Try a different image.');
  }

  const previewUrl = URL.createObjectURL(bestBlob);
  return {
    blob: bestBlob,
    previewUrl,
    width: finalWidth,
    height: finalWidth,
    bytes: bestBlob.size,
  };
}
