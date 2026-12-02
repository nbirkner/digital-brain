// Lets plain Node load the route files for the paid-call drill: "@/" paths, extensionless
// imports, and two package stubs so no real sign-in provider is touched. Test use only.
import { register } from "node:module"
register("./hooks.mjs", import.meta.url)
