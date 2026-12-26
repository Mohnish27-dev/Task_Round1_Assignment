import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import express from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { managerRouter, vendorRouter } from "../../src/hiring/index.js";
import { resumePptx } from "../recommendation/fixtures.js";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  opening: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
  hiringProfile: {
    findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), count: vi.fn(),
    createManyAndReturn: vi.fn(),
  },
  stagedFile: { findUnique: vi.fn(), createMany: vi.fn() },
  $transaction: vi.fn(), $queryRaw: vi.fn(),
}));
const storage = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../../src/config/prisma/prisma.js", () => ({ default: db }));
vi.mock("@aws-sdk/client-s3", async importOriginal => ({
  ...await importOriginal<typeof import("@aws-sdk/client-s3")>(),
  S3Client: class { send = storage.send; },
}));

const vendor = { role: "IT_VENDOR", id: "v1", tenantId: "bruce" };
const manager = { role: "HIRING_MANAGER", id: "m1", tenantId: "bruce" };
let user: typeof vendor | undefined;
let server: Server;
let base: string;

beforeAll(async () => {
  vi.stubEnv("JWT_SECRET", "T".repeat(32));
  vi.stubEnv("S3_AWS_REGION", "us-east-1");
  vi.stubEnv("S3_BUCKET_NAME", "hiring-test");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.assign(req, { user }); next(); });
  app.use("/vendor", vendorRouter);
  app.use("/manager", managerRouter);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  user = vendor;
  db.user.findUnique.mockImplementation(async () => user);
  db.$transaction.mockImplementation(fn => Array.isArray(fn) ? Promise.all(fn) : fn(db));
  db.opening.findFirst.mockResolvedValue({
    id: "dev", status: "OPEN", _count: { hiringProfiles: 1 },
    hiringManager: { firstName: "Bruce", lastName: "Wayne", tenantId: "bruce" },
  });
  db.$queryRaw.mockResolvedValue([{ id: "dev" }]);
  storage.send.mockResolvedValue({});
  db.stagedFile.findUnique.mockResolvedValue(null);
  // Returns the inserted rows with generated IDs, in reverse order, which SQL permits.
  db.hiringProfile.createManyAndReturn.mockImplementation(async ({ data }) =>
    data.map((row: { s3Key: string; fileName: string }, index: number) => (
      { id: index + 1, fileName: row.fileName, s3Key: row.s3Key })).reverse());
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});

