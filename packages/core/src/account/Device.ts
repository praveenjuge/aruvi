const browsers: ReadonlyArray<readonly [RegExp, string]> = [
  [/Edg\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/Firefox\/|FxiOS/, "Firefox"],
  [/Chrome\/|CriOS/, "Chrome"],
  [/Safari\//, "Safari"],
  [/^curl\//, "curl"]
]

const systems: ReadonlyArray<readonly [RegExp, string]> = [
  [/iPhone|iPad|iPod/, "iOS"],
  [/Android/, "Android"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"]
]

const first = (list: ReadonlyArray<readonly [RegExp, string]>, userAgent: string) =>
  list.find(([pattern]) => pattern.test(userAgent))?.[1]

/** Aruvi's own app, when that's what asked, by what the app says it is. */
export const describeApp = (userAgent: string | null | undefined) => {
  const system = /^Aruvi\/[\d.]+ \((iPhone|iPad|Mac|Android)\b/.exec(userAgent ?? "")?.[1]
  return system === undefined ? undefined : `Aruvi for ${system}`
}

export const describeDevice = (userAgent: string | null | undefined) => {
  if (userAgent == null || userAgent.trim() === "") return "Unknown device"
  const app = describeApp(userAgent)
  if (app !== undefined) return app
  const browser = first(browsers, userAgent)
  const system = first(systems, userAgent)
  if (browser !== undefined && system !== undefined) return `${browser} on ${system}`
  return browser ?? system ?? "Unknown device"
}
