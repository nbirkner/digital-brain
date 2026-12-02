import { existsSync } from "node:fs"
import { dirname, resolve as resolvePath } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..")
const stubs = {
  "next-auth": new URL("./stub-next-auth.mjs", import.meta.url).href,
  "next-auth/providers/google": new URL("./stub-google.mjs", import.meta.url).href,
}
const EXTENSIONS = [".ts", ".tsx", "/index.ts", ".js", "/index.js"]

function withExtension(base) {
  for (const extension of EXTENSIONS) if (existsSync(base + extension)) return pathToFileURL(base + extension).href
  return null
}

export async function resolve(specifier, context, next) {
  if (stubs[specifier]) return { url: stubs[specifier], shortCircuit: true }
  if (specifier.startsWith("@/")) {
    const found = withExtension(resolvePath(root, specifier.slice(2)))
    if (found) return { url: found, shortCircuit: true }
  }
  if (specifier.startsWith(".") && context.parentURL?.startsWith("file://") && !/\.\w+$/.test(specifier)) {
    const found = withExtension(resolvePath(dirname(fileURLToPath(context.parentURL)), specifier))
    if (found) return { url: found, shortCircuit: true }
  }
  if (specifier === "next/server") return next("next/server.js", context)
  return next(specifier, context)
}
