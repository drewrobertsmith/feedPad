/** Windows-1252's own characters in 0x80–0x9F, the ones Latin-1 lacks. */
const SPECIALS: Record<string, number> = { '’': 0x92, '“': 0x93, '”': 0x94, '—': 0x97 };

/** `text` as Windows-1252 bytes (which are ISO-8859-1's for Latin-1 text), for bodies in an older encoding (FEED-169). */
export function latin(text: string): Uint8Array {
  return Uint8Array.from(text, (char) => {
    const code = SPECIALS[char] ?? char.charCodeAt(0);
    if (code > 0xff) throw new Error(`${char} isn't in Windows-1252`);
    return code;
  });
}
