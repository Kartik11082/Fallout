// The browser's side of a typed question: send the text to /api/ask (the Vercel function)
// and turn every failure into "Ask is unavailable" (D40). Only the question text is sent.

import type { AskReply } from "./jev";
import { stateProblems } from "./registry";

export async function askQuestion(question: string): Promise<AskReply> {
  let response: Response;
  try {
    response = await fetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    });
  } catch {
    return { status: "unavailable", reason: "the Ask service could not be reached" };
  }
  // 429 is Vercel's per-visitor limit; 404 means no function (as in `npm run dev`)
  const body = (await response.json().catch(() => null)) as AskReply | null;
  if (body === null || !("status" in body)) return { status: "unavailable", reason: `HTTP ${response.status}` };
  // The function already checked the state; the page checks again before building SQL from it
  if ((body.status === "answer" || body.status === "unsure") && stateProblems(body.state).length > 0) {
    return { status: "cannot", reason: "the answer did not pass the page's checks" };
  }
  return body;
}
