/**
 * Client-side image compression: max 720px wide, JPEG quality 0.68 (Canvas).
 * Transparent/non-JPEG inputs are composited onto white before JPEG encoding.
 */
export interface CompressedImage {
  dataUrl: string;
  width: number;
  height: number;
  bytes: number;
}

export const MAX_WIDTH = 720;
export const JPEG_QUALITY = 0.68;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Berkas bukan gambar yang dapat dibaca.'));
    };
    img.src = url;
  });
}

function loadImageFromSrc(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Berkas bukan gambar yang dapat dibaca.'));
    img.src = src;
  });
}

function renderCompressedCanvas(img: HTMLImageElement, maxWidth: number, quality: number): CompressedImage {
  const scale = Math.min(1, maxWidth / (img.naturalWidth || maxWidth));
  const width = Math.max(1, Math.round((img.naturalWidth || maxWidth) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || maxWidth) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia di browser ini.');
  // JPEG has no alpha: paint white first so transparent PNGs don't turn black.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const bytes = Math.round(((dataUrl.length - 'data:image/jpeg;base64,'.length) * 3) / 4);
  return { dataUrl, width, height, bytes };
}

export async function compressImage(file: File, maxWidth = MAX_WIDTH, quality = JPEG_QUALITY): Promise<CompressedImage> {
  if (!file.type.startsWith('image/')) throw new Error('Pilih berkas gambar (JPG/PNG/WebP).');
  const img = await loadImage(file);
  return renderCompressedCanvas(img, maxWidth, quality);
}

export async function compressImageDataUrl(
  dataUrl: string,
  maxWidth = MAX_WIDTH,
  quality = JPEG_QUALITY,
): Promise<CompressedImage> {
  const img = await loadImageFromSrc(dataUrl);
  return renderCompressedCanvas(img, maxWidth, quality);
}
