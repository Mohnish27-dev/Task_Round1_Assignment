import prisma from "../config/prisma/prisma.js";
import { readProfileFile } from "../hiring/storage.js";
import { recommend, RecommendationError, RECOMMENDATION_VERSION } from "../recommendation/index.js";
import { warmPdfWorkers } from "../recommendation/pdf.js";
import { setTimeout as sleep } from "node:timers/promises";

// Lower this when the provider plan allows few requests per minute.
const concurrency = Math.min(8, Math.max(1, Math.trunc(Number(process.env.RECOMMENDATION_CONCURRENCY)) || 4));
const deadlineMs = 1500;
const loadMs = 10_000;
const maxAttempts = 6;
const leaseMs = 30_000;

// Every attempt has its own 1500 ms budget, which starts once the file is loaded. Waiting happens between attempts, in the database.
const backoff = (attempt: number, retryAfterMs: number) =>
  Math.min(120_000, Math.max(retryAfterMs, 1000 * 2 ** attempt)) + Math.floor(Math.random() * 500);

// A 429 applies to the account, not to one profile, so the whole queue pauses. Retry-After
// may restore only enough quota for one call while a profile needs several. Each further
// 429 therefore doubles the pause, and one profile at a time runs until quota recovers.
let pausedUntil = 0;
let strikes = 0;
const maxStrikes = 12;
const longestPause = 60 * 60_000;

