// Splits db/schema.sql into individual statements so the API can apply it
// through Neon's HTTP driver, which takes one statement (or one batch) at a
// time. Dollar-quoted bodies ($$ … $$) contain semicolons that must not split.
export function splitSql(source) {
  const text = String(source)
    .split('\n')
    .filter((line) => !/^\s*--/.test(line)) // drop full-line comments only
    .join('\n');
  const statements = [];
  let current = '';
  let dollar = null; // the active $$ / $tag$ delimiter
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '$') {
      const match = /^\$[A-Za-z_]*\$/.exec(text.slice(i));
      if (match) {
        const tag = match[0];
        if (!dollar) dollar = tag;
        else if (dollar === tag) dollar = null;
        current += tag;
        i += tag.length - 1;
        continue;
      }
    }
    if (text[i] === ';' && !dollar) {
      if (current.trim()) statements.push(current.trim());
      current = '';
      continue;
    }
    current += text[i];
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}
