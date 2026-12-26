import "dotenv/config";
import type { Prisma } from "@prisma/client";
import prisma from "../config/prisma/prisma.js";

// Re-running is idempotent. The queue replaces the whole result in one write, so an
// earlier recommendation stays in place until its successor commits.
const argument = process.argv[2];
const id = Number(argument);
let where: Prisma.hiringProfileWhereInput;
if (argument === "--failed") where = { recommendationState: "FAILED" };
else if (Number.isSafeInteger(id) && id > 0) where = { id, recommendationState: { in: ["FAILED", "COMPLETED"] } };
else throw new Error("Provide a positive profile ID or --failed");

try {
  const [result] = await prisma.$transaction([prisma.hiringProfile.updateMany({
    where: { ...where, isDeleted: false },
    data: { recommendationState: "PENDING", recommendationAttempts: 0, nextAttemptAt: null },
  })]);
  console.info(JSON.stringify({ event: "recommendation.retry", queued: result.count }));
} finally {
  await prisma.$disconnect();
}
