// Display-only size text. Stored labels stay as written ("22000g", "135ml")
// because they also identify variants; only what people read changes:
// 1000 g or more reads as kg, 1000 ml or more as L ("22kg", "1,5L").
const SIZE = /^(\d+(?:[.,]\d+)?)\s*(g|gr|gram|ml)$/i;
const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 });

export function displaySizeOf(value, unit) {
  const amount = Number(String(value).replace(',', '.'));
  const lower = String(unit || '').toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0) return `${value ?? ''}${unit ?? ''}`;
  const isWeight = lower === 'g' || lower === 'gr' || lower === 'gram';
  if (isWeight && amount >= 1000) return `${number.format(amount / 1000)}kg`;
  if (lower === 'ml' && amount >= 1000) return `${number.format(amount / 1000)}L`;
  return `${number.format(amount)}${isWeight ? 'g' : lower}`;
}

export function displaySize(label) {
  if (label === null || label === undefined) return '';
  const text = String(label).trim();
  const match = SIZE.exec(text);
  return match ? displaySizeOf(match[1], match[2]) : text;
}
