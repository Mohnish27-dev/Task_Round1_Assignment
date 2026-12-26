import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { exactly, validator } from "../utils/validation/validator.js";
import { type Actor, HiringError } from "./access.js";
import { maxFileSize } from "./storage.js";

export const maxFiles = 5;
export const expiresIn = 300;
type Files = { name: string; size: number }[];
export const manifest = validator<{ files: Files }>(exactly({
  files: {
    type: "array", minItems: 1, maxItems: maxFiles,
    items: exactly({
      name: {
        type: "string", minLength: 5, maxLength: 180,
        pattern: "^[^./\\\\\\p{C}][^/\\\\\\p{C}]*\\.([pP][dD][fF]|[pP][pP][tT][xX])$",
      },
      size: { type: "integer", minimum: 1, maximum: maxFileSize },
    }),
  },
}));

// Authenticate the ordered manifest as well as the principal and resource. The
// browser receives a short-lived capability for our multipart endpoint only.
function signature(actor: Actor, id: string, files: Files, batch: string) {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new HiringError(503, "Upload signing is not configured.");
  return createHmac("sha256", secret)
    .update(JSON.stringify(["hiring-upload", actor.tenantId, actor.id, id, batch, files.map(f => [f.name.replace(/%22/g, '"'), f.size])]))
    .digest("base64url");
}

export function signTicket(actor: Actor, id: string, files: Files) {
  const batch = Date.now() + "." + randomUUID();
  return batch + "." + signature(actor, id, files, batch);
}

export function verifyTicket(actor: Actor, id: string, files: Files, ticket: unknown) {
  const invalid = new HiringError(403, "Invalid or expired upload ticket. Please retry.");
  if (typeof ticket !== "string" || !/^\d{13}\.[a-f0-9-]{36}\.[\w-]{43}$/.test(ticket)) throw invalid;
  const [time, nonce, supplied] = ticket.split(".");
  const age = Date.now() - Number(time);
  const expected = signature(actor, id, files, time + "." + nonce);
  if (age < 0 || age > expiresIn * 1000 || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    throw invalid;
  }
  return time + "_" + nonce;
}
