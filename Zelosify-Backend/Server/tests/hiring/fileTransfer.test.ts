import { beforeEach, expect, it, vi } from "vitest";
import { transferBatch } from "../../src/services/fileTransfer.js";

const db = vi.hoisted(() => ({
  stagedFile: { findMany: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
}));
const storage = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../../src/config/prisma/prisma.js", () => ({ default: db }));
vi.mock("@aws-sdk/client-s3", async importOriginal => ({
  ...await importOriginal<typeof import("@aws-sdk/client-s3")>(),
  S3Client: class { send = storage.send; },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("S3_AWS_REGION", "us-east-1");
  vi.stubEnv("S3_BUCKET_NAME", "hiring-test");
  for (const method of ["info", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  db.stagedFile.findMany.mockResolvedValue([{ profileId: 1 }, { profileId: 2 }]);
  db.stagedFile.findUnique.mockImplementation(async ({ where: { profileId } }) => ({
    profileId, content: new Uint8Array([profileId]), profile: { s3Key: "bruce/dev/" + profileId, fileName: "A.pdf" },
  }));
});

it("removes a file from the database only after S3 has stored it", async () => {
  storage.send.mockImplementation(async () => { expect(db.stagedFile.deleteMany).not.toHaveBeenCalled(); });
  db.stagedFile.findMany.mockResolvedValue([{ profileId: 1 }]);
  expect(await transferBatch()).toBe(1);
  expect(storage.send.mock.calls[0][0].input).toMatchObject({
    Bucket: "hiring-test", Key: "bruce/dev/1", ContentType: "application/pdf", IfNoneMatch: "*",
  });
  expect(db.stagedFile.deleteMany).toHaveBeenCalledWith({ where: { profileId: 1 } });
});

it("keeps a file that S3 refused and tries it again later, without holding back the others", async () => {
  storage.send.mockImplementation(async ({ input }) => {
    if (input.Key === "bruce/dev/1") throw Object.assign(new Error("secret detail"), { name: "AccessDenied" });
  });
  await transferBatch();
  expect(db.stagedFile.deleteMany.mock.calls).toEqual([[{ where: { profileId: 2 } }]]);
  const { where, data } = db.stagedFile.updateMany.mock.calls[0][0];
  expect(where).toEqual({ profileId: 1 });
  expect(data.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
  const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
  expect(logged).toContain("AccessDenied");
  expect(logged).not.toContain("secret detail");
});

it("treats an object stored by an interrupted attempt as done", async () => {
  storage.send.mockRejectedValue({ $metadata: { httpStatusCode: 412 } });
  await transferBatch();
  expect(db.stagedFile.deleteMany).toHaveBeenCalledTimes(2);
});
