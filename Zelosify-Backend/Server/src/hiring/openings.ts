import { Prisma } from "@prisma/client";
import prisma from "../config/prisma/prisma.js";
import { decision } from "../recommendation/scoring.js";
import { validator } from "../utils/validation/validator.js";
import { type Actor, HiringError, openingScope, vendorFields, visibleProfiles } from "./access.js";

type Page = { page: number; limit: number };
type RawPage = { page?: string; limit?: string };
const paging = {
  page: { type: "string", pattern: "^[1-9]\\d{0,5}$" },
  limit: { type: "string", pattern: "^([1-9]\\d?|1\\d\\d|200)$" },
};
const pageQuery = validator<RawPage>({ type: "object", additionalProperties: false, properties: paging });
const searchQuery = validator<RawPage & { search?: string }>({
  type: "object", additionalProperties: false,
  properties: { ...paging, search: { type: "string", pattern: "^\\s*(\\S(.{0,98}\\S)?)?\\s*$", maxLength: 200, not: { type: "string", pattern: "\\u0000" } } },
});

export function detailQuery(query: unknown): Page {
  const { page = 1, limit = 100 } = pageQuery(query);
  return { page: Number(page), limit: Number(limit) };
}

export function listQuery(query: unknown): Page & { search?: string } {
  const { page = 1, limit = 20, search } = searchQuery(query);
  return { page: Number(page), limit: Number(limit), search: search?.trim() };
}

const managerFields = {
  ...vendorFields, recommended: true, recommendedAt: true, recommendationScore: true,
  recommendationConfidence: true, recommendationLatencyMs: true, recommendationState: true,
  recommendationReason: true, recommendationVersion: true,
} as const;

function openingFields(actor: Actor) {
  return {
    id: true, title: true, description: true, location: true, contractType: true,
    experienceMin: true, experienceMax: true, requiredSkills: true, postedDate: true,
    expectedCompletionDate: true, actionDate: true, status: true,
    hiringManager: { select: { firstName: true, lastName: true, username: true, tenantId: true } },
    _count: { select: { hiringProfiles: { where: visibleProfiles(actor) } } },
  } as const;
}

type Opening = Prisma.OpeningGetPayload<{ select: ReturnType<typeof openingFields> }>;

function presentOpening({ hiringManager, _count, ...opening }: Opening, actor: Actor) {
  const { firstName, lastName, username, tenantId } = hiringManager;
  const name = [firstName, lastName].filter(Boolean).join(" ") || username;
  return {
    ...opening, profilesCount: _count.hiringProfiles,
    hiringManagerName: tenantId === actor.tenantId && name ? name : "Hiring manager",
  };
}

export async function listOpenings(actor: Actor, { page, limit, search }: ReturnType<typeof listQuery>) {
  const filter = { contains: search?.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
  const where: Prisma.OpeningWhereInput = {
    ...openingScope(actor),
    ...(actor.role === "IT_VENDOR" && { status: "OPEN" }),
    ...(search && { OR: [{ title: filter }, { location: filter }] }),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.opening.findMany({
      where, select: openingFields(actor), skip: (page - 1) * limit, take: limit,
      orderBy: [{ postedDate: "desc" }, { id: "asc" }],
    }),
    prisma.opening.count({ where }),
  ], { isolationLevel: "RepeatableRead" });
  return { openings: rows.map(row => presentOpening(row, actor)), total, page, limit };
}

export async function openingDetails(actor: Actor, id: string, { page, limit }: Page) {
  const { opening, profiles } = await prisma.$transaction(async tx => {
    const row = await tx.opening.findFirst({
      where: { ...openingScope(actor), id }, select: openingFields(actor),
    });
    if (!row) throw new HiringError(404, "Opening not found.");
    const query = {
      where: { openingId: id, opening: openingScope(actor), ...visibleProfiles(actor) },
      skip: (page - 1) * limit, take: limit,
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
    } satisfies Prisma.hiringProfileFindManyArgs;
    const profiles = actor.role === "IT_VENDOR"
      ? await tx.hiringProfile.findMany({ ...query, select: vendorFields })
      : (await tx.hiringProfile.findMany({ ...query, select: managerFields })).map(profile => ({
        ...profile,
        badge: profile.recommendationScore === null ? null : decision(profile.recommendationScore),
      }));
    return { opening: presentOpening(row, actor), profiles };
  }, { isolationLevel: "RepeatableRead", maxWait: 600, timeout: 1200 });
  return { opening, profiles, total: opening.profilesCount, page, limit };
}
