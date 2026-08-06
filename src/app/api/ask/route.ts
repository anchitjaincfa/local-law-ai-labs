import { NextResponse } from "next/server";

type AskBody = {
  question: string;
  context: string;
  endpoint: string;
  model: string;
};

const ALLOWLIST = (process.env.LLM_ENDPOINT_ALLOWLIST || "localhost,127.0.0.1,::1").split(",").map((value) => value.trim());

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as AskBody;
    const endpoint = body.endpoint;

    if (!endpoint) {
      return NextResponse.json({ error: "No endpoint configured" }, { status: 400 });
    }

    let parsed: URL;
    try {
      parsed = new URL(endpoint);
    } catch {
      return NextResponse.json({ error: "Invalid endpoint URL" }, { status: 400 });
    }

    if (!["http:", "https:"].includes(parsed.protocol)) {
      return NextResponse.json({ error: "Only http(s) endpoints are supported" }, { status: 400 });
    }

    if (ALLOWLIST.length > 0 && !ALLOWLIST.includes(parsed.hostname)) {
      return NextResponse.json({ error: "Endpoint host is not in allowlist" }, { status: 403 });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    const response = await fetch(`${parsed.origin}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: body.model || "llama3",
        messages: [
          {
            role: "system",
            content:
              "You are an assistant for attorney teams. Answer strictly from context and always use citations. If uncertain, say you need more documents.",
          },
          {
            role: "user",
            content: `${body.context}\n\nQuestion: ${body.question}`,
          },
        ],
        temperature: 0.1,
        max_tokens: 800,
      }),
    });
    clearTimeout(timeout);

    if (!response.ok) {
      const text = await response.text();
      return NextResponse.json(
        { error: `LLM request failed: ${response.status}`, details: text },
        { status: 502 },
      );
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };

    const content = data?.choices?.[0]?.message?.content || data?.error?.message || "";
    return NextResponse.json({ answer: content, source: "remote" });
  } catch {
    return NextResponse.json({ error: "Malformed request" }, { status: 400 });
  }
}
