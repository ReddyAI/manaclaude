/**
 * The barcode library, bwip-js (MIT), in a file of its own: it is a big one,
 * so nothing loads it until a card needs it.
 */

/** What it answers: the widths of the bars and spaces in turn, or squares row by row. */
export type RawBarcode = { sbs: number[] } | { pixs: number[]; pixx: number; pixy: number };
export type DrawRaw = (name: string, text: string, options: string) => RawBarcode[];

export async function loadBarcodeLibrary(): Promise<DrawRaw> {
  // Its types describe another call under this name than the one it hands out.
  const library = (await import('bwip-js/generic')) as unknown as { default: { raw: DrawRaw } };
  return library.default.raw;
}