// The submitted row is also the durable job. Hold a lock only to acquire its
// lease. A crashed worker cannot later overwrite the next worker's result.
async function claimBatch(limit: number) {
  return prisma.$transaction(async tx => {
    // A profile that repeatedly takes its worker down must not be reclaimed forever.
    const abandoned = {
      recommendationState: "PROCESSING", recommendationAttempts: { gte: maxAttempts },
      claimedAt: { lt: new Date(Date.now() - leaseMs) },
    } as const;
    await tx.hiringProfile.updateMany({
      where: { ...abandoned, recommendedAt: null }, data: { recommendationState: "FAILED", claimedAt: null },
    });
    // A re-run keeps its earlier recommendation.
    await tx.hiringProfile.updateMany({
      where: { ...abandoned, recommendedAt: { not: null } }, data: { recommendationState: "COMPLETED", claimedAt: null },
    });
    const rows = await tx.$queryRaw<{ id: number }[]>`
      SELECT id FROM "hiringProfile" WHERE NOT "isDeleted" AND (
        ("recommendationState" = 'PENDING' AND
         ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))) OR
        ("recommendationState" = 'PROCESSING' AND
         "claimedAt" < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '30 seconds')
      ) ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
    if (!rows.length) return [];
    const ids = rows.map(row => row.id);
    await tx.hiringProfile.updateMany({
      where: { id: { in: ids } },
      data: {
        recommendationState: "PROCESSING", claimedAt: new Date(), nextAttemptAt: null,
        recommendationAttempts: { increment: 1 },
      },
    });
    return tx.hiringProfile.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, fileName: true, s3Key: true, claimedAt: true, recommendationAttempts: true, recommendedAt: true,
        opening: { select: {
          id: true, tenantId: true, title: true, location: true,
          experienceMin: true, experienceMax: true, requiredSkills: true,
        } },
      },
    });
  });
}

type Outcome = { completed?: boolean; rateLimited?: boolean; retryAfterMs?: number };

async function processProfile(job: Awaited<ReturnType<typeof claimBatch>>[number]): Promise<Outcome> {
  let started = performance.now();
  const elapsed = () => Math.ceil(performance.now() - started);
  const { id, claimedAt, s3Key, fileName, recommendationAttempts: attempt } = job;
  const { tenantId, id: openingId, ...opening } = job.opening;
  const where = { id, claimedAt, isDeleted: false, recommendationState: "PROCESSING" as const };
  let result: Awaited<ReturnType<typeof recommend>>;
  try {
    if (!s3Key.startsWith(tenantId + "/" + openingId + "/")) throw new Error("Invalid file scope");
    // New submissions load from the database in milliseconds, re-runs from S3.
    const file = await readProfileFile(id, s3Key, AbortSignal.timeout(loadMs))
      .catch(() => { throw new RecommendationError("Unable to retrieve resume", true); });
    console.info(JSON.stringify({ event: "profile.loaded", id, loadMs: elapsed() }));
    started = performance.now();
    const signal = AbortSignal.timeout(deadlineMs);
    result = await recommend({ profileId: id, opening, fileName, signal, loadFile: async () => file });
    if (signal.aborted || elapsed() > deadlineMs) throw new RecommendationError("Recommendation timed out", true);
  } catch (error) {
    const latency = elapsed();
    const { retryable, retryAfterMs, rateLimited, message } = error instanceof RecommendationError ? error
      : new RecommendationError("Unexpected failure", false);
    // With no quota for this long, let the manager review the profile without waiting.
    if (rateLimited ? strikes < maxStrikes : retryable && attempt < maxAttempts) {
      const delay = rateLimited ? 0 : backoff(attempt, retryAfterMs);
      console.warn(JSON.stringify({ event: "profile.recommendation.deferred", id, attempt, latency, delay, rateLimited, error: message }));
      await prisma.$transaction([prisma.hiringProfile.updateMany({
        where,
        data: {
          claimedAt: null, recommendationState: "PENDING", nextAttemptAt: new Date(Date.now() + delay),
          // Waiting for quota is not a failed attempt.
          ...(rateLimited && { recommendationAttempts: { decrement: 1 } }),
        },
      })]);
      return { rateLimited, retryAfterMs };
    }
    console.error(JSON.stringify({ event: "profile.recommendation.failed", id, attempt, latency, error: message }));
    await prisma.$transaction([prisma.hiringProfile.updateMany({
      where,
      // A failed re-run leaves the earlier recommendation exactly as it was.
      data: job.recommendedAt ? { claimedAt: null, recommendationState: "COMPLETED" }
        : { claimedAt: null, recommendationState: "FAILED", recommendationLatencyMs: latency },
    })]);
    return { rateLimited, retryAfterMs };
  }
  await prisma.$transaction([prisma.hiringProfile.updateMany({
    where,
    data: {
      recommendationState: "COMPLETED", claimedAt: null, recommendedAt: new Date(),
      recommendationLatencyMs: elapsed(), recommendationVersion: RECOMMENDATION_VERSION,
      recommended: result.recommended, recommendationScore: result.score,
      recommendationReason: result.reason, recommendationConfidence: result.confidence,
      recommendationMetadata: result.metadata,
    },
  })]);
  return { completed: true };
}

export async function processBatch() {
  if (Date.now() < pausedUntil) return 0;
  const jobs = await claimBatch(strikes ? 1 : concurrency);
  const results = await Promise.allSettled(jobs.map(processProfile));
  const outcomes = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
  const limited = outcomes.filter(outcome => outcome.rateLimited);
  if (limited.length) {
    strikes = Math.min(maxStrikes, strikes + 1);
    const requested = Math.max(...limited.map(outcome => outcome.retryAfterMs ?? 0));
    const pause = Math.min(longestPause, Math.max(requested, Math.min(120_000, 1000 * 2 ** strikes)));
    pausedUntil = Date.now() + pause;
    console.warn(JSON.stringify({ event: "recommendation.queue.paused", pause, strikes }));
  } else if (strikes && outcomes.some(outcome => outcome.completed)) {
    strikes--;
  }
  if (results.some(result => result.status === "rejected")) throw new Error("Uncommitted jobs");
  return jobs.length;
}

export function startRecommendations() {
  let stopped = false;
  async function poll() {
    try {
      await warmPdfWorkers(concurrency);
    } catch {
      console.error(JSON.stringify({ event: "pdf.warmup.failed" }));
    }
    while (!stopped) {
      try {
        if (await processBatch() === 0) await sleep(200);
      } catch {
        console.error(JSON.stringify({ event: "recommendation.queue.failed" }));
        await sleep(1000);
      }
    }
  }
  const running = poll();
  return () => { stopped = true; return running; };
}
