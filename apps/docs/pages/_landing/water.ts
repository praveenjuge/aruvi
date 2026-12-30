/**
 * The falling water, drawn once at build time. Each layer is one picture that
 * repeats down the page and slides by its own height, so the browser moves four
 * layers instead of repainting eighty strands.
 */
const width = 800
const layers = [{ height: 520, seconds: 2.6 }, { height: 640, seconds: 3.9 }, { height: 760, seconds: 5.4 }, { height: 900, seconds: 7.5 }]
const strands = 21

/** The same "random" numbers on every build. */
const random = (seed: number, salt: number) => {
  const value = Math.sin((seed + 1) * salt) * 9973
  return value - Math.floor(value)
}

const strand = (seed: number, height: number) => {
  const r = (salt: number) => random(seed, salt)
  // Three dice make a bell: thick in the middle, thin at the edges.
  // The wide, faint ones stay near the middle, where their edges don't show.
  const wide = seed % 7 === 0
  const x = 50 + (r(1.7) + r(5.3) + r(8.9) - 1.5) * (wide ? 16 : 34)
  const thickness = wide ? 14 + r(3.1) * 26 : 1.5 + r(3.1) * 2.5
  const opacity = (wide ? 0.13 : 0.3 + r(9.1) * 0.6) * (0.35 + 0.65 * Math.max(0, 1 - Math.abs(x - 50) / 50))
  const top = Math.round(r(2.3) * height)
  // Twice, so a strand that runs off the bottom comes back in at the top.
  return [top - height, top].map((y) =>
    `<rect x="${(x * width / 100).toFixed(1)}" y="${y}" width="${thickness.toFixed(1)}" height="${height}" fill="url(#${r(4.4) > 0.55 ? "a" : "b"})" opacity="${opacity.toFixed(2)}"/>`
  ).join("")
}

const gradient = (id: string, color: string) =>
  `<linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".22"/><stop offset=".55" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity=".22"/></linearGradient>`

export const waterLayers = layers.map(({ height, seconds }, layer) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${gradient("a", "#e8faed")}${gradient("b", "#7acc90")}${
    Array.from({ length: strands }, (_, i) => strand(layer * strands + i, height)).join("")
  }</svg>`
  return { height, seconds, image: `url("data:image/svg+xml,${encodeURIComponent(svg).replaceAll("'", "%27")}")` }
})
