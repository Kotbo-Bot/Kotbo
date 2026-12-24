/** Style commun des noms de salons : emoji, séparateur, police unicode. */
export type ChannelFont = 'normal' | 'bold' | 'mono';

/** Début des lettres (a, A) et des chiffres dans les alphabets mathématiques d'Unicode. */
const FONT_BASES = { bold: [0x1d5ee, 0x1d5d4, 0x1d7ec], mono: [0x1d68a, 0x1d670, 0x1d7f6] } as const;

export function applyFont(text: string, font: ChannelFont): string {
  if (font === 'normal') return text;
  const [lower, upper, digit] = FONT_BASES[font];
  return text.replace(/[a-zA-Z0-9]/g, (c) =>
    String.fromCodePoint(c >= 'a' ? lower + c.charCodeAt(0) - 97 : c >= 'A' ? upper + c.charCodeAt(0) - 65 : digit + c.charCodeAt(0) - 48),
  );
}

export type ChannelNameStyle = { emoji: string; separator: string; font: ChannelFont };

/** `emoji` vide : chaque salon garde le sien. Sans emoji du tout, pas de séparateur. */
export function styleChannelName(name: string, style: ChannelNameStyle): string {
  // NFKC ramène une ancienne police unicode aux lettres simples avant d'appliquer la nouvelle.
  const plain = name.normalize('NFKC');
  const [, lead, base] = /^([^\p{L}\p{N}]*)(.*)$/su.exec(plain)!;
  if (!base) return name;
  const own = /\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic})*/u.exec(lead)?.[0] ?? '';
  const emoji = style.emoji.trim() || own;
  return [...((emoji ? emoji + style.separator : '') + applyFont(base, style.font))].slice(0, 100).join('');
}
