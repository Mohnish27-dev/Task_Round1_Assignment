import { Worker } from "node:worker_threads";

const idle = new Set<Worker>();
let capacity = 1;

/** The decoder was lost or stopped, which says nothing about whether the file is valid. */
export class PdfWorkerError extends Error {}

// Start once at queue startup. Only one profile is in flight per worker, so a
// timeout can kill its decoder without cancelling any other profile.
function spawn(): Promise<Worker> {
  const dev = import.meta.url.endsWith(".ts");
  const url = new URL(dev ? "./pdfWorker.ts" : "./pdfWorker.js", import.meta.url);
  const worker = new Worker(dev
    ? "const { url } = require('node:worker_threads').workerData; import('tsx/esm/api').then(({ tsImport }) => tsImport(url, url))"
    : url, {
    eval: dev, execArgv: [], workerData: { url: url.href },
    resourceLimits: { maxOldGenerationSizeMb: 128 },
    stdout: true, stderr: true,
  });
  return new Promise((resolve, reject) => {
    worker.once("message", () => resolve(worker));
    worker.once("error", () => reject(new PdfWorkerError("Unable to start PDF worker")));
    worker.once("exit", () => {
      idle.delete(worker);
      reject(new PdfWorkerError("PDF worker exited"));
    });
  });
}

function release(worker: Worker) {
  if (idle.size < capacity) {
    idle.add(worker);
    worker.unref();
  } else {
    void worker.terminate();
  }
}

export async function warmPdfWorkers(count: number) {
  capacity = Math.min(8, Math.max(1, count));
  await Promise.all(Array.from({ length: capacity - idle.size }, async () => release(await spawn())));
}

export async function pdfText(file: Buffer, signal: AbortSignal) {
  signal.throwIfAborted();
  if (file.length > 5 * 1024 * 1024 || file.subarray(0, 5).toString() !== "%PDF-" ||
      !file.subarray(-1024).includes("%%EOF")) throw new Error("Invalid PDF");

  const worker = idle.values().next().value ?? await spawn();
  idle.delete(worker);
  if (signal.aborted) {
    release(worker);
    signal.throwIfAborted();
  }
  worker.ref();
  const data = Uint8Array.from(file);
  return new Promise<string>((resolve, reject) => {
    function cleanup() {
      signal.removeEventListener("abort", abort);
      worker.off("message", complete);
      worker.off("exit", abort);
    }
    function abort() {
      cleanup();
      void worker.terminate();
      // Replace the lost decoder now, not inside the next profile's time budget.
      void spawn().then(release, () => {});
      reject(new PdfWorkerError("PDF parsing aborted"));
    }
    function complete(result: unknown) {
      cleanup();
      release(worker);
      if (typeof result === "string" && result.length) resolve(result);
      else reject(new Error("Unreadable or unsupported PDF"));
    }
    signal.addEventListener("abort", abort, { once: true });
    worker.once("message", complete);
    worker.once("exit", abort);
    worker.postMessage(data, [data.buffer]);
  });
}
