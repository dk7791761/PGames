// Last Card's cards, shared by the screen (which runs the game) and the phone
// (which shows your hand). A card is a two-character code: its colour (r, y,
// g, b, or w for wild) and its value (0-9, S skip, R reverse, D draw two,
// W wild, F wild draw four). "r7" is a red 7, "bS" a blue skip, "wF" a wild
// draw four.

export type CardColor = 'r' | 'y' | 'g' | 'b';
export type CardValue = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'S' | 'R' | 'D' | 'W' | 'F';

/** In the order a wild's colour is chosen (the phone's picker sends 0-3). */
export const CARD_COLORS: CardColor[] = ['r', 'y', 'g', 'b'];

export const COLOR_HEX: Record<CardColor | 'w', string> = {
  r: '#E5383B',
  y: '#F2B705',
  g: '#2BA84A',
  b: '#2F6FED',
  w: '#15171C',
};

export const COLOR_NAME: Record<CardColor, string> = { r: 'Red', y: 'Yellow', g: 'Green', b: 'Blue' };

const VALUE_NAME: Record<string, string> = { S: 'Skip', R: 'Reverse', D: 'Draw Two', W: 'Wild', F: 'Wild Draw Four' };

export const colorOf = (code: string) => code[0] as CardColor | 'w';
export const valueOf = (code: string) => code[1] as CardValue;
export const isWild = (code: string) => code[0] === 'w';

/** "Red 7", "Blue Skip", "Wild Draw Four". */
export function cardName(code: string): string {
  const v = valueOf(code);
  if (isWild(code)) return VALUE_NAME[v] ?? 'Wild';
  return `${COLOR_NAME[colorOf(code) as CardColor]} ${VALUE_NAME[v] ?? v}`;
}

/** The big mark in the middle of a card: a number, or a short label for the
 *  action cards ("+2", "+4"). Skip, reverse and wild are drawn as symbols. */
export function cardMark(code: string): string {
  const v = valueOf(code);
  return v === 'D' ? '+2' : v === 'F' ? '+4' : v;
}
