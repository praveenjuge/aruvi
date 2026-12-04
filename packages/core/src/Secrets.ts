import * as NodeCrypto from "node:crypto"
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"

/**
 * The install's secret, created in the data directory on first run so no
 * environment variable is needed. It signs sessions and encrypts stored API keys.
 */
export const loadInstallSecret = (dataDir: string) => {
  const path = NodePath.join(dataDir, "auth-secret")
  if (NodeFs.existsSync(path)) return NodeFs.readFileSync(path, "utf8").trim()
  NodeFs.mkdirSync(dataDir, { recursive: true })
  const secret = NodeCrypto.randomBytes(48).toString("base64url")
  NodeFs.writeFileSync(path, secret, { mode: 0o600 })
  return secret
}

const keyFor = (secret: string) => Buffer.from(NodeCrypto.hkdfSync("sha256", secret, "aruvi", "api-keys", 32))

/** Encrypts a value with AES-256-GCM. The result is `v1.<iv>.<tag>.<data>` in base64url. */
export const encryptSecret = (secret: string, value: string) => {
  const iv = NodeCrypto.randomBytes(12)
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", keyFor(secret), iv)
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()])
  return ["v1", iv, cipher.getAuthTag(), data].map((part) => typeof part === "string" ? part : part.toString("base64url")).join(".")
}

export const decryptSecret = (secret: string, sealed: string) => {
  const [version, iv, tag, data] = sealed.split(".")
  if (version !== "v1" || iv === undefined || tag === undefined || data === undefined) return undefined
  try {
    const decipher = NodeCrypto.createDecipheriv("aes-256-gcm", keyFor(secret), Buffer.from(iv, "base64url"))
    decipher.setAuthTag(Buffer.from(tag, "base64url"))
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8")
  } catch {
    return undefined
  }
}
