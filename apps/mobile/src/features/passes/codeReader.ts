/** A phone reads codes with what Android has for it, so there is nothing to get ready. */
export async function readyReader(): Promise<void> {}

/** Deleting the picker's copy is the file system's job on a phone (codePicture.ts). */
export function letGo(_uri: string): void {}
