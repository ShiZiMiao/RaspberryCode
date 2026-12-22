import {
  PROVIDER_LOGO_DATA_URL_MAX_LENGTH,
  PROVIDER_LOGO_URL_MAX_LENGTH,
  type ProviderConfigObject,
} from "@raspberrycode/provider";

export const PROVIDER_LOGO_UPLOAD_ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,image/svg+xml";
export const PROVIDER_LOGO_MAX_SOURCE_BYTES = 5 * 1024 * 1024;
export const PROVIDER_LOGO_MAX_SVG_BYTES = 128 * 1024;
export const PROVIDER_LOGO_MAX_DATA_URL_LENGTH = PROVIDER_LOGO_DATA_URL_MAX_LENGTH;
export const PROVIDER_LOGO_TARGET_SIZE = 128;
export { PROVIDER_LOGO_URL_MAX_LENGTH };

const SUPPORTED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
]);
const PROVIDER_LOGO_DATA_URL_PATTERN =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/u;

export type ProviderLogoUploadErrorCode = "unsupported-type" | "too-large" | "processing-failed";

export class ProviderLogoUploadFailure extends Error {
  readonly code: ProviderLogoUploadErrorCode;

  constructor(code: ProviderLogoUploadErrorCode) {
    super(code);
    this.name = "ProviderLogoUploadFailure";
    this.code = code;
  }
}

export function resolveProviderLogoUploadError(file: {
  type: string;
  size: number;
}): ProviderLogoUploadErrorCode | null {
  if (!SUPPORTED_MIME_TYPES.has(file.type)) return "unsupported-type";
  if (file.size > PROVIDER_LOGO_MAX_SOURCE_BYTES) return "too-large";
  if (file.type === "image/svg+xml" && file.size > PROVIDER_LOGO_MAX_SVG_BYTES) return "too-large";
  return null;
}

export function normalizeProviderLogoUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > PROVIDER_LOGO_URL_MAX_LENGTH) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return trimmed;
  } catch {
    return null;
  }
}

export function isProviderLogoDataUrl(value: string): boolean {
  return (
    value.length <= PROVIDER_LOGO_MAX_DATA_URL_LENGTH && PROVIDER_LOGO_DATA_URL_PATTERN.test(value)
  );
}

export async function readProviderLogoFile(
  file: File,
): Promise<NonNullable<ProviderConfigObject["logo"]>> {
  const uploadError = resolveProviderLogoUploadError(file);
  if (uploadError) throw new ProviderLogoUploadFailure(uploadError);
  const dataUrl =
    file.type === "image/svg+xml"
      ? await readFileAsDataUrl(file)
      : await rasterizeProviderLogoFile(file);
  if (!isProviderLogoDataUrl(dataUrl)) {
    throw new ProviderLogoUploadFailure("processing-failed");
  }
  return { type: "data", dataUrl };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new ProviderLogoUploadFailure("processing-failed"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new ProviderLogoUploadFailure("processing-failed"));
    image.src = src;
  });
}

async function rasterizeProviderLogoFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new ProviderLogoUploadFailure("processing-failed");
    }
    const canvas = document.createElement("canvas");
    canvas.width = PROVIDER_LOGO_TARGET_SIZE;
    canvas.height = PROVIDER_LOGO_TARGET_SIZE;
    const context = canvas.getContext("2d");
    if (!context) throw new ProviderLogoUploadFailure("processing-failed");
    const scale = Math.min(
      PROVIDER_LOGO_TARGET_SIZE / image.naturalWidth,
      PROVIDER_LOGO_TARGET_SIZE / image.naturalHeight,
    );
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const x = Math.round((PROVIDER_LOGO_TARGET_SIZE - width) / 2);
    const y = Math.round((PROVIDER_LOGO_TARGET_SIZE - height) / 2);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, x, y, width, height);
    const png = canvas.toDataURL("image/png");
    if (isProviderLogoDataUrl(png)) return png;
    const webp = canvas.toDataURL("image/webp", 0.9);
    if (isProviderLogoDataUrl(webp)) return webp;
    throw new ProviderLogoUploadFailure("processing-failed");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
