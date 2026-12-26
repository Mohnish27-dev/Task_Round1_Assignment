import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { DeleteObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { authenticator } from "otplib";
import { mockGroq, resumePptx } from "../recommendation/fixtures.js";
import { resumePdf } from "../recommendation/pdf.js";

// Use a freshly migrated schema, local Keycloak and local S3-compatible storage.
// Only the provider transport is simulated. No candidate data leaves localhost.
// Users are registered through the API and removed from Keycloak at the end.
const database = new URL(process.env.DATABASE_URL!);
for (const url of [database, new URL(process.env.KEYCLOAK_URL!), new URL(process.env.S3_ENDPOINT!)]) {
  assert(["localhost", "127.0.0.1"].includes(url.hostname), "E2E requires local services");
}
const schema = "eval_" + randomUUID().replaceAll("-", "");
database.searchParams.set("schema", schema);
process.env.DATABASE_URL = database.href;
process.env.GROQ_API_KEY = "fixture";
process.env.RECOMMENDATION_WORKER = "off"; // batches are driven below
const http = globalThis.fetch;
let simulateOutage = false;
let providerDelay = 0;
let quota: { tokens: number; capacity: number; perSecond: number; cost: number; updated: number; rejected: number } | undefined;
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith("https://api.groq.com/")) return http(url, init);
  if (simulateOutage) return new Promise((_, reject) => {
    init!.signal!.addEventListener("abort", () => reject(new Error("Deadline")), { once: true });
  });
  if (quota) {
    // Continuous refill, where Retry-After covers only the next call and not a whole profile.
    const now = Date.now();
    quota.tokens = Math.min(quota.capacity, quota.tokens + (now - quota.updated) / 1000 * quota.perSecond);
    quota.updated = now;
    if (quota.tokens < quota.cost) {
      quota.rejected++;
      const seconds = Math.ceil((quota.cost - quota.tokens) / quota.perSecond);
      return new Response("{}", { status: 429, headers: { "Retry-After": String(seconds) } });
    }
    quota.tokens -= quota.cost;
  }
  if (providerDelay) await new Promise(resolve => setTimeout(resolve, providerDelay));
  return mockGroq()(url, init);
};
const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT, region: process.env.S3_AWS_REGION, forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
});
const { default: prisma } = await import("../../src/config/prisma/prisma.js");
const { processBatch, startRecommendations } = await import("../../src/services/recommendationQueue.js");
const { warmPdfWorkers } = await import("../../src/recommendation/pdf.js");
const serve = process.argv.includes("--serve");
const realm = process.env.KEYCLOAK_URL + "/realms/" + process.env.KEYCLOAK_REALM;
type Account = { username: string; password: string; totpSecret: string };
const accounts = {} as Record<"vendor" | "manager", Account>;
let base: string;
const durations: number[] = [];
async function request(path: string, status: number, cookie = "", body?: object, method?: string) {
  const started = performance.now();
  const form = body instanceof FormData;
  const res = await http(base + path, {
    headers: { cookie, ...(!form && body ? { "Content-Type": "application/json" } : {}) },
    body: form ? body : JSON.stringify(body),
    method: method || (body ? "POST" : "GET"),
  });
  assert.equal(res.status, status, path + " returned " + res.status);
  durations.push(performance.now() - started);
  return res;
}

