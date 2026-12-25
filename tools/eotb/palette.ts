/**
 * Colour words of the Amiga builds of Eye of the Beholder (our own code): 12-bit 0x0RGB in big-endian words, each
 * nibble widened to 8 bits by repeating it. The top nibble is not used.
 */
export function eobAmigaWordToRGB(word: number): [number, number, number] {
  return [((word >> 8) & 15) * 17, ((word >> 4) & 15) * 17, (word & 15) * 17];
}

/** `count` big-endian u16 words from `offset` */
export function readBEWords(data: Uint8Array, offset: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => (data[offset + 2 * i]! << 8) | data[offset + 2 * i + 1]!);
}
