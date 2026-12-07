import { z } from "zod";

export const MAX_IMAGE_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

const ALLOWED_MIME_SET = new Set<string>(ALLOWED_IMAGE_MIME_TYPES);

/**
 * Shared Zod field schema for raster-only project/workspace image uploads (<= 2 MB, no SVG).
 */
export const optionalImageFieldSchema = z
  .union([
    z
      .instanceof(File)
      .refine(
        (file) => file.size > 0 && file.size <= MAX_IMAGE_FILE_BYTES,
        "Image must be 2MB or smaller"
      )
      .refine(
        (file) => ALLOWED_MIME_SET.has(file.type),
        "Only PNG, JPEG, or WEBP raster images are allowed"
      ),
    z.string().transform((value) => (value === "" ? undefined : value)),
  ])
  .optional();

/**
 * Detects raster image format from magic bytes (`png`, `jpeg`, or `webp`).
 * Returns null for non-raster payloads (including SVG/HTML/scripts).
 */
export function detectRasterImageFormat(
  bytes: Uint8Array
): { ext: "png" | "jpg" | "webp"; mime: "image/png" | "image/jpeg" | "image/webp" } | null {
  if (bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: "png", mime: "image/png" };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ext: "webp", mime: "image/webp" };
  }

  return null;
}
