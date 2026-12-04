import { describe, expect, it } from "vitest";

import { totpCode } from "./totp-code";

/** RFC 6238's test secret, "12345678901234567890", in base32. */
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("totpCode", () => {
  // The RFC's SHA-1 vectors, cut to six digits.
  it.each([
    [59_000, "287082"],
    [1_111_111_109_000, "081804"],
    [1_234_567_890_000, "005924"],
    [2_000_000_000_000, "279037"],
  ])("gives the RFC's code at %i", (at, code) => {
    expect(totpCode(SECRET, at)).toBe(code);
  });

  it("reads the secret out of an otpauth address", () => {
    const uri = `otpauth://totp/Acme:u%40example.com?secret=${SECRET}&issuer=Acme`;
    expect(totpCode(uri, 59_000)).toBe("287082");
  });
});
