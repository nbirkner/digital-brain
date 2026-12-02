/**
 * Every Anthropic call goes through here. Each one spends from a daily budget
 * kept in Upstash Redis, so the cap holds across serverless instances and
 * restarts. A missing or failing store refuses the call.
 */

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
const DAY_MS = 86_400_000
const DEFAULT_DAILY_CALLS = 300

function dailyCalls(): number {
  const raw = process.env.ANTHROPIC_DAILY_CALLS?.trim()
  if (!raw) return DEFAULT_DAILY_CALLS
  return /^\d+$/.test(raw) ? Number(raw) : 0
}

async function takeDailyCall(now = Date.now()): Promise<"ok" | "limit" | "unavailable"> {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").trim().replace(/\/+$/, "")
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "").trim()
  const cap = dailyCalls()
  if (!url || !token || cap < 1) return "unavailable"
  const seconds = Math.max(1, Math.ceil(((Math.floor(now / DAY_MS) + 1) * DAY_MS - now) / 1000))
  const key = `brain:anthropic:${new Date(now).toISOString().slice(0, 10)}`
  try {
    const res = await fetch(`${url}/multi-exec`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify([["INCR", key], ["EXPIRE", key, String(seconds), "NX"]]),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) return "unavailable"
    const [incr] = (await res.json()) as { result?: unknown }[]
    if (typeof incr?.result !== "number") return "unavailable"
    return incr.result > cap ? "limit" : "ok"
  } catch {
    return "unavailable"
  }
}

/** Same signature as fetch for the Messages API. A refused call looks like a failed one (429 or 503). */
export async function fetchAnthropic(init: RequestInit): Promise<Response> {
  const spent = await takeDailyCall()
  if (spent !== "ok") return new Response(null, { status: spent === "limit" ? 429 : 503 })
  return fetch(ANTHROPIC_URL, init)
}
