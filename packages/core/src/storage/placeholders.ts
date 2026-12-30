/**
 * Rewrite `?` positional placeholders into a native style, ignoring `?` that
 * appear inside string literals, quoted identifiers or comments.
 *   style 'dollar' → $1, $2 … (PostgreSQL)
 *   style 'named'  → :p1, :p2 … (Telegram Serverless db.run/db.all)
 */
export function rewritePlaceholders(
  sql: string,
  style: 'dollar' | 'named',
): { sql: string; count: number } {
  let out = '';
  let n = 0;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (ch === "'" || ch === '"') {
      const end = findQuoteEnd(sql, i, ch);
      out += sql.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      const nl = sql.indexOf('\n', i);
      const end = nl === -1 ? sql.length : nl;
      out += sql.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const close = sql.indexOf('*/', i + 2);
      const end = close === -1 ? sql.length : close + 2;
      out += sql.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '?') {
      n++;
      out += style === 'dollar' ? `$${n}` : `:p${n}`;
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return { sql: out, count: n };
}

function findQuoteEnd(sql: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < sql.length) {
    if (sql[i] === quote) {
      if (sql[i + 1] === quote) {
        i += 2; // escaped quote
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return sql.length;
}
