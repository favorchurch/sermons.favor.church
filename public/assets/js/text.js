// Shared text normalisation: lower case, accents removed, whitespace collapsed and trimmed.
export function foldText(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
