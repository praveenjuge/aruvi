import { strings } from "../strings.ts"

const units = ["kilobyte", "megabyte", "gigabyte", "terabyte"] as const

const formats = units.map((unit) => new Intl.NumberFormat(document.documentElement.lang || "en", { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: 1 }))

export const sizeText = (bytes: number) => {
  if (bytes < 1000) return strings.bytes(bytes)
  let value = bytes / 1000
  let index = 0
  while (value >= 1000 && index < units.length - 1) {
    value /= 1000
    index++
  }
  return formats[index]!.format(value)
}
