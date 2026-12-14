import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { defineConfig } from "vite"
import { existsSync, readFileSync } from "node:fs"

const example = readFileSync(new URL("../../Resources/Example.pdf", import.meta.url))
// An archive or a copied source tree must not inherit a parent project's SHA.
function revision() {
  const cwd = new URL("../../", import.meta.url)
  if (!existsSync(new URL(".git", cwd))) return ""
  try {
    const sha = execFileSync("git", ["rev-parse", "--short=8", "HEAD"], {
      cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"]
    }).trim()
    return /^[a-f0-9]{8,40}$/.test(sha) ? sha : ""
  } catch { return "" }
}
export default defineConfig({
  define: {
    __EXAMPLE_HASH__: JSON.stringify(createHash("sha256").update(example).digest("hex")),
    __SOURCE_REVISION__: JSON.stringify(revision()),
  },
  base: "./",
  build: { target: ["safari16", "chrome110"] },
  plugins: [{
    name: "bundle-example",
    generateBundle() {
      this.emitFile({
        type: "asset", fileName: "sample.pdf",
        source: example
      })
    }
  }]
})
