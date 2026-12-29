// Six market attributes: 3 colors × 3 shapes. Each item carries one color
// and one shape. Demand and saturation are tracked per attribute type
// (color and shape independently), not per combination.

export const COLOR_IDS = ['GREEN', 'BLUE', 'RED'];
export const SHAPE_IDS = ['CUBE', 'SPHERE', 'PYRAMID'];

export const COLOR_LABELS = {
  GREEN: 'GREEN',
  BLUE: 'BLUE',
  RED: 'RED',
};
export const COLOR_EMOJIS = {
  GREEN: '🟩',
  BLUE: '🟦',
  RED: '🟥',
};
export const SHAPE_LABELS = {
  CUBE: 'CUBE',
  SPHERE: 'SPHERE',
  PYRAMID: 'PYRAMID',
};
export const SHAPE_EMOJIS = {
  CUBE: '🧊',
  SPHERE: '🔵',
  PYRAMID: '🔺',
};

// Every attribute type tracked by the market: 3 colors + 3 shapes = 6.
export function allAttributeRefs() {
  return [
    { kind: 'color', id: 'GREEN' },
    { kind: 'color', id: 'BLUE' },
    { kind: 'color', id: 'RED' },
    { kind: 'shape', id: 'CUBE' },
    { kind: 'shape', id: 'SPHERE' },
    { kind: 'shape', id: 'PYRAMID' },
  ];
}

export function isColor(id) { return COLOR_IDS.includes(id); }
export function isShape(id) { return SHAPE_IDS.includes(id); }
export function labelOf(kind, id) {
  return kind === 'color' ? COLOR_LABELS[id] : SHAPE_LABELS[id];
}
export function emojiOf(kind, id) {
  return kind === 'color' ? COLOR_EMOJIS[id] : SHAPE_EMOJIS[id];
}
