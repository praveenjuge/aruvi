/**
 * Files embedded in the compiled binary. The build entry fills this in before
 * the server starts; in development it stays empty and files come from disk.
 */
export const embedded: {
  /** Web build files keyed by URL path, such as `/index.html`. */
  webAssets: ReadonlyMap<string, string> | undefined
} = {
  webAssets: undefined
}
