import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function generateInviteCode(length: number) {
  const characters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const maxByte = Math.floor(256 / characters.length) * characters.length;
  const cryptoObj = globalThis.crypto;
  let result = "";

  while (result.length < length) {
    const bytes = new Uint8Array(Math.max(length * 2, 16));
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < bytes.length && result.length < length; i++) {
      const byte = bytes[i];
      if (byte < maxByte) {
        result += characters.charAt(byte % characters.length);
      }
    }
  }

  return result;
};

export function snakeCaseToTitleCase(str: string) {
  return str.toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
};
