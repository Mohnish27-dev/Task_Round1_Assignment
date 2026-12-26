import prisma from "../config/prisma/prisma.js";
import { pptxSlides } from "../recommendation/pptx.js";
import { type Actor, HiringError, openingScope, vendorFields } from "./access.js";
import { contentType } from "./storage.js";
import { expiresIn, manifest, signTicket, verifyTicket } from "./ticket.js";

async function requireOpen(actor: Actor, id: string) {
  const opening = await prisma.opening.findFirst({
    where: { ...openingScope(actor), id }, select: { status: true },
  });
  if (!opening) throw new HiringError(404, "Opening not found.");
  if (opening.status !== "OPEN") throw new HiringError(409, "Opening is no longer accepting profiles.");
}

export async function presign(actor: Actor, id: string, body: unknown) {
  const { files } = manifest(body);
  await requireOpen(actor, id);
  return { ticket: signTicket(actor, id, files), expiresIn };
}

function validateFile({ originalname, mimetype, buffer }: Express.Multer.File) {
  const type = contentType(originalname);
  if (mimetype !== type && mimetype !== "application/octet-stream") {
    throw new HiringError(415, "File type does not match its extension.");
  }
  if (type === "application/pdf") {
    if (!buffer.subarray(0, 5).equals(Buffer.from("%PDF-")) || !buffer.subarray(-1024).includes("%%EOF")) {
      throw new HiringError(415, "Invalid PDF file.");
    }
  } else {
    try { pptxSlides(buffer); }
    catch { throw new HiringError(415, "Invalid or unsupported PowerPoint file."); }
  }
}

export async function submit(actor: Actor, id: string, files: Express.Multer.File[], ticket: unknown) {
  const parsed = manifest({
    files: files.map(f => ({ name: f.originalname, size: f.size })),
  });
  const batch = verifyTicket(actor, id, parsed.files, ticket);
  files.forEach(validateFile);
  await requireOpen(actor, id);

  const data = parsed.files.map(({ name }, index) => ({
    openingId: id, uploadedBy: actor.id, fileName: name,
    s3Key: [actor.tenantId, id, batch + "_" + index + "_" + name].join("/"),
  }));
  // Files and rows commit together. S3 can be slow or unavailable, so
  // src/services/fileTransfer.ts copies the files there after the response.
  return prisma.$transaction(async tx => {
    // Prevent concurrent closure/reassignment until the whole batch commits.
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Opening" WHERE id = ${id} AND "tenantId" = ${actor.tenantId}
        AND status = 'OPEN' FOR SHARE`;
    if (!rows.length) throw new HiringError(409, "Opening is no longer accepting profiles.");
    const created = await tx.hiringProfile.createManyAndReturn({ data, select: { ...vendorFields, s3Key: true } });
    const contents = new Map(data.map((row, index) => [row.s3Key, files[index].buffer]));
    await tx.stagedFile.createMany({
      data: created.map(row => ({ profileId: row.id, content: contents.get(row.s3Key)! })),
    });
    return created.map(({ s3Key, ...profile }) => profile);
    // 25 MiB normally commits in under a second. On a busy server, finishing late beats failing.
  }, { maxWait: 2000, timeout: 10_000 }).catch(error => {
    // The key contains the ticket's nonce, so a reused ticket violates its unique index.
    if (error.code === "P2002") throw new HiringError(409, "Upload ticket already used.");
    throw error;
  });
}