describe("hiring query boundaries", () => {
  it("fails closed before any query if authentication, role or tenant is missing", async () => {
    user = undefined;
    expect((await fetch(base + "/vendor/openings")).status).toBe(401);
    user = manager;
    expect((await fetch(base + "/vendor/openings/dev/profiles/upload", { method: "POST" })).status).toBe(403);
    user = vendor;
    expect((await fetch(base + "/manager/profiles/1/shortlist", { method: "POST" })).status).toBe(403);
    user = { ...vendor, tenantId: "" };
    expect((await fetch(base + "/vendor/openings")).status).toBe(403);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("uses the stored role and tenant, not the ones cached by the authentication middleware", async () => {
    db.user.findUnique.mockResolvedValue({ ...vendor, role: "HIRING_MANAGER" });
    expect((await fetch(base + "/vendor/openings")).status).toBe(403);
    db.user.findUnique.mockResolvedValue(null);
    expect((await fetch(base + "/vendor/openings")).status).toBe(403);
    expect(db.$transaction).not.toHaveBeenCalled();
    db.user.findUnique.mockResolvedValue({ ...vendor, tenantId: "moved" });
    db.opening.findMany.mockResolvedValue([]);
    db.opening.count.mockResolvedValue(0);
    expect((await fetch(base + "/vendor/openings")).status).toBe(200);
    expect(db.opening.findMany.mock.calls[0][0].where.tenantId).toBe("moved");
  });

  it.each([
    "page=0", "page=1.5", "page=-1", "limit=201", "limit=0", "page=1&page=2", "search[a]=b", "sort=title",
    "search=" + "x".repeat(101), "search=%00", "search=a%00b",
  ])("rejects the list query %s", async query => {
    expect((await fetch(base + "/vendor/openings?" + query)).status).toBe(400);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("applies list defaults and trims the search", async () => {
    db.opening.findMany.mockResolvedValue([]);
    db.opening.count.mockResolvedValue(0);
    expect(await (await fetch(base + "/vendor/openings?search=%20C%2B%2B%20&limit=200")).json())
      .toEqual({ openings: [], total: 0, page: 1, limit: 200 });
    expect(db.opening.findMany.mock.calls[0][0].where.OR[0].title.contains).toBe("C++");
    expect((await fetch(base + "/vendor/openings?search=")).status).toBe(200);
  });

  it.each(["0", "-1", "1e3", "2147483648", "99999999999", "abc"])("rejects the profile ID %s", async id => {
    expect((await fetch(base + "/vendor/profiles/" + id, { method: "DELETE" })).status).toBe(400);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("uses the same scoped criteria for manager totals and paginated rows", async () => {
    user = manager;
    db.opening.findMany.mockResolvedValue([]);
    db.opening.count.mockResolvedValue(20);
    const response = await fetch(base + "/manager/openings?page=2&limit=10&search=Pune");
    expect(await response.json()).toEqual({ openings: [], page: 2, limit: 10, total: 20 });
    const query = db.opening.findMany.mock.calls[0][0];
    expect(query).toMatchObject({ skip: 10, take: 10, where: { tenantId: "bruce", hiringManagerId: "m1" } });
    expect(db.opening.count).toHaveBeenCalledWith({ where: query.where });
  });

  it("restricts vendor counts and rows to the same uploader and only selects safe profile fields", async () => {
    db.hiringProfile.findMany.mockResolvedValue([]);
    const response = await fetch(base + "/vendor/openings/dev");
    expect(await response.json()).toMatchObject({ opening: { hiringManagerName: "Bruce Wayne", profilesCount: 1 } });
    const visibility = { uploadedBy: "v1", isDeleted: false };
    expect(db.opening.findFirst.mock.calls[0][0]).toMatchObject({
      where: { id: "dev", tenantId: "bruce" },
      select: { _count: { select: { hiringProfiles: { where: visibility } } } },
    });
    const query = db.hiringProfile.findMany.mock.calls[0][0];
    expect(query.where).toEqual({ openingId: "dev", opening: { tenantId: "bruce" }, ...visibility });
    expect(query.select).toEqual({ id: true, openingId: true, fileName: true, submittedAt: true, status: true });
  });

  it("never retrieves an out-of-scope profile, even when a client supplies a storage key", async () => {
    db.hiringProfile.findFirst.mockResolvedValue(null);
    expect((await fetch(base + "/vendor/profiles/1/preview?s3Key=untrusted")).status).toBe(400);
    expect((await fetch(base + "/vendor/profiles/1/preview")).status).toBe(404);
    expect(db.hiringProfile.findFirst.mock.calls[0][0].where).toEqual({
      id: 1, uploadedBy: "v1", opening: { tenantId: "bruce" }, isDeleted: false,
    });
    expect(storage.send).not.toHaveBeenCalled();
  });

  it("checks manager ownership and SUBMITTED on the write itself and reports a lost race", async () => {
    user = manager;
    db.hiringProfile.updateMany.mockResolvedValue({ count: 0 });
    db.hiringProfile.findFirst.mockResolvedValue({ id: 1 });
    expect((await fetch(base + "/manager/profiles/1/reject", { method: "POST" })).status).toBe(409);
    expect(db.hiringProfile.updateMany).toHaveBeenCalledWith({
      where: { id: 1, status: "SUBMITTED", isDeleted: false, opening: { tenantId: "bruce", hiringManagerId: "m1" } },
      data: { rejectedBy: "m1", rejectedAt: expect.any(Date), status: "REJECTED" },
    });
  });

  it("only soft deletes the vendor's own undecided profile", async () => {
    db.hiringProfile.updateMany.mockResolvedValue({ count: 1 });
    expect((await fetch(base + "/vendor/profiles/3", { method: "DELETE" })).status).toBe(204);
    expect(db.hiringProfile.updateMany).toHaveBeenCalledWith({
      where: { id: 3, uploadedBy: "v1", status: "SUBMITTED", isDeleted: false, opening: { tenantId: "bruce" } },
      data: { isDeleted: true },
    });
    expect(storage.send).not.toHaveBeenCalled();
  });

  it("reports the policy badge to the assigned manager without fetching raw reasoning or file keys", async () => {
    user = manager;
    db.hiringProfile.findMany.mockResolvedValue([{ recommendationScore: 0.74 }, { recommendationScore: null }]);
    const res = await fetch(base + "/manager/openings/dev/profiles");
    expect(await res.json()).toMatchObject({ profiles: [{ badge: "BORDERLINE" }, { badge: null }] });
    const { where, select } = db.hiringProfile.findMany.mock.calls[0][0];
    expect(where.opening).toEqual({ tenantId: "bruce", hiringManagerId: "m1" });
    expect(select).toMatchObject({ recommendationReason: true, recommendationConfidence: true, recommendationLatencyMs: true });
    expect(select).not.toHaveProperty("s3Key");
    expect(select).not.toHaveProperty("recommendationMetadata");
  });

  it("serves text-only slide previews and prevents caching", async () => {
    const key = "bruce/dev/1_A.pptx";
    db.hiringProfile.findFirst.mockResolvedValue({ s3Key: key, openingId: "dev", fileName: "A.pptx" });
    storage.send.mockResolvedValue({ Body: Readable.from([resumePptx("TypeScript & SQL")]) });
    const res = await fetch(base + "/vendor/profiles/1/preview?format=text");
    expect(await res.text()).toBe("Slide 1\nTypeScript & SQL");
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(storage.send.mock.calls[0][0].input.Key).toBe(key);
  });

  it("previews a file that has not reached S3 yet", async () => {
    db.hiringProfile.findFirst.mockResolvedValue({ s3Key: "bruce/dev/1_A.pdf", openingId: "dev", fileName: "A.pdf" });
    db.stagedFile.findUnique.mockResolvedValue({ content: new TextEncoder().encode("%PDF-staged") });
    const res = await fetch(base + "/vendor/profiles/7/preview");
    expect(await res.text()).toBe("%PDF-staged");
    expect(db.stagedFile.findUnique.mock.calls[0][0].where).toEqual({ profileId: 7 });
    expect(storage.send).not.toHaveBeenCalled();
  });
});

const files = [
  new File(["%PDF-1.7\n%%EOF"], "Renée.pdf", { type: "application/pdf" }),
  new File([new Uint8Array(resumePptx())], "Slides.pptx"),
];
async function presign(batch = files) {
  const response = await fetch(base + "/vendor/openings/dev/profiles/presign", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ files: batch.map(({ name, size }) => ({ name, size })) }),
  });
  expect(response.status).toBe(200);
  return response.json() as Promise<{ ticket: string; uploadUrl: string }>;
}
function upload({ ticket, uploadUrl }: { ticket: string; uploadUrl: string }, batch = files) {
  const body = new FormData();
  body.append("ticket", ticket);
  batch.forEach(file => body.append("files", file));
  return fetch(base + uploadUrl, { method: "POST", body });
}

describe("backend-mediated submission", () => {
  it("binds the ticket to vendor, tenant, opening, file order and expiration", async () => {
    const signed = await presign();
    for (user of [{ ...vendor, id: "v2" }, { ...vendor, tenantId: "other" }]) {
      expect((await upload(signed)).status).toBe(403);
    }
    user = vendor;
    expect((await upload({ ...signed, uploadUrl: signed.uploadUrl.replace("dev", "qa") })).status).toBe(403);
    expect((await upload(signed, [...files].reverse())).status).toBe(403);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 301_000);
    expect((await upload(signed)).status).toBe(403);
    expect(storage.send).not.toHaveBeenCalled();
  });

  it.each([
    [], [{ name: "a.exe", size: 1 }], [{ name: "../a.pdf", size: 1 }], [{ name: "a\\b.pdf", size: 1 }],
    [{ name: "a\u0000.pdf", size: 1 }], [{ name: "a.pdf", size: 0 }], [{ name: "a.pdf", size: 5 * 1024 * 1024 + 1 }],
    [{ name: "a.pdf", size: 1, key: "other" }], Array(6).fill({ name: "a.pdf", size: 1 }),
  ].map(list => [list]))("refuses to sign %j", async list => {
    const response = await fetch(base + "/vendor/openings/dev/profiles/presign", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files: list }),
    });
    expect(response.status).toBe(400);
  });

  it("accepts file names containing quotes", async () => {
    const batch = [new File(["%PDF-1.7\n%%EOF"], 'John "JD" Doe.pdf', { type: "application/pdf" })];
    expect((await upload(await presign(batch), batch)).status).toBe(201);
    expect(db.hiringProfile.createManyAndReturn.mock.calls[0][0].data[0].fileName).toBe('John "JD" Doe.pdf');
  });

  it("validates every file before storing anything", async () => {
    const invalid = [files[0], new File(["PK"], "fake.pptx")];
    expect((await upload(await presign(invalid), invalid)).status).toBe(415);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("commits profiles and file contents together without waiting for S3", async () => {
    storage.send.mockReturnValue(new Promise(() => {})); // S3 never answers
    const signed = await presign();
    expect(signed.uploadUrl).toBe("/vendor/openings/dev/profiles/upload");
    const response = await upload(signed);
    expect(response.status).toBe(201);
    expect(await response.text()).not.toContain("s3Key");
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    const { data } = db.hiringProfile.createManyAndReturn.mock.calls[0][0];
    const staged = db.stagedFile.createMany.mock.calls[0][0].data;
    expect(staged).toHaveLength(2);
    for (const [index, file] of files.entries()) {
      expect(data[index]).toMatchObject({ openingId: "dev", uploadedBy: "v1", fileName: file.name });
      expect(data[index].s3Key).toMatch(/^bruce\/dev\/\d+_/);
      // Each file belongs to its own profile, whatever order the rows come back in.
      const { content } = staged.find((row: { profileId: number }) => row.profileId === index + 1);
      expect(Buffer.from(content).equals(Buffer.from(await file.arrayBuffer()))).toBe(true);
    }
    expect(storage.send).not.toHaveBeenCalled();
  });

  it("accepts a ticket once", async () => {
    db.hiringProfile.createManyAndReturn.mockRejectedValue(Object.assign(new Error("Unique"), { code: "P2002" }));
    const response = await upload(await presign());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ message: "Upload ticket already used." });
  });

  it("asks the vendor to retry when no database connection becomes free", async () => {
    db.$transaction.mockRejectedValue(Object.assign(new Error("Unable to start a transaction"), { code: "P2028" }));
    const response = await upload(await presign());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ message: "The service is busy. Please try again." });
  });

  it("rechecks availability under lock and stores nothing if the opening closed", async () => {
    db.$queryRaw.mockResolvedValue([]);
    expect((await upload(await presign())).status).toBe(409);
    expect(db.hiringProfile.createManyAndReturn).not.toHaveBeenCalled();
    expect(db.stagedFile.createMany).not.toHaveBeenCalled();
  });
});
