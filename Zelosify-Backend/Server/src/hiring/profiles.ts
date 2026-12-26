import prisma from "../config/prisma/prisma.js";
import { pptxSlides } from "../recommendation/pptx.js";
import { type Actor, HiringError, profileScope } from "./access.js";
import { contentType, readProfileFile } from "./storage.js";

export async function preview(actor: Actor, id: number, asText: boolean) {
  // Usually well under a second. A large file on a slow connection should still open.
  const signal = AbortSignal.timeout(15_000);
  const row = await prisma.hiringProfile.findFirst({
    where: profileScope(actor, id),
    select: { fileName: true, s3Key: true, openingId: true },
  });
  if (!row || !row.s3Key.startsWith([actor.tenantId, row.openingId, ""].join("/"))) {
    throw new HiringError(404, "Profile not found.");
  }
  const type = contentType(row.fileName);
  if (asText && type === "application/pdf") throw new HiringError(400, "Use PDF preview.");
  const file = await readProfileFile(id, row.s3Key, signal)
    .catch(() => { throw new HiringError(502, "Unable to retrieve this profile."); });
  if (!asText) return { type, file };
  const text = pptxSlides(file).map((slide, index) => "Slide " + (index + 1) + "\n" + slide).join("\n\n");
  return { type: "text/plain; charset=utf-8", file: Buffer.from(text) };
}

export async function changeProfile(actor: Actor, id: number, action: "SHORTLISTED" | "REJECTED" | "DELETE") {
  if ((action === "DELETE") !== (actor.role === "IT_VENDOR")) throw new HiringError(403, "Forbidden.");
  const where = profileScope(actor, id);
  const data = action === "DELETE" ? { isDeleted: true }
    : action === "SHORTLISTED" ? { status: action, shortlistedBy: actor.id, shortlistedAt: new Date() }
    : { status: action, rejectedBy: actor.id, rejectedAt: new Date() };

  await prisma.$transaction(async tx => {
    // Compare and set: only one of delete, shortlist, and reject may win.
    const result = await tx.hiringProfile.updateMany({ where: { ...where, status: "SUBMITTED" }, data });
    if (result.count) return;
    const visible = await tx.hiringProfile.findFirst({ where, select: { id: true } });
    if (!visible) throw new HiringError(404, "Profile not found.");
    throw new HiringError(409, "This profile has already been reviewed.");
  }, { maxWait: 600, timeout: 1200 });
  return { id, status: action };
}
