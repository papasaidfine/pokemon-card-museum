export const SLOTS_PER_PAGE = 9;

/** Cover colors a binder can have. `key` is what the server stores; `label` is [English, Chinese]. */
export const BINDER_COLORS = [
  { key: 'oxblood', label: ['Oxblood', '酒红'], value: '#5a1f24' },
  { key: 'navy', label: ['Navy', '藏青'], value: '#1d2b4a' },
  { key: 'forest', label: ['Forest green', '墨绿'], value: '#1f3d30' },
  { key: 'charcoal', label: ['Charcoal', '炭黑'], value: '#26262a' },
  { key: 'ochre', label: ['Ochre', '赭黄'], value: '#7a5a1c' },
  { key: 'plum', label: ['Plum', '绛紫'], value: '#45264d' },
];

export const coverColor = (key) => BINDER_COLORS.find((color) => color.key === key)?.value ?? BINDER_COLORS[0].value;
