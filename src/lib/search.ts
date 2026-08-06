import type { DocumentRecord, SearchResult } from "../types/models";

function tokenize(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function score(text: string, queryTokens: string[]) {
  if (!text) return 0;
  const haystack = tokenize(text);
  const tf = new Map<string, number>();
  haystack.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));

  let s = 0;
  queryTokens.forEach((t) => {
    s += (tf.get(t) || 0) / Math.max(1, haystack.length);
  });
  return s;
}

export function searchChunks(documents: DocumentRecord[], question: string, topK: number): SearchResult[] {
  const q = tokenize(question);
  const scored: SearchResult[] = [];

  for (const doc of documents) {
    doc.chunks.forEach((chunk) => {
      const chunkScore = score(chunk.text, q);
      if (chunkScore > 0) {
        scored.push({ chunk, score: chunkScore, document: doc });
      }
    });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((item) => ({ ...item, score: Number(item.score.toFixed(4)) }));
}

export function rankToCitationContext(matches: SearchResult[], question = "", cap = 3): string {
  const selected = matches.slice(0, cap);
  if (!selected.length) {
    return "I can’t produce a grounded answer. No sufficiently similar source segments were found.";
  }

  const context = selected
    .map((match, idx) => {
      const pageLabel =
        match.chunk.locator.kind === "pdf"
          ? `p. ${match.chunk.locator.pageStart}${match.chunk.locator.pageEnd !== match.chunk.locator.pageStart ? `-${match.chunk.locator.pageEnd}` : ""}`
          : match.chunk.locator.kind === "docx"
            ? `paragraph ${match.chunk.locator.paragraphStart}${match.chunk.locator.paragraphEnd !== match.chunk.locator.paragraphStart ? `-${match.chunk.locator.paragraphEnd}` : ""}`
            : `lines ${match.chunk.locator.lineStart}-${match.chunk.locator.lineEnd}`;
      return `${idx + 1}) ${match.document.fileName} (${pageLabel})\n${match.chunk.text.substring(0, 500)}`;
    })
    .join("\n\n");

  return `Question: ${question}\n\nRelevant snippets:\n${context}`;
}

export function generateDraftAnswer(matches: SearchResult[]) {
  if (!matches.length) {
    return {
      answer:
        "I can’t produce a confident answer from the ingested materials yet. Upload more source documents or expand the intake to improve coverage.",
      citations: [],
    };
  }

  const evidence = matches
    .slice(0, 5)
    .map((result, idx) => {
      const source = `${result.document.fileName}::${idx + 1}`;
      return `[${idx + 1}] ${source} -> ${result.chunk.text.substring(0, 220).replaceAll("\n", " ")}`;
    })
    .join("\n");

  const answer = `Based on your case materials, I can support the requested question with ${matches.length} relevant source segment(s).\n\n${evidence}\n\nRecommendation: use each cited segment to draft the final legal position, and route this to attorney review before filing.`;

  const citations = matches.slice(0, 5).map((match) => ({
    chunkId: match.chunk.id,
    fileName: match.document.fileName,
    locator: match.chunk.locator,
    text: match.chunk.text.substring(0, 280),
    score: match.score,
  }));

  return { answer, citations };
}
