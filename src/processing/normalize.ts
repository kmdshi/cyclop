const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HEX_0X_RE = /\b0x[0-9a-f]+\b/gi;
/** Must contain a digit, so plain words are kept. */
const LONG_HEX_RE = /\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/gi;
/** main.js:10:5, file.dart:42 */
const LINE_COL_RE = /(?<=[\w)\]])(?::\d+){1,2}(?=$|[\s),\]])/g;
/** "line 42", "column 7" */
const LINE_WORD_RE = /\b(line|col|column|row)\s*\d+/gi;
const NUMBER_RE = /\d+(?:\.\d+)?/g;

export function normalizeMessage(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(UUID_RE, '<uuid>')
    .replace(HEX_0X_RE, '<hex>')
    .replace(LONG_HEX_RE, '<hex>')
    .replace(LINE_COL_RE, '')
    .replace(LINE_WORD_RE, '$1')
    .replace(NUMBER_RE, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

export function normalizePath(p: string | null | undefined): string {
  if (!p) return '';
  let s = p.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, ''); // https://host
  s = s.replace(/[?#].*$/, '');
  s = s.replace(UUID_RE, '<uuid>');
  s = s.replace(/[.-][0-9a-f]{6,}(?=\.\w+$)/gi, ''); // main.8f3a2b1c.js → main.js
  s = s.replace(LINE_COL_RE, '');
  return s;
}

export function normalizeFunction(f: string | null | undefined): string {
  if (!f) return '?';
  return f.replace(UUID_RE, '<uuid>').replace(HEX_0X_RE, '<hex>').replace(LONG_HEX_RE, '<hex>').trim() || '?';
}
