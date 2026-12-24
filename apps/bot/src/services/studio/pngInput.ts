/** PNG reçu en base64 (avec ou sans préfixe `data:`) : null s'il n'en est pas un ou s'il dépasse la limite. */
export function decodePng(input: string, maxBytes: number): Buffer | null {
  const buffer = Buffer.from(input.replace(/^data:image\/png;base64,/, ''), 'base64');
  const isPng = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return isPng && buffer.length <= maxBytes ? buffer : null;
}
