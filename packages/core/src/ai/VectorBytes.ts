/**
 * Vectors as they're stored: each made one long, then a byte for each of its
 * numbers, one after the other. A quarter of the size of floats, and as good
 * for finding what's near.
 */
export const packVectors = (vectors: ReadonlyArray<ArrayLike<number>>) => {
  const packed = new Int8Array(vectors.reduce((sum, vector) => sum + vector.length, 0))
  let at = 0
  for (const vector of vectors) {
    let norm = 0
    for (let i = 0; i < vector.length; i++) norm += vector[i]! * vector[i]!
    const scale = norm > 0 ? 127 / Math.sqrt(norm) : 0
    for (let i = 0; i < vector.length; i++) packed[at++] = Math.round(vector[i]! * scale)
  }
  return new Uint8Array(packed.buffer)
}
