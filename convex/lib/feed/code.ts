import { isTag, isText, type ChildNode, type Element } from 'domhandler';

/**
 * Code in an Article (FEE-149): its lines exactly as written, each a run of tokens. A token keeps the role the
 * source's highlighter gave it, read from its class, so the Reading view colours what the author's site coloured,
 * in feedSmith's own palette. Only text and a role survive: no markup, links or the page's own colours.
 */
export type CodeRole = 'keyword' | 'string' | 'comment' | 'function';
export type CodeToken = { text: string; role?: CodeRole };

/**
 * A highlighter's token names for each role: Prism (`token keyword`), highlight.js (`hljs-keyword`) and Sandpack's
 * CodeMirror (`sp-syntax-keyword`). Anything else a highlighter names (punctuation, operators, plain) has no role.
 */
const ROLES = new Map<string, CodeRole>([
  ...['keyword', 'boolean', 'builtin', 'built_in', 'literal', 'atrule', 'important'].map((name) => [name, 'keyword'] as const),
  ...['string', 'char', 'template-string', 'attr-value', 'regex'].map((name) => [name, 'string'] as const),
  ...['comment', 'prolog', 'doctype', 'cdata'].map((name) => [name, 'comment'] as const),
  ...['function', 'function-variable', 'class-name', 'title', 'definition'].map((name) => [name, 'function'] as const),
]);

/**
 * What a highlighter says about an element: `undefined` when it isn't one of its tokens (it inherits its parent's
 * role), `null` for a token with no role (it clears it), or the role.
 */
function roleOf(element: Element): CodeRole | null | undefined {
  const classes = (element.attribs.class ?? '').split(/\s+/).filter(Boolean);
  const prism = classes.includes('token');
  let named: string[] = prism ? classes : [];
  for (const name of classes) {
    if (name.startsWith('hljs-')) named = [...named, name.slice(5)];
    if (name.startsWith('sp-syntax-')) named = [...named, name.slice(10)];
  }
  if (!prism && named.length === 0) return undefined;
  for (const name of named) {
    const role = ROLES.get(name);
    if (role) return role;
  }
  return null;
}

/** Elements that each hold one line in a highlighter's markup. */
const LINE = new Set(['div', 'p', 'li']);
/** Dropped with everything inside them, as everywhere else in an Article (T17). */
const DROPPED = new Set(['script', 'style', 'noscript', 'template', 'svg', 'math', 'button', 'select', 'textarea']);

export type CodeCaps = { maxLines: number; maxColoured: number; maxDepth: number };

/**
 * The lines of a `<pre>`, at most `maxLines` (`cut` says the rest were left out), with at most `maxColoured`
 * coloured tokens: past it, tokens keep their text but lose their role. Leading and trailing blank lines are dropped.
 */
export function codeLines(pre: Element, { maxLines, maxColoured, maxDepth }: CodeCaps): { lines: CodeToken[][]; cut: boolean } {
  const lines: CodeToken[][] = [[]];
  let coloured = 0;
  let cut = false;
  const line = () => lines[lines.length - 1]!;
  const newLine = () => {
    if (lines.length >= maxLines) cut = true;
    else lines.push([]);
  };
  const add = (text: string, role: CodeRole | undefined) => {
    const kept = role && coloured < maxColoured ? role : undefined;
    const last = line().at(-1);
    if (last && last.role === kept) {
      last.text += text;
      return;
    }
    if (kept) coloured++;
    line().push(kept ? { text, role: kept } : { text });
  };
  const text = (data: string, role: CodeRole | undefined) => {
    const parts = data.replace(/\r\n?/g, '\n').replace(/ /g, ' ').split('\n');
    parts.forEach((part, i) => {
      if (i > 0) newLine();
      if (part && !cut) add(part, role);
    });
  };
  const walk = (nodes: ChildNode[], role: CodeRole | undefined, depth: number) => {
    if (depth > maxDepth) return;
    for (const node of nodes) {
      if (cut) return;
      if (isText(node)) {
        text(node.data, role);
        continue;
      }
      if (!isTag(node)) continue;
      const name = node.name.toLowerCase();
      if (DROPPED.has(name)) continue;
      if (name === 'br') {
        newLine();
        continue;
      }
      // A highlighter's line starts on a fresh line, unless the one before already ended there.
      if (LINE.has(name) && line().length > 0) newLine();
      const own = roleOf(node);
      walk(node.children, own === undefined ? role : (own ?? undefined), depth + 1);
    }
  };
  walk(pre.children, undefined, 0);
  while (lines.length && lines[0]!.every((token) => !token.text.trim())) lines.shift();
  while (lines.length && lines.at(-1)!.every((token) => !token.text.trim())) lines.pop();
  return { lines, cut };
}
