import type { TagSummary } from "@aruvi/api/domain/Item"

export const usesOf = (tag: TagSummary) => tag.personCount + tag.aiCount
