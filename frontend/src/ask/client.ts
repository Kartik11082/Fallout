// Send only the question text to /api/ask. Vercel can rate-limit the browser before the function runs.

import type { AskReply } from "./jev";
import { stateProblems } from "./registry";

type ClientReply = AskReply | { status: "rate_limited"; retryAt: number | null };

export async function askQuestion(question: string): Promise<ClientReply> {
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
  if (response.status === 429) {
    const retryAfter = response.headers.get("Retry-After")?.trim() ?? "";
    const retryAt = /^\d+$/.test(retryAfter) ? Date.now() + Number(retryAfter) * 1000 : Date.parse(retryAfter);
    return { status: "rate_limited", retryAt: Number.isFinite(retryAt) ? retryAt : null };
  }
  const body = (await response.json().catch(() => null)) as AskReply | null;
  if (body === null || typeof body !== "object" || !("status" in body)) return { status: "unavailable", reason: `HTTP ${response.status}` };
  // The function already checked the state; the page checks again before building SQL from it
  if ((body.status === "answer" || body.status === "unsure") && stateProblems(body.state).length > 0) {
    return { status: "cannot", reason: "the answer did not pass the page's checks" };
  }
  return body;
}
