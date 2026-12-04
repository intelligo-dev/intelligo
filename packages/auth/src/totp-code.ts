/**
 * The code an authenticator app shows for a secret, for tests that sign
 * in through the second step: RFC 6238 with the defaults every app uses
 * (SHA-1, six digits, thirty seconds). Takes the `otpauth://` address
 * two-factor setup returns, or its base32 secret alone.
 */

import { createHmac } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Bytes(text: string): Buffer {
  let bits = "";
  for (const char of text.toUpperCase()) {
    // Padding carries no bits.
    if (char === "=") continue;
    const value = BASE32.indexOf(char);
    if (value === -1) throw new Error(`Not base32: "${char}"`);
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let at = 0; at + 8 <= bits.length; at += 8) {
    bytes.push(Number.parseInt(bits.slice(at, at + 8), 2));
  }
  return Buffer.from(bytes);
}

export function totpCode(secretOrUri: string, at: number = Date.now()): string {
  const secret = secretOrUri.startsWith("otpauth://")
    ? (new URL(secretOrUri).searchParams.get("secret") ?? "")
    : secretOrUri;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const digest = createHmac("sha1", base32Bytes(secret))
    .update(counter)
    .digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const number = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return number.toString().padStart(6, "0");
}
