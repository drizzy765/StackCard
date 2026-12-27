import { createHmac } from "node:crypto";

export function hmacHex(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}
