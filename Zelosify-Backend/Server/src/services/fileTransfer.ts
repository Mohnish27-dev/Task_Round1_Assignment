import prisma from "../config/prisma/prisma.js";
import { storeProfile } from "../hiring/storage.js";
import { setTimeout as sleep } from "node:timers/promises";

const concurrency = 4;
const transferMs = 60_000;
const retryMs = 30_000;

async function transfer(profileId: number) {
  const staged = await prisma.stagedFile.findUnique({
    where: { profileId }, include: { profile: { select: { s3Key: true, fileName: true } } },
  });
  if (!staged) return;
  const started = performance.now();
  const latency = () => Math.round(performance.now() - started);
  try {
    await storeProfile(staged.profile.s3Key, staged.profile.fileName, staged.content, AbortSignal.timeout(transferMs));
    await prisma.stagedFile.deleteMany({ where: { profileId } });
    console.info(JSON.stringify({ event: "profile.stored", id: profileId, latency: latency() }));
  } catch (error) {
    // The file stays in the database, where previews and the agent can still read it.
    const { name, $metadata } = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    console.error(JSON.stringify({
      event: "profile.store.deferred", id: profileId, latency: latency(), error: name, status: $metadata?.httpStatusCode,
    }));
    await prisma.stagedFile.updateMany({ where: { profileId }, data: { nextAttemptAt: new Date(Date.now() + retryMs) } });
  }
}

/**
 * Copies submitted files from the database to S3. A crash or a second server only
 * repeats a copy, which is harmless, so this needs no lease.
 */
export async function transferBatch() {
  const rows = await prisma.stagedFile.findMany({
    where: { nextAttemptAt: { lte: new Date() } }, orderBy: { profileId: "asc" }, take: concurrency,
    select: { profileId: true },
  });
  const results = await Promise.allSettled(rows.map(row => transfer(row.profileId)));
  if (results.some(result => result.status === "rejected")) throw new Error("Uncommitted transfers");
  return rows.length;
}

export function startFileTransfers() {
  let stopped = false;
  async function poll() {
    while (!stopped) {
      try {
        if (await transferBatch() === 0) await sleep(500);
      } catch {
        console.error(JSON.stringify({ event: "profile.transfer.failed" }));
        await sleep(1000);
      }
    }
  }
  const running = poll();
  return () => { stopped = true; return running; };
}
