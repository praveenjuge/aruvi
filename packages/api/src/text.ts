/** Text without control characters, which could move a terminal's cursor, hide lines or write to its clipboard. Keeps tabs and line breaks. */
export const withoutControls = (text: string) => text.replace(/[^\P{Cc}\t\n]/gu, "")

/** Text from a stranger, as one line. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").replace(/\p{Cc}/gu, "").trim()
