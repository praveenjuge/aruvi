let address: string | undefined

/** Where agents and apps reach this Aruvi. */
export const serverAddress = () => address ?? location.origin

/** For the demo, which has no server of its own to name. */
export const pretendAddress = (instead: string) => void (address = instead)
