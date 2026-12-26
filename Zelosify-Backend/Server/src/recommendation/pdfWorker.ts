import { parentPort } from "node:worker_threads";

// PDF.js reads these defaults once, while loading. Without them this version may compile
// code taken from a document's fonts and functions. Resumes are untrusted, so never allow it.
Object.assign(globalThis, { PDFJS: { isEvalSupported: false, disableFontFace: true, verbosity: 0 } });
const { default: extractPdf } = await import("pdf-extraction");

type TextItem = { str: string; width: number; transform: number[] };
type Page = { getTextContent(): Promise<{ items: TextItem[] }> };

const maxPages = 32;
const maxLength = 100_000;

// The parent can terminate CPU-bound decoding even if this worker's event loop stalls.
async function extract(data: Uint8Array) {
  let length = 0;
  let pagesRead = 0;
  const { numpages, text }: { numpages: number; text: string } = await extractPdf({ data, stopAtErrors: true }, {
    max: maxPages,
    // The library hides page errors, so count the pages read. A partial resume must not be scored.
    async pagerender(page: Page) {
      const { items } = await page.getTextContent();
      let content = "";
      let end = 0;
      let baseline = NaN;
      for (const { str, width, transform } of items) {
        const [, , skew, height, x, y] = transform;
        const size = Math.hypot(skew, height) || 1;
        if (Math.abs(y - baseline) > size * 0.5) content += "\n";
        else if (Math.abs(x - end) > size * 0.12 && !/\s$/.test(content) && !/^\s/.test(str)) content += " ";
        content += str;
        baseline = y;
        end = x + width;
        if (length + content.length > maxLength) throw new Error("Too much text");
      }
      length += content.length;
      pagesRead++;
      return content;
    },
  });
  return pagesRead === numpages ? text.trim() : null;
}

// For damaged files PDF.js also rejects internal promises that nobody awaits. The result
// above already reports the failure, so do not let them end this worker.
process.on("unhandledRejection", () => {});

// Load the decoder now, not inside the first profile's time budget.
await extract(new TextEncoder().encode("%PDF-1.4\n%%EOF")).catch(() => null);
parentPort!.on("message", async (data: Uint8Array) => {
  const text = await extract(data).catch(() => null);
  parentPort!.postMessage(text);
});
parentPort!.postMessage("ready");