/** Waits for the server's background copy, which starts within half a second of an upload. */
async function filesStored() {
  for (const until = Date.now() + 15_000; await prisma.stagedFile.count();) {
    assert(Date.now() < until, "Files did not reach S3");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as import("node:net").AddressInfo;
  probe.close();
  return port;
}

const seed = () => execFileSync(process.execPath, ["--import", "tsx", "src/scripts/seedOpenings.ts"], { encoding: "utf8" });

async function register(name: "vendor" | "manager", tenantId: string) {
  const username = name + "-" + schema.slice(5, 17);
  const password = randomUUID();
  const send = (body: object) => http(base + "/v1/auth/register", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const account = {
    username, email: username + "@example.test", password, firstName: "Test", lastName: name,
    phoneNumber: "+12345678900", tenantId, department: "Sales",
    role: name === "vendor" ? "IT_VENDOR" : "HIRING_MANAGER",
  };
  assert.equal((await send({ ...account, role: "OWNER" })).status, 400);
  const response = await send(account);
  assert.equal(response.status, 201);
  const { otpAuthUrl } = await response.json();
  accounts[name] = { username, password, totpSecret: new URL(otpAuthUrl).searchParams.get("secret")! };
  assert.equal((await send(account)).status, 400, "A username can be registered once");
}

async function login(name: "vendor" | "manager") {
  const { username, password, totpSecret } = accounts[name];
  await request("/v1/auth/verify-login", 401, "", { usernameOrEmail: username, password: "wrong" });
  const response = await request("/v1/auth/verify-login", 200, "", { usernameOrEmail: username, password });
  const temp = response.headers.getSetCookie()[0].split(";")[0];
  assert(temp.startsWith("temp_token="));
  await request("/v1/auth/user", 401, temp);
  await request("/v1/auth/verify-totp", 401, temp, { totp: "000000" === authenticator.generate(totpSecret) ? "111111" : "000000" });
  const auth = await request("/v1/auth/verify-totp", 200, temp, { totp: authenticator.generate(totpSecret) });
  return auth.headers.getSetCookie().filter(s => !s.startsWith("temp_token")).map(s => s.split(";")[0]).join("; ");
}

async function removeAccounts() {
  const users = await prisma.user.findMany({ where: { externalId: { not: null } }, select: { externalId: true } });
  if (!users.length) return;
  const { getAdminToken } = await import("../../src/utils/keycloak/getAdminToken.js");
  const headers = { Authorization: "Bearer " + await getAdminToken() };
  for (const { externalId } of users) {
    const response = await http(realm.replace("/realms/", "/admin/realms/") + "/users/" + externalId, { method: "DELETE", headers });
    if (!response.ok) console.error("Could not remove Keycloak user " + externalId);
  }
}

async function runLoad(batches: number, limit: number) {
  const vendor = await login("vendor");
  const { openings } = await (await request("/vendor/openings?page=1&limit=" + limit, 200, vendor)).json();
  const known = new Set((await prisma.hiringProfile.findMany({ select: { id: true } })).map(row => row.id));
  await Promise.all(openings.map(async ({ id }: { id: string }) => {
    const path = "/vendor/openings/" + id + "/profiles/";
    for (let batch = 0; batch < batches; batch++) {
      const files = Array.from({ length: 5 }, (_, i) => i % 2
        ? { name: "Load " + i + ".pdf", bytes: resumePdf() } : { name: "Load " + i + ".pptx", bytes: resumePptx() });
      const { ticket } = await (await request(path + "presign", 200, vendor, {
        files: files.map(({ name, bytes }) => ({ name, size: bytes.length })),
      })).json();
      const form = new FormData();
      form.set("ticket", ticket);
      for (const { name, bytes } of files) form.append("files", new Blob([new Uint8Array(bytes)]), name);
      await request(path + "upload", 201, vendor, form);
    }
  }));
  await warmPdfWorkers(4);
  let jobs = 0;
  const giveUp = Date.now() + 60_000;
  while (await prisma.hiringProfile.count({ where: { isDeleted: false, recommendationState: { in: ["PENDING", "PROCESSING"] } } })) {
    assert(Date.now() < giveUp, "The queue did not drain");
    const count = await processBatch();
    jobs += count;
    if (!count) await new Promise(resolve => setTimeout(resolve, 100));
  }
  const rows = await prisma.hiringProfile.findMany({ where: { recommendationState: "COMPLETED" } });
  return { jobs, latencies: rows.filter(row => !known.has(row.id)).map(row => row.recommendationLatencyMs!) };
}

try {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  const tenantId = seed().match(/tenantId: (\S+)/)![1];
  await warmPdfWorkers(2);
  // The setup guide copies this key from the Keycloak console.
  process.env.KEYCLOAK_RS256_SIG = (await (await http(realm)).json()).public_key;
  process.env.PORT = serve ? "5000" : String(await freePort());
  base = "http://127.0.0.1:" + process.env.PORT + "/api";
  await import("../../src/index.js");
  for (const until = Date.now() + 5000; !(await http(base).catch(() => null));) {
    assert(Date.now() < until, "The server did not start");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await request("/vendor/openings", 401);
  await request("/v1/hiring-manager/openings", 401, "access_token=forged");
  await register("manager", tenantId);
  await register("vendor", tenantId);
  for (let i = 0; i < 2; i++) assert.match(seed(), /Openings ready/);
  const vendor = await login("vendor");
  const manager = await login("manager");
  await request("/hiring-manager/openings", 403, vendor);
  await request("/v1/vendor/openings", 403, manager);
  const listing = await (await request("/vendor/openings?page=1&limit=2", 200, vendor)).json();
  assert.equal(listing.total, 12);
  assert.equal(listing.openings.length, 2);
  const id = listing.openings[0].id;
  const detail = "/vendor/openings/" + id;
  const managerPath = "/hiring-manager/openings/" + id + "/profiles";
  const batch = [["Example.pptx", resumePptx()], ["Withdraw.pdf", resumePdf()]] as const;
  const { ticket, uploadUrl } = await (await request(detail + "/profiles/presign", 200, vendor, {
    files: batch.map(([name, bytes]) => ({ name, size: bytes.length })),
  })).json();
  const form = new FormData();
  form.set("ticket", ticket);
  for (const [name, bytes] of batch) form.append("files", new Blob([new Uint8Array(bytes)]), name);
  const submitted = await (await request(uploadUrl.slice(4), 201, vendor, form)).json();
  const file = submitted.profiles.find((p: any) => p.fileName === "Example.pptx");
  const pdf = submitted.profiles.find((p: any) => p.fileName === "Withdraw.pdf");
  await request(uploadUrl.slice(4), 409, vendor, form);
  assert.equal(await prisma.hiringProfile.count(), 2);
  assert.equal((await Promise.all([processBatch(), processBatch()])).reduce((a,b) => a+b), 2);
  assert.equal(await processBatch(), 0);
  const view = await (await request(managerPath, 200, manager)).json();
  assert.equal(view.total, 2);
  for (const p of view.profiles) {
    assert.equal(p.recommendationState, "COMPLETED");
    assert.equal(p.badge, "RECOMMENDED");
    assert(p.recommendationLatencyMs <= 1500);
  }
  const saved = await prisma.hiringProfile.findUniqueOrThrow({ where: { id: file.id } });
  assert.equal(saved.recommendationScore, 1);
  assert(saved.recommendationMetadata && saved.recommendedAt);
  await filesStored();
  const stored = await s3.send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET_NAME, Key: saved.s3Key }));
  assert.equal(stored.ContentLength, resumePptx().length);
  assert.equal((await http(process.env.S3_ENDPOINT + "/" + process.env.S3_BUCKET_NAME + "/" + saved.s3Key)).status, 403);
  const own = await (await request(detail, 200, vendor)).text();
  assert.doesNotMatch(own, /recommend|confidence|badge|s3Key/i);
  const preview = await request("/vendor/profiles/" + pdf.id + "/preview", 200, vendor);
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), resumePdf());
  await request("/vendor/profiles/" + pdf.id, 204, vendor, undefined, "DELETE");
  await request("/hiring-manager/profiles/" + pdf.id + "/preview", 404, manager);
  const action = "/hiring-manager/profiles/" + file.id;
  await request(action + "/shortlist", 403, vendor, {});
  await request(action + "/shortlist", 200, manager, {});
  await request(action + "/reject", 409, manager, {});
  const decision = await prisma.hiringProfile.findUniqueOrThrow({ where: { id: file.id } });
  assert.equal(decision.status, "SHORTLISTED");
  assert.equal(decision.shortlistedBy, (await (await request("/v1/auth/user", 200, manager)).json()).id);

  // Change membership while the very same signed token remains valid.
  const account = await prisma.user.findUniqueOrThrow({ where: { username: accounts.vendor.username } });
  const other = await prisma.$transaction(async tx => {
    const tenantId = account.tenantId!;
    const manager = await tx.user.create({ data: { email: "other-manager@example.test", role: "HIRING_MANAGER", tenantId } });
    const vendor = await tx.user.create({ data: { email: "other-vendor@example.test", role: "IT_VENDOR", tenantId } });
    return tx.opening.create({ data: {
      title: "Other opening", requiredSkills: ["TypeScript"], experienceMin: 2, tenantId,
      hiringManagerId: manager.id,
      hiringProfiles: { create: { uploadedBy: vendor.id, s3Key: schema + "/fixture", fileName: "Private.pdf" } },
    }, include: { hiringProfiles: true } });
  });
  const privateProfile = other.hiringProfiles[0].id;
  await request("/hiring-manager/openings/" + other.id + "/profiles", 404, manager);
  await request("/hiring-manager/profiles/" + privateProfile + "/reject", 404, manager, {});
  await request("/vendor/profiles/" + privateProfile + "/preview", 404, vendor);
  assert.equal((await (await request("/vendor/openings/" + other.id, 200, vendor)).json()).total, 0);
  await prisma.$transaction([prisma.opening.update({
    where: { id: other.id }, data: { hiringProfiles: { deleteMany: {} } },
  })]);

  const stale = await prisma.$transaction(async tx => tx.hiringProfile.create({
    data: {
      openingId: id, uploadedBy: account.id, fileName: "Stale.pptx",
      s3Key: saved.s3Key + ".stale", recommendationState: "PROCESSING",
      claimedAt: new Date(Date.now() - 60_000), stagedFile: { create: { content: resumePptx() } },
    },
  }));
  simulateOutage = true;
  assert.equal(await processBatch(), 1);
  const deferred = await prisma.hiringProfile.findUniqueOrThrow({ where: { id: stale.id } });
  assert.equal(deferred.recommendationState, "PENDING");
  assert(deferred.nextAttemptAt! > new Date());
  assert.equal(await processBatch(), 0, "A deferred profile must wait for its next attempt");
  const setJob = (data: object) => prisma.$transaction([prisma.hiringProfile.update({ where: { id: stale.id }, data })]);
  await setJob({ nextAttemptAt: new Date(Date.now() - 1000), recommendationAttempts: 5 });
  assert.equal(await processBatch(), 1);
  simulateOutage = false;
  const failed = await prisma.hiringProfile.findUniqueOrThrow({ where: { id: stale.id } });
  assert.equal(failed.recommendationState, "FAILED");
  assert(failed.recommendationLatencyMs! >= 1400 && failed.recommendationLatencyMs! < 2000);
  assert.equal(failed.recommendationScore, null);
  assert.equal(failed.recommendationMetadata, null);
  // A job that keeps crashing its worker stops being reclaimed.
  await setJob({ recommendationState: "PROCESSING", claimedAt: new Date(Date.now() - 60_000), recommendationAttempts: 6 });
  assert.equal(await processBatch(), 0);
  assert.equal((await prisma.hiringProfile.findUniqueOrThrow({ where: { id: stale.id } })).recommendationState, "FAILED");
  await setJob({ recommendationState: "PROCESSING", claimedAt: new Date(Date.now() - 60_000), recommendedAt: new Date() });
  assert.equal(await processBatch(), 0);
  assert.equal((await prisma.hiringProfile.findUniqueOrThrow({ where: { id: stale.id } })).recommendationState, "COMPLETED");
  // Re-running a completed profile keeps its result visible and stores the same one again.
  execFileSync(process.execPath, ["--import", "tsx", "src/scripts/retryRecommendation.ts", String(file.id)]);
  assert.equal((await prisma.hiringProfile.findUniqueOrThrow({ where: { id: file.id } })).recommendationScore, 1);
  assert.equal(await processBatch(), 1);
  const rerun = await prisma.hiringProfile.findUniqueOrThrow({ where: { id: file.id } });
  assert.deepEqual([rerun.recommendationState, rerun.recommendationScore, rerun.status], ["COMPLETED", 1, "SHORTLISTED"]);
  await filesStored();
  await s3.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET_NAME, Key: stale.s3Key }));
  await prisma.$transaction([prisma.hiringProfile.delete({ where: { id: stale.id } })]);
  await prisma.$transaction(async tx => {
    const tenant = await tx.tenants.create({ data: { companyName: "Isolated" } });
    await tx.user.update({ where: { id: account.id }, data: { tenantId: tenant.tenantId } });
  });
  await request(detail, 404, vendor);
  await request("/vendor/profiles/" + file.id + "/preview", 404, vendor);
  const setUser = (data: object) => prisma.$transaction([prisma.user.update({ where: { id: account.id }, data })]);
  await setUser({ tenantId: account.tenantId, role: "BUSINESS_USER" });
  await request(detail, 403, vendor);
  await setUser({ role: account.role });
  await request(detail, 200, vendor);
  // The largest batch the API accepts must also be answered in time.
  const large = Array.from({ length: 5 }, (_, i) => ({ name: "Large " + i + ".pdf", bytes: Buffer.alloc(5 * 1024 * 1024, " ") }));
  for (const { bytes } of large) { bytes.write("%PDF-1.7"); bytes.write("%%EOF", bytes.length - 5); }
  const largeTicket = (await (await request(detail + "/profiles/presign", 200, vendor, {
    files: large.map(({ name, bytes }) => ({ name, size: bytes.length })),
  })).json()).ticket;
  const largeForm = new FormData();
  largeForm.set("ticket", largeTicket);
  for (const { name, bytes } of large) largeForm.append("files", new Blob([new Uint8Array(bytes)]), name);
  const { profiles: largeProfiles } = await (await request(detail + "/profiles/upload", 201, vendor, largeForm)).json();
  console.log(JSON.stringify({ event: "upload.largest", files: 5, mib: 25, ms: Math.round(durations.at(-1)!) }));
  await filesStored();
  // They hold no resume. Withdraw them so that the queue measurements below ignore them.
  for (const { id } of largeProfiles) await request("/vendor/profiles/" + id, 204, vendor, undefined, "DELETE");
  durations.sort((a, b) => a - b);
  console.log(JSON.stringify({ event: "http.timing", count: durations.length,
    p95Ms: durations[Math.ceil(durations.length * 0.95) - 1], maxMs: durations.at(-1) }));
  assert(durations.at(-1)! < 2000);
  console.log("PASS HTTP, Keycloak, PostgreSQL, local S3, ownership, lease recovery, timeout and decisions");
  if (process.argv.includes("--load")) {
    // 100 profiles through HTTP, PostgreSQL, S3 and the queue. Each profile makes two
    // provider calls with a fixed simulated delay, so this is not a live Groq figure.
    providerDelay = 300;
    const { jobs, latencies } = await runLoad(4, 5);
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.ceil(latencies.length * 0.95) - 1];
    console.log(JSON.stringify({ event: "queue.benchmark", provider: "mock", providerDelay, storage: "local-s3",
      count: latencies.length, p95Ms: p95, maxMs: latencies.at(-1) }));
    assert.equal(jobs, 100);
    assert.equal(latencies.length, 100);
    assert(p95 < 2000 && latencies.at(-1)! <= 1500);
    console.log("PASS 100 profiles within the latency limits");
  }
  if (process.argv.includes("--quota")) {
    // A profile costs 4 units. The bucket starts with 6 and refills one per second.
    quota = { tokens: 6, capacity: 6, perSecond: 1, cost: 2, updated: Date.now(), rejected: 0 };
    const started = performance.now();
    const { latencies } = await runLoad(1, 1);
    assert(quota.rejected > 0);
    assert.equal(latencies.length, 5);
    console.log(JSON.stringify({ event: "queue.rate_limited", completed: 5, rejectedCalls: quota.rejected,
      seconds: Math.round((performance.now() - started) / 1000) }));
    console.log("PASS every profile completes under a continuously refilled quota");
    quota = undefined;
  }
  if (serve) {
    // Keeps the API and the queue running with the simulated provider, for a browser.
    const stop = startRecommendations();
    console.log(JSON.stringify({ event: "e2e.ready", accounts }));
    await once(createInterface({ input: process.stdin }), "line");
    await stop();
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await removeAccounts().catch(error => console.error("Keycloak cleanup failed", error.message));
  await filesStored().catch(error => console.error(error.message));
  const objects = await prisma.hiringProfile.findMany({ select: { s3Key: true } }).catch(() => []);
  await Promise.all(objects.map(({ s3Key }) =>
    s3.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET_NAME, Key: s3Key }))));
  s3.destroy();
  // This identifier is generated locally above, never supplied by an environment variable.
  await prisma.$transaction([prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE')]);
  await prisma.$disconnect();
}
// The server keeps listening until the process ends.
process.exit();
