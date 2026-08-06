import type { Chunk } from "../types/models";

const MIN_CHUNK_SIZE = 900;
const MAX_CHUNK_SIZE = 1800;

function normalize(input: string) {
  return input
    .replace(/\r\n/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
}

export async function parseTextFile(file: File): Promise<string> {
  return file.text();
}

export async function parsePdfFile(file: File): Promise<{
  text: string;
  pageCount?: number;
  ocrHint: "native" | "ocr-required";
}> {
  const buffer = await file.arrayBuffer();

  try {
    const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const getDocument = (pdfjsLib as { getDocument: (opts: { data: Uint8Array }) => { promise: Promise<unknown> } }).getDocument;
    const globalWorkerOptions = (pdfjsLib as { GlobalWorkerOptions: { workerSrc: string } }).GlobalWorkerOptions;
    const version = (pdfjsLib as { version?: string }).version;
    globalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${version || "6.2.107"}/legacy/build/pdf.worker.mjs`;

    const doc = (await getDocument({ data: new Uint8Array(buffer) }).promise) as {
      numPages: number;
      getPage: (pageNumber: number) => Promise<{ getTextContent: () => Promise<{ items: unknown[] }> }>;
    };
    let aggregate = "";
    const pages: string[] = [];

    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = (content.items || [])
        .map((part) => {
          if (typeof part === "string") return part;
          if (typeof part === "object" && part !== null && "str" in part) {
            const asObj = part as { str?: string };
            return asObj.str ?? "";
          }
          return "";
        })
        .join(" ")
        .trim();
      pages.push(text);
      if (text) aggregate += `\n\n--- PAGE ${i} ---\n${text}`;
    }

    const full = normalize(aggregate);
    if (!full) {
      return { text: "", pageCount: doc.numPages, ocrHint: "ocr-required" };
    }
    return { text: full, pageCount: doc.numPages, ocrHint: "native" };
  } catch {
    const fallback = await parseTextFile(file);
    return { text: normalize(fallback), pageCount: undefined, ocrHint: "ocr-required" };
  }
}

export async function parseDocxFile(file: File): Promise<{
  text: string;
  ocrHint: "native" | "ocr-required";
}> {
  const buffer = await file.arrayBuffer();
  try {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ arrayBuffer: buffer });
    return { text: normalize(result.value), ocrHint: "native" };
  } catch {
    return { text: "", ocrHint: "ocr-required" };
  }
}

function makeLocator(
  fileType: string,
  chunkIndex: number,
  segmentTokens: string,
): import("../types/models").Locator {
  if (fileType === "application/pdf") {
    const chunkSize = 420;
    const pageStart = Math.max(1, Math.floor((chunkIndex * chunkSize) / (MIN_CHUNK_SIZE || 1)) + 1);
    const pageEnd = Math.max(pageStart, pageStart + Math.floor(segmentTokens.length / 3500));
    return { kind: "pdf", pageStart, pageEnd };
  }
  if (fileType.includes("wordprocessingml") || fileType.includes("msword")) {
    return {
      kind: "docx",
      heading: "Document body",
      paragraphStart: Math.max(1, Math.floor(chunkIndex * 2)),
      paragraphEnd: Math.max(1, Math.floor(chunkIndex * 2) + 1),
    };
  }
  return {
    kind: "txt",
    lineStart: chunkIndex * 12 + 1,
    lineEnd: chunkIndex * 12 + 8,
  };
}

export async function chunkDocument(file: File, fullText: string): Promise<Chunk[]> {
  const norm = normalize(fullText);
  if (!norm) return [];

  const words = norm.split(/\s+/).filter(Boolean);
  const chunks: Chunk[] = [];

  let index = 0;
  let chunkIndex = 0;
  const targetSize = Math.round((MIN_CHUNK_SIZE + MAX_CHUNK_SIZE) / 2);
  while (index < words.length) {
    const next = Math.min(words.length, index + targetSize);
    const segment = words.slice(index, next).join(" ");
    const sourceStart = Math.max(0, norm.indexOf(segment.substring(0, 20)));
    const sourceEnd = sourceStart + segment.length;
    chunks.push({
      id: crypto.randomUUID(),
      documentId: "",
      text: segment,
      tokenCount: segment.split(/\s+/).length,
      sourceStart,
      sourceEnd,
      locator: makeLocator(file.type, chunkIndex, segment),
    });
    index = next;
    chunkIndex += 1;
  }

  return chunks;
}
