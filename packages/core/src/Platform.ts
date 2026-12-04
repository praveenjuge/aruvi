import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { Layer } from "effect"
import { Aead, Digest, Kdf, SecureRandom } from "effect/crypto"

/** The file system, paths and Web Crypto that Aruvi's services run on. */
export const PlatformLive = Layer.mergeAll(
  BunFileSystem.layer,
  BunPath.layer,
  Digest.layerWebCrypto,
  Kdf.layerWebCrypto,
  Aead.layerWebCrypto
).pipe(Layer.provideMerge(SecureRandom.layerWebCrypto))
