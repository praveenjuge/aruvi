/** How much of a token is random: 18 bytes, as text. */
const RANDOM = 24

/** A shared link's token says whose library it's in, so it can be found without asking every one of them. */
export const shareToken = (userId: string, random: string) => `${userId}-${random}`

/** Whose library a token is for, or nothing when it can't be one. */
export const shareOwner = (token: string) => /^[\w-]{1,75}-[\w-]{24}$/.test(token) ? token.slice(0, -RANDOM - 1) : undefined
