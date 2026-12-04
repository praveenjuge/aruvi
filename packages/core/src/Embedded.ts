/**
 * Files embedded in the compiled binary. The build entry fills this in before
 * the server starts; in development both stay empty and files come from disk.
 */
export const embedded: {
  /** Path of the bundled sqlite-vec library inside the binary. */
  vecLibrary: string | undefined
  /** Web build files keyed by URL path, such as `/index.html`. */
  webAssets: ReadonlyMap<string, string> | undefined
} = {
  vecLibrary: undefined,
  webAssets: undefined
}
