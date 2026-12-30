const RANDOM = 24

/** A shared link's token says whose library it's in, so it can be found without asking every one of them. */
export const shareToken = (userId: string, random: string) => `${userId}-${random}`

export const shareOwner = (token: string) => /^[\w-]{1,75}-[\w-]{24}$/.test(token) ? token.slice(0, -RANDOM - 1) : undefined
