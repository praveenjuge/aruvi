/**
 * Builds the extension into `dist/chromium` and `dist/firefox`, which differ
 * only in their manifest. The code is the source with its types taken out, so
 * it stays readable for the stores, and this needs nothing but Node.
 *
 *   node build.ts          once
 *   node build.ts --watch  again on each change
 *   node build.ts --zip    and the files to upload to the stores, with the committed source for Mozilla's reviewers
 */
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import { join } from "node:path"
import packageJson from "../../package.json" with { type: "json" }
import { strings } from "./src/strings.ts"

const root = import.meta.dirname
const repository = join(root, "../..")
const dist = join(root, "dist")
const { version } = packageJson

const icons = Object.fromEntries([16, 32, 48, 128].map((size) => [size, `icons/icon-${size}.png`]))

const manifest = {
  manifest_version: 3,
  name: strings.name,
  version,
  description: strings.description,
  homepage_url: "https://aruvi.praveenjuge.com",
  icons,
  action: { default_popup: "popup.html", default_title: strings.menu.page, default_icon: icons },
  // `activeTab` lets the extension read the tab it was clicked on, and no other.
  permissions: ["activeTab", "contextMenus", "scripting", "storage"],
  optional_permissions: ["bookmarks"],
  commands: { _execute_action: { description: strings.menu.page } }
}

const manifests = {
  chromium: {
    ...manifest,
    background: { service_worker: "background.js", type: "module" },
    minimum_chrome_version: "126"
  },
  firefox: {
    ...manifest,
    // Firefox hides new buttons in its extensions menu; this puts it in the toolbar, like Chromium's pin.
    action: { ...manifest.action, default_area: "navbar" },
    background: { scripts: ["background.js"], type: "module" },
    browser_specific_settings: {
      gecko: {
        id: "extension@aruvi.praveenjuge.com",
        // The first with the install prompt that says what an extension sends.
        strict_min_version: "140.0",
        data_collection_permissions: {
          required: ["authenticationInfo", "browsingActivity", "websiteContent"],
          optional: ["bookmarksInfo"]
        }
      }
    }
  }
}

const build = () => {
  rmSync(dist, { recursive: true, force: true })
  for (const [browser, manifest] of Object.entries(manifests)) {
    const out = join(dist, browser)
    mkdirSync(join(out, "icons"), { recursive: true })
    for (const file of readdirSync(join(root, "src")).filter((name) => !name.startsWith("."))) {
      const from = join(root, "src", file)
      if (file.endsWith(".ts")) {
        const code = stripTypeScriptTypes(readFileSync(from, "utf8")).replace(/(from "\.\/[\w-]+)\.ts"/g, "$1.js\"")
        writeFileSync(join(out, file.replace(/\.ts$/, ".js")), code)
      } else copyFileSync(from, join(out, file))
    }
    for (const icon of Object.values(icons)) copyFileSync(join(root, icon), join(out, icon))
    copyFileSync(join(repository, "apps/web/src/styles.css"), join(out, "styles.css"))
    copyFileSync(join(repository, "apps/web/src/favicon.svg"), join(out, "logo.svg"))
    writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`)
  }
  console.log(`extension: built ${Object.keys(manifests).map((browser) => `dist/${browser}`).join(" and ")}`)
}

build()

if (process.argv.includes("--zip")) {
  for (const browser of Object.keys(manifests)) {
    execFileSync("zip", ["-qrX", join(dist, `aruvi-extension-${browser}-${version}.zip`), "."], { cwd: join(dist, browser) })
  }
  const source = ["LICENSE", "package.json", "apps/extension", ":!apps/extension/store", "apps/web/src/styles.css", "apps/web/src/favicon.svg"]
  execFileSync("git", ["archive", "-o", join(dist, `aruvi-extension-source-${version}.zip`), "HEAD", ...source], { cwd: repository })
}

if (process.argv.includes("--watch")) {
  let timer: NodeJS.Timeout | undefined
  watch(join(root, "src"), () => {
    clearTimeout(timer)
    timer = setTimeout(build, 80)
  })
}
