import { unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";

const slide = /^ppt\/slides\/slide[1-9]\d{0,5}\.xml$/;
const manifest = "[Content_Types].xml";
const presentation = "ppt/presentation.xml";
const xml = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: false,
  removeNSPrefix: true,
});

function invalid(): never {
  throw new Error("Invalid or unsupported presentation");
}

type Element = { [tag: string]: Element[] | string };

// Keep runs of one paragraph together even if formatting changes mid-word.
function readText(nodes: Element[], chunks: string[], insideText = false) {
  for (const node of nodes) {
    for (const [tag, value] of Object.entries(node)) {
      if (Array.isArray(value)) readText(value, chunks, tag === "t");
      else if (tag === "#text" && insideText) chunks.push(value);
      if (tag === "p" || tag === "br") chunks.push("\n");
    }
  }
}

export function pptxSlides(file: Buffer): string[] {
  if (file.length > 5 * 1024 * 1024 || file.length < 22 || file.readUInt32LE() !== 0x04034b50) invalid();

  // Never extract to disk or follow relationships, including linked images.
  const seen = new Set<string>();
  let expanded = 0;
  let slideCount = 0;
  const parts = unzipSync(file, {
    filter({ name, size, originalSize, compression }) {
      const key = name.toLowerCase();
      if (seen.size >= 2048 || seen.has(key) || name.length > 512 ||
          /(?:^|\/)\.\.(?:\/|$)|\\|\0|vbaproject|vbaData|activeX/i.test(name)) invalid();
      seen.add(key);
      if (!slide.test(name) && name !== manifest && name !== presentation) return false;
      if (slide.test(name) && ++slideCount > 64) invalid();
      expanded += originalSize;
      // fflate allocates the declared size for deflated parts. Stored parts must match it.
      if (![0, 8].includes(compression) || (compression === 0 && size !== originalSize) ||
          originalSize > 1024 * 1024 || expanded > 4 * 1024 * 1024) invalid();
      return true;
    },
  });

  function readXml(name: string, root: string) {
    if (!parts[name]) invalid();
    const source = new TextDecoder("utf-8", { fatal: true }).decode(parts[name]);
    if (/<!DOCTYPE|<!ENTITY|macroEnabled|vbaProject/i.test(source)) invalid();
    const elements: Element[] = xml.parse(source, true);
    const contents = elements.find(node => root in node)?.[root];
    if (!Array.isArray(contents)) invalid();
    return contents;
  }
  readXml(manifest, "Types");
  readXml(presentation, "presentation");
  const names = Object.keys(parts).filter(name => slide.test(name))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  let total = 0;
  const slides = names.map(name => {
    const chunks: string[] = [];
    readText(readXml(name, "sld"), chunks);
    const text = chunks.join("").trim();
    total += text.length;
    if (total > 100_000) invalid();
    return text;
  });
  if (!total) invalid();
  return slides;
}
