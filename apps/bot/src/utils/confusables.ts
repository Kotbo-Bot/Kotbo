/** Caractères qui se lisent comme une lettre latine, communs aux tags et aux pseudos. */

/** Chiffres et symboles. Le « 1 » vaut aussi un « i » : à l'appelant d'en tenir compte. */
export const DIGIT_LOOKALIKES: Readonly<Record<string, string>> = {
  '0': 'o', '1': 'l', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g', '@': 'a', '$': 's', '!': 'i', '|': 'l',
};

/** Lettres d'autres alphabets. */
export const LETTER_LOOKALIKES: Readonly<Record<string, string>> = {
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't',
  'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'ԁ': 'd', 'ɡ': 'g', 'ο': 'o', 'α': 'a', 'ν': 'v', 'ρ': 'p',
  'τ': 't', 'κ': 'k', 'ι': 'i', 'β': 'b', 'ε': 'e',
};
