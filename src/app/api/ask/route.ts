import { NextResponse } from "next/server";

type AskBody = {
  question: string;
  context: string;
  endpoint: string;
  model: string;
};

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as AskBody;
    const endpoint = body.endpoint;

    if (!endpoint) {
      return NextResponse.json({ error: "No endpoint configured" }, { status: 400 });
    }

    const response = await fetch(`${endpoint.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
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
