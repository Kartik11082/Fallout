// POST /api/ask: the Vercel function behind the Ask box (spec 8.2, ADR 0010 as amended).
// The browser sends {"question": "..."}; this returns a checked Structured Chart State or
// says why not. The work is in src/ask/jev.ts, which the tests cover.
//
// Limits live in Vercel, not here: a WAF rate-limiting rule on /api/ask (per visitor) and
// an AI Gateway daily budget (the gateway answers 402 when it is spent).
// Auth: Vercel's OIDC token for this project, sent with every invocation, so no key is
// stored. AI_GATEWAY_API_KEY, if set, wins (as in Vercel's own SDK); locally,
// `vercel env pull` writes VERCEL_OIDC_TOKEN.

import { answerQuestion, type AskReply } from "../src/ask/jev.js";

const STATUS: Record<AskReply["status"], number> = { answer: 200, unsure: 200, cannot: 200, rejected: 400, unavailable: 503 };

const reply = (body: AskReply): Response =>
  new Response(JSON.stringify(body), {
    status: STATUS[body.status],
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export async function POST(request: Request): Promise<Response> {
  let question: unknown;
  try {
    question = ((await request.json()) as { question?: unknown }).question;
  } catch {
    return reply({ status: "rejected", reason: "send JSON: {\"question\": \"...\"}" });
  }

  const token = process.env.AI_GATEWAY_API_KEY || request.headers.get("x-vercel-oidc-token") || process.env.VERCEL_OIDC_TOKEN;
  if (!token) return reply({ status: "unavailable", reason: "no AI Gateway credentials" });

  const { reply: body, inputTokens } = await answerQuestion(question, token, fetch);
  // Logged for the cost check (spec 8.2 "Cost"); the question text itself is not logged
  console.log(JSON.stringify({
    status: body.status,
    inputTokens,
    confidence: body.status === "answer" || body.status === "unsure" ? body.confidence : undefined,
    reason: body.status === "unavailable" ? body.reason : undefined, // such as the gateway's HTTP status
  }));
  return reply(body);
}
