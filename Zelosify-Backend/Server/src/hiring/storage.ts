import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { addAbortSignal, type Readable } from "node:stream";
import prisma from "../config/prisma/prisma.js";
import { HiringError } from "./access.js";

export const maxFileSize = 5 * 1024 * 1024;

let client: S3Client | undefined;

function storage() {
  const {
    S3_AWS_REGION: region, S3_ENDPOINT: endpoint, S3_BUCKET_NAME: bucket,
    S3_ACCESS_KEY_ID: accessKeyId, S3_SECRET_ACCESS_KEY: secretAccessKey,
  } = process.env;
  if (!region || !bucket || Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new HiringError(503, "File storage is not configured.");
  }
  client ??= new S3Client({
    region,
    ...(endpoint && { endpoint, forcePathStyle: true }),
    ...(accessKeyId && secretAccessKey && { credentials: { accessKeyId, secretAccessKey } }),
    maxAttempts: 1,
  });
  return { client, bucket };
}

export function contentType(name: string) {
  return name.toLowerCase().endsWith(".pdf")
    ? "application/pdf"
    : "application/vnd.openxmlformats-officedocument.presentationml.presentation";
}

export async function readProfileFile(profileId: number, key: string, signal: AbortSignal): Promise<Buffer> {
  // A new submission is still in the database until S3 has it.
  const staged = await prisma.stagedFile.findUnique({ where: { profileId }, select: { content: true } });
  if (staged) return Buffer.from(staged.content);
  const { client, bucket } = storage();
  const { Body, ContentLength } = await client.send(
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { abortSignal: signal },
  );
  if (!Body) throw new HiringError(502, "Empty storage response.");
  // The SDK resolves at response headers. Keep the deadline on the body too.
  const stream = addAbortSignal(signal, Body as Readable);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    if (ContentLength && ContentLength > maxFileSize) throw new HiringError(413, "Profile too large.");
    for await (const chunk of stream) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > maxFileSize) throw new HiringError(413, "Profile too large.");
      chunks.push(chunk);
    }
  } finally {
    stream.destroy();
  }
  return Buffer.concat(chunks);
}

/** Safe to repeat: a key belongs to one profile, and an object that already exists is never replaced. */
export async function storeProfile(key: string, fileName: string, content: Uint8Array, signal: AbortSignal) {
  const { client, bucket } = storage();
  try {
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: content, ContentType: contentType(fileName), IfNoneMatch: "*",
    }), { abortSignal: signal });
  } catch (error) {
    const code = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (code !== 412) throw error; // 412: an earlier attempt already stored it
  }
}
