import prisma from "../config/prisma/prisma.js";
import { validator } from "../utils/validation/validator.js";

export class HiringError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export const openingId = validator<string>({ type: "string", pattern: "^[\\w-]{1,128}$" });
const digits = validator<string>({ type: "string", pattern: "^[1-9]\\d{0,9}$" });
const databaseId = validator<number>({ type: "integer", maximum: 2147483647 });
export const profileId = (value: unknown) => databaseId(Number(digits(value)));

export type Actor = { id: string; tenantId: string; role: "IT_VENDOR" | "HIRING_MANAGER" };
const validActor = validator<Actor>({
  type: "object", required: ["id", "tenantId", "role"],
  properties: {
    id: { type: "string", minLength: 1 },
    tenantId: { type: "string", pattern: "^[\\w-]{1,128}$" },
    role: { enum: ["IT_VENDOR", "HIRING_MANAGER"] },
  },
});

/**
 * The shared authentication middleware caches users for five minutes. Read role and tenant
 * again here, so that a changed role or a moved user loses access on the next request.
 */
export async function currentActor(id: unknown, role: Actor["role"]): Promise<Actor> {
  const user = typeof id === "string"
    ? await prisma.user.findUnique({ where: { id }, select: { id: true, tenantId: true, role: true } }) : null;
  if (!user?.tenantId || user.role !== role) throw new HiringError(403, "Access denied.");
  return validActor(user);
}

export function openingScope(actor: Actor) {
  return {
    tenantId: actor.tenantId,
    ...(actor.role === "HIRING_MANAGER" ? { hiringManagerId: actor.id } : {}),
  };
}

export function visibleProfiles(actor: Actor) {
  return {
    isDeleted: false,
    ...(actor.role === "IT_VENDOR" ? { uploadedBy: actor.id } : {}),
  };
}

export function profileScope(actor: Actor, id: number) {
  return { id, ...visibleProfiles(actor), opening: openingScope(actor) };
}

export const vendorFields = {
  id: true, fileName: true, openingId: true, submittedAt: true, status: true,
} as const;
