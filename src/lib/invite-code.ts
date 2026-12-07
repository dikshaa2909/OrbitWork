import "server-only";

import { randomBytes } from "crypto";

const ALPHANUMERIC_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
export const WORKSPACE_INVITE_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Generates an unbiased cryptographically random invite code via Node `crypto.randomBytes`.
 */
export function generateSecureInviteCode(
  length = 10,
  alphabet = ALPHANUMERIC_UPPER
): string {
  const maxByte = Math.floor(256 / alphabet.length) * alphabet.length;
  let result = "";

  while (result.length < length) {
    const bytes = randomBytes(Math.max(length * 2, 16));
    for (let i = 0; i < bytes.length && result.length < length; i++) {
      const byte = bytes[i];
      if (byte < maxByte) {
        result += alphabet.charAt(byte % alphabet.length);
      }
    }
  }

  return result;
}
