import * as NodeFs from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import * as NodePath from "node:path"
import { connectAgent, png, terminal, untar } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

/** A terminal already signed in as `person`, as `aruvi login` leaves it. */
const signedIn = async (person: Parameters<typeof connectAgent>[0]) => {
  const shell = terminal()
  shell.saveSignIn(person.origin, await connectAgent(person))
  return shell
}

describe("the aruvi command", () => {
  test("signs in with the device flow and keeps the sign-in private", api, async ({ app, person }) => {
    const origin = app.baseUrl!
    const shell = terminal()
    try {
      let approving: Promise<unknown> | undefined
      const login = shell.run(["login", origin, "--no-browser"], {
        onStderr: (text) => {
          const code = /shows (\S+):/.exec(text)?.[1]
          if (code === undefined || approving !== undefined) return
          // The person types the code on the device page, which approves it.
          approving = person.json(`/api/auth/device?user_code=${code}`)
            .then(() => person.json("/api/auth/device/approve", { method: "POST", body: { userCode: code } }))
        }
      })
      const result = await login
      expect(approving).toBeDefined()
      expect(result.status, result.stderr).toBe(0)
      expect(result.stdout).toBe(`Signed in to ${origin} as ${person.email}.`)
      expect(JSON.parse(NodeFs.readFileSync(shell.signInFile, "utf8")).url).toBe(origin)
      expect(NodeFs.statSync(shell.signInFile).mode & 0o777).toBe(0o600)
      expect(await shell.ok("whoami")).toBe(`${person.email} on ${origin}`)
    } finally {
      shell.remove()
    }
  })

  test("saves into folders by path, edits by short id, undoes and exports", api, async ({ person }) => {
    const shell = await signedIn(person)
    try {
      await shell.ok("folders", "create", "work/design")
      const saved = await shell.json("save", "https://example.com/a", "--folder", "work/design", "--tag", "keep", "--tag", "drop")
      const short = saved.item.id.slice(-8)
      expect(await shell.ok("search")).toMatch(new RegExp(`^${short}  https://example\\.com/a\\s+example\\.com\\s+#drop #keep$`))
      await shell.ok("save", "--note", "Later note", "--title", "Aardvark")
      expect((await shell.json("search", "--sort", "oldest")).items.map((i: { id: string }) => i.id)[0]).toBe(saved.item.id)
      expect((await shell.json("search", "--sort", "title")).items[0].title).toBe("Aardvark")

      await shell.ok("edit", short, "--title", "Renamed", "--tag", "new", "--untag", "drop")
      const item = await shell.json("get", short)
      expect(item).toMatchObject({ title: "Renamed", folderId: saved.item.folderId })
      expect(item.tags.map((tag: { name: string }) => tag.name).toSorted()).toEqual(["keep", "new"])
      expect(await shell.ok("get", short)).toContain("in work/design")
      expect(await shell.ok("undo")).toBe("Undid: Edited “https://example.com/a”")
      expect((await shell.json("get", short)).title).toBe("")
      expect(await shell.ok("redo")).toBe("Redid: Edited “https://example.com/a”")
      expect((await shell.json("get", short)).title).toBe("Renamed")
      await shell.ok("undo")
      expect((await shell.json("get", short)).title).toBe("")

      // Tags alone go through the bulk endpoint, which must leave the folder alone too.
      await shell.ok("edit", short, "--tag", "more")
      expect((await shell.json("get", short)).folderId).toBe(saved.item.folderId)

      const sibling = await shell.json("save", "https://example.com/b", "--tag", "keep")
      expect(await shell.ok("related", short)).toContain(sibling.item.id.slice(-8))
      // `--` lets a search start with a `-` filter.
      expect(await shell.ok("search", "--", "-folder:work", "is:unfiled")).toMatch(new RegExp(`^${sibling.item.id.slice(-8)} `))

      const bookmarks = NodePath.join(shell.config, "bookmarks.html")
      expect(await shell.ok("export", "bookmarks", "-o", bookmarks)).toBe(`Saved your library to ${bookmarks}`)
      expect(NodeFs.readFileSync(bookmarks, "utf8")).toContain("<DT><H3>design</H3>")
      const archive = NodePath.join(shell.config, "library.tar.gz")
      await shell.ok("export", "markdown", "-o", archive)
      expect([...untar(NodeFs.readFileSync(archive)).keys()]).toContain("aruvi/README.md")
      const book = NodePath.join(shell.config, "design.epub")
      expect(await shell.ok("export", "epub", "--folder", "work/design", "-o", book)).toBe(`Saved the book to ${book}`)
      expect(NodeFs.readFileSync(book).subarray(30, 58).toString()).toBe("mimetypeapplication/epub+zip")

      // Sync writes the folder once, then only what changed; a move moves the file and tidies empty folders.
      const vault = NodePath.join(shell.config, "vault")
      const markdownFiles = () => NodeFs.readdirSync(vault, { recursive: true }).map(String).filter((name) => name.endsWith(".md")).toSorted()
      expect(await shell.ok("sync", vault)).toBe("Wrote 3 files. 3 items in all.")
      expect(await shell.ok("sync", vault)).toBe("Up to date: 3 items.")
      expect(markdownFiles().filter((name) => name.startsWith(NodePath.join("work", "design")))).toHaveLength(1)
      await shell.ok("edit", short, "--title", "Moved", "--folder", "/")
      expect(await shell.ok("sync", vault)).toBe("Wrote 1 file. 3 items in all.")
      expect(NodeFs.existsSync(NodePath.join(vault, "work"))).toBe(false)
      expect(NodeFs.readFileSync(NodePath.join(vault, "Moved.md"), "utf8")).toContain("https://example.com/a")
      await shell.ok("trash", sibling.item.id.slice(-8))
      expect(await shell.ok("sync", vault)).toBe("Wrote 0 files, removed 1. 2 items in all.")
      expect(markdownFiles()).toEqual(["Aardvark.md", "Moved.md"])
    } finally {
      shell.remove()
    }
  })

  test("changes a link's address and cover, and fetches it again", api, async ({ person }) => {
    const shell = await signedIn(person)
    try {
      const saved = await shell.json("save", "https://example.com/dosa")
      const short = saved.item.id.slice(-8)
      expect(await shell.ok("edit", short, "--url", "https://example.com/masala-dosa")).toBe("Changed the address of “https://example.com/dosa”")
      const image = NodePath.join(shell.config, "dosa.png")
      NodeFs.writeFileSync(image, png)
      expect(await shell.ok("edit", short, "--cover", image)).toBe("Changed the cover of “https://example.com/masala-dosa”")
      expect((await shell.json("get", short)).coverUrl).toMatch(/^\/api\/v1\/files\//)
      expect(await shell.ok("edit", short, "--cover", "none")).toBe("Removed the cover of “https://example.com/masala-dosa”")
      expect(await shell.ok("refetch", short)).toBe("Fetching “https://example.com/masala-dosa” again")
      expect(await shell.ok("refetch", short, "--wayback")).toBe("Reading “https://example.com/masala-dosa” from the Wayback Machine")
    } finally {
      shell.remove()
    }
  })

  test("uploads an image, and refuses files over the server's limits before reading them", api, async ({ person }) => {
    const shell = await signedIn(person)
    try {
      const image = NodePath.join(shell.config, "pixel-art.png")
      NodeFs.writeFileSync(image, png)
      const saved = await shell.json("save", image)
      expect(saved.item).toMatchObject({ type: "image", title: "pixel art" })

      const huge = NodePath.join(shell.config, "huge.png")
      NodeFs.writeFileSync(huge, "")
      NodeFs.truncateSync(huge, 51 * 1024 * 1024)
      const upload = await shell.run(["save", huge])
      expect(upload.status).not.toBe(0)
      expect(upload.stderr).toContain("Files can be at most 50 MB.")
      NodeFs.truncateSync(huge, 65 * 1024 * 1024)
      const imported = await shell.run(["import", huge])
      expect(imported.status).not.toBe(0)
      expect(imported.stderr).toContain("Import files can be at most 64 MB.")
    } finally {
      shell.remove()
    }
  })

  test("makes, runs, switches off and deletes a rule", api, async ({ person }) => {
    const shell = await signedIn(person)
    try {
      await shell.json("save", "--note", "Invoice for March")
      const made = await shell.json("rules", "add", "invoice", "--tag", "money", "--pin", "--run")
      expect(made.ran).toEqual({ items: 1 })
      expect((await shell.json("search", "tag:money")).total).toBe(1)
      const short = made.rule.id.slice(-8)
      expect(await shell.ok("rules", "ls")).toContain(`${short}  on   invoice  → tag money, pin  (1 done)`)
      expect(await shell.ok("rules", "off", short)).toBe("invoice is off.")
      expect((await shell.run(["rules", "delete", short])).stderr).toContain("Add --yes")
      await shell.ok("rules", "delete", short, "--yes")
      expect(await shell.ok("rules", "ls")).toBe("No rules yet.")
      expect(await shell.ok("feeds", "ls")).toBe("You don't follow any feeds yet.")
      const { item: bank } = await shell.json("save", "--note", "Call the bank")
      expect(await shell.ok("edit", bank.id, "--remind", "3")).toBe("Set a reminder for “Call the bank”")
      expect((await shell.json("search", "is:reminder")).total).toBe(1)
      expect((await shell.run(["edit", bank.id, "--remind", "soon"])).stderr).toContain("--remind takes")
      expect(await shell.ok("shuffle")).toContain("Nothing old to look at")
      expect((await shell.run(["feeds", "add", "http://127.0.0.1:9/feed"])).stderr).toContain("private network")
    } finally {
      shell.remove()
    }
  })

  test("won't delete for good without --yes when nobody can answer", api, async ({ person }) => {
    const shell = await signedIn(person)
    try {
      const { item } = await shell.json("save", "--note", "keep me")
      await shell.ok("trash", item.id)
      const refused = await shell.run(["delete", item.id])
      expect(refused.status).not.toBe(0)
      expect(refused.stderr).toContain("This can't be undone. Add --yes to go ahead.")
      expect((await shell.json("get", item.id)).state).toBe("trashed")
      await shell.ok("delete", item.id, "--yes")
      const gone = await shell.run(["get", item.id])
      expect(gone.status).not.toBe(0)
      expect(gone.stderr).toContain("That item doesn't exist.")
    } finally {
      shell.remove()
    }
  })

  test("says how to sign in when it isn't", api, async () => {
    const shell = terminal()
    try {
      const result = await shell.run(["search"])
      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain("You're not signed in. Run `aruvi login <url>` first.")
    } finally {
      shell.remove()
    }
  })

  test("checks the local server's health on PORT, failing when it's down or unhealthy", api, async ({ app }) => {
    const shell = terminal()
    const unhealthy = createServer((_, response) => response.writeHead(503).end())
    await new Promise<void>((resolve) => unhealthy.listen(0, "127.0.0.1", resolve))
    try {
      const port = new URL(app.baseUrl!).port
      expect((await shell.run(["health"], { env: { PORT: port } })).stdout).toBe("Aruvi is healthy.")

      const down = await shell.run(["health"], { env: { PORT: "1" } })
      expect(down.status).toBe(1)

      const sick = await shell.run(["health"], { env: { PORT: String((unhealthy.address() as AddressInfo).port) } })
      expect(sick.status).toBe(1)
      expect(sick.stderr).toMatch(/Aruvi at http:\/\/localhost:\d+\/health is unhealthy \(503\)\./)
    } finally {
      unhealthy.close()
      shell.remove()
    }
  })
})
