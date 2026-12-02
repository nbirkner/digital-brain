/**
 * Fire drill for the Anthropic calls behind /api/capture and /api/command, and for who may sign in.
 * Runs the real route handlers against a stub Anthropic that counts calls, a stub GitHub, and a
 * local stand-in for Upstash Redis. No live Anthropic, no real keys.
 *
 * Run: npm run check:paid-limits
 */
import assert from "node:assert/strict"
import { createFakeUpstash } from "./paid-limits/fake-upstash.mjs"

const store = createFakeUpstash()
const realFetch = globalThis.fetch
let anthropic = 0
const problems = []

function expect(label, actual, wanted) {
  const ok = typeof wanted === "function" ? wanted(actual) : actual === wanted
  console.log(`${ok ? "PASS" : "FAIL"} ${label}: ${actual}`)
  if (!ok) problems.push(label)
}

const url = await store.start()
Object.assign(process.env, {
  UPSTASH_REDIS_REST_URL: url,
  UPSTASH_REDIS_REST_TOKEN: store.token,
  ANTHROPIC_API_KEY: "stub",
  GITHUB_TOKEN: "stub",
  GITHUB_REPO: "owner/brain",
  NEXTAUTH_SECRET: "x",
  AUTH_GOOGLE_ID: "x",
  AUTH_GOOGLE_SECRET: "x",
})
console.error = () => {}
globalThis.fetch = async (input, init) => {
  const href = String(input)
  if (href.startsWith("https://api.anthropic.com/")) {
    anthropic += 1
    return new Response(JSON.stringify({ content: [{ text: "personal" }] }), { status: 200 })
  }
  if (href.startsWith("https://api.github.com/")) {
    if (href.includes("/contents/")) return new Response("{}", { status: 404 })
    return new Response(JSON.stringify({ sha: "abc", object: { sha: "abc" }, tree: { sha: "abc" } }), { status: 200 })
  }
  return realFetch(input, init)
}

let generation = 0
async function load() {
  generation += 1 // a new URL query is a new module graph: the "restart"
  const capture = (await import(`../app/api/capture/route.ts?g=${generation}`)).POST
  const command = (await import(`../app/api/command/route.ts?g=${generation}`)).POST
  return { capture, command }
}

function note(text, files = 0) {
  const form = new FormData()
  form.set("content", text)
  for (let i = 0; i < files; i += 1) form.append("file", new File([new Uint8Array([1, 2, 3])], `p${i}.png`, { type: "image/png" }))
  return new Request("http://localhost/api/capture", { method: "POST", body: form })
}

function reset() {
  store.data.clear()
  anthropic = 0
  globalThis.__drillEmail = "owner@example.com"
  delete process.env.ALLOWED_EMAIL
  delete process.env.ANTHROPIC_DAILY_CALLS
}

try {
  const { authOptions } = await import("../lib/auth.ts")
  const signIn = authOptions.callbacks.signIn
  reset()
  expect("no ALLOWED_EMAIL: a stranger may sign in", await signIn({ user: { email: "stranger@example.com" } }), false)
  process.env.ALLOWED_EMAIL = "Owner@Example.com"
  expect("ALLOWED_EMAIL set: a stranger may sign in", await signIn({ user: { email: "stranger@example.com" } }), false)
  expect("ALLOWED_EMAIL set: the owner may sign in", await signIn({ user: { email: "owner@example.com" } }), true)

  reset()
  let app = await load()
  globalThis.__drillEmail = null
  for (let i = 0; i < 20; i += 1) await app.capture(note("mango thought"))
  expect("signed out, 20 captures: Anthropic calls", anthropic, 0)

  reset()
  for (let i = 0; i < 400; i += 1) await app.capture(note(`random mango thought ${i}`))
  expect("one account, 400 captures: Anthropic calls (daily cap 300)", anthropic, (n) => n <= 300)

  reset()
  await app.capture(note("Update the Sedona trip with this booking", 400))
  expect("one request with 400 images: Anthropic calls (daily cap 300)", anthropic, (n) => n <= 300)

  reset()
  process.env.ANTHROPIC_DAILY_CALLS = "5"
  for (let i = 0; i < 20; i += 1) await app.capture(note(`random mango thought ${i}`))
  const first = anthropic
  app = await load()
  for (let i = 0; i < 20; i += 1) await app.capture(note(`another mango thought ${i}`))
  expect("restart: Anthropic calls before and after (cap 5)", `${first} -> ${anthropic}`, `${Math.min(first, 5)} -> ${Math.min(first, 5)}`)

  reset()
  await store.stop()
  for (let i = 0; i < 5; i += 1) await app.capture(note(`random mango thought ${i}`))
  await app.command(new Request("http://localhost/api/command", { method: "POST", body: JSON.stringify({ content: "create a task to buy milk" }) }))
  expect("store down: Anthropic calls", anthropic, 0)
} finally {
  await store.stop()
}
assert.ok(true)
if (problems.length) {
  console.log(`check-paid-limits: ${problems.length} FAIL`)
  process.exit(1)
}
console.log("check-paid-limits: ok")
