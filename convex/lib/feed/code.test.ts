import { describe, expect, test } from 'vitest';

import { type Block, htmlToBlocks, MAX_ENTRIES, MAX_SIZE, MAX_SPANS } from './blocks';

const BASE = 'https://example.com/posts/1';

/** The one block `html` gives, which must be code. */
function codeOf(html: string) {
  const { blocks, omitted } = htmlToBlocks(html, BASE);
  expect(omitted).not.toContain('code');
  const code = blocks.find((block): block is Extract<Block, { type: 'code' }> => block.type === 'code');
  if (!code) throw new Error(`no code block in ${JSON.stringify(blocks)}`);
  return code.lines;
}

/** Each line as its plain text. */
const textOf = (lines: { text: string }[][]) => lines.map((line) => line.map((token) => token.text).join(''));

describe('code in an Article is kept, as code (FEE-149)', () => {
  test('plain code keeps its lines, indentation and blank lines exactly, entities decoded', () => {
    const lines = codeOf('<pre><code>if (a &amp;&amp; b) {\n    go();\n\n}\n</code></pre>');
    expect(textOf(lines)).toEqual(['if (a && b) {', '    go();', '', '}']);
    expect(lines.flat().every((token) => !('role' in token))).toBe(true);
  });

  test('tags inside code give only their text, never their markup or links', () => {
    const lines = codeOf('<pre><code><a href="https://evil.example">curl</a> <b onclick="x()">-s</b><script>steal()</script></code></pre>');
    expect(textOf(lines)).toEqual(['curl -s']);
    expect(JSON.stringify(lines)).not.toMatch(/evil|onclick|href|steal/);
  });

  // React Native's blog: Prism, a div per line, each ending in <br>, with GitHub's colours inline (ignored).
  test("Prism's tokens keep the role the source gave them, and its inline colours are dropped", () => {
    const lines = codeOf(
      '<pre class="prism-code language-tsx" style="color:#24292e"><code>' +
        '<div class="token-line"><span class="token keyword" style="color:#d73a49">const</span><span class="token plain"> ref </span>' +
        '<span class="token operator">=</span><span class="token plain"> </span><span class="token function">useRef</span>' +
        '<span class="token punctuation">(</span><span class="token string">\'a\'</span><span class="token punctuation">);</span><br></div>' +
        '<div class="token-line"><span class="token plain"> </span><br></div>' +
        '<div class="token-line"><span class="token comment">// done</span><br></div>' +
        '</code></pre>',
    );
    expect(lines).toEqual([
      [{ text: 'const', role: 'keyword' }, { text: ' ref = ' }, { text: 'useRef', role: 'function' }, { text: '(' }, { text: "'a'", role: 'string' }, { text: ');' }],
      [{ text: ' ' }],
      [{ text: '// done', role: 'comment' }],
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/#24292e|#d73a49|color/);
  });

  // react.dev: Sandpack's CodeMirror, a div per line with <br/> inside, `sp-syntax-*` classes.
  test("Sandpack's tokens keep their roles, and a JSX tag's brackets aren't coloured as its name", () => {
    const lines = codeOf(
      '<pre class="sp-cm"><code>' +
        '<div class="cm-line "><span class="sp-syntax-keyword">import</span> <span class="sp-syntax-punctuation">{</span> ' +
        '<span class="sp-syntax-plain">ViewTransition</span> <span class="sp-syntax-punctuation">}</span> ' +
        '<span class="sp-syntax-keyword">from</span> <span class="sp-syntax-string">&#x27;react&#x27;</span><br/></div>' +
        '<div class="cm-line "><br/></div>' +
        '<div class="cm-line ">  <span class="sp-syntax-tag"><span class="sp-syntax-punctuation">&lt;</span>' +
        '<span class="sp-syntax-definition">Component</span><span class="sp-syntax-punctuation"> /&gt;</span></span><br/></div>' +
        '</code></pre>',
    );
    expect(lines).toEqual([
      [{ text: 'import', role: 'keyword' }, { text: ' { ViewTransition } ' }, { text: 'from', role: 'keyword' }, { text: ' ' }, { text: "'react'", role: 'string' }],
      [],
      [{ text: '  <' }, { text: 'Component', role: 'function' }, { text: ' />' }],
    ]);
  });

  // Expo's blog: Prism lines with no colours of their own, a blank line drawn as a span holding a newline.
  test("Expo's lines, blank ones included, come through in order", () => {
    const lines = codeOf(
      '<pre class="grid whitespace-pre">' +
        '<div class="token-line"><span class="token plain">npx expo </span><span class="token keyword">install</span></div>' +
        '<div class="token-line"><span class="token plain" style="display:inline-block">\n</span></div>' +
        '<div class="token-line"><span class="token plain">done</span></div>' +
        '</pre>',
    );
    expect(textOf(lines)).toEqual(['npx expo install', '', 'done']);
    expect(lines[0]).toEqual([{ text: 'npx expo ' }, { text: 'install', role: 'keyword' }]);
  });

  test("highlight.js's classes are read too", () => {
    const lines = codeOf('<pre><code class="hljs"><span class="hljs-keyword">let</span> x = <span class="hljs-string">"y"</span>;</code></pre>');
    expect(lines).toEqual([[{ text: 'let', role: 'keyword' }, { text: ' x = ' }, { text: '"y"', role: 'string' }, { text: ';' }]]);
  });

  test("a class that only looks like a role, outside a highlighter's names, colours nothing", () => {
    const lines = codeOf('<pre><code><span class="keyword">let</span> <span class="string-thing">x</span></code></pre>');
    expect(lines).toEqual([[{ text: 'let x' }]]);
  });

  test('a code block sits in its place among the other blocks', () => {
    const { blocks } = htmlToBlocks('<p>Before</p><pre>x = 1</pre><p>After</p>', BASE);
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'code', 'paragraph']);
  });

  test('an empty code block leaves nothing behind', () => {
    expect(htmlToBlocks('<p>a</p><pre>  \n </pre>', BASE).blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'a' }] }]);
  });
});

describe('hostile code stays within the caps (FEE-149, Q8)', () => {
  test(`a code block of ${MAX_ENTRIES + 500} lines keeps ${MAX_ENTRIES}, and notes the rest as omitted`, () => {
    const { blocks, omitted } = htmlToBlocks(`<pre>${'x\n'.repeat(MAX_ENTRIES + 500)}</pre>`, BASE);
    const code = blocks.find((block) => block.type === 'code');
    expect(code && code.type === 'code' && code.lines.length).toBe(MAX_ENTRIES);
    expect(omitted).toContain('other');
  });

  test(`past ${MAX_SPANS} coloured tokens, the rest keep their text but lose their colour`, () => {
    const lines = codeOf(`<pre>${'<span class="token keyword">k</span> '.repeat(MAX_SPANS + 500)}</pre>`);
    expect(lines.flat().filter((token) => 'role' in token)).toHaveLength(MAX_SPANS);
    // Coloured tokens and the plain text between them: well under the 8192 items a Convex array holds.
    expect(lines.flat().length).toBeLessThanOrEqual(2 * MAX_SPANS + 1);
    expect(textOf(lines)[0]).toHaveLength((MAX_SPANS + 500) * 2);
  });

  test('a code block bigger than an Article may store is left out, and noted', () => {
    const { blocks, omitted } = htmlToBlocks(`<p>Kept.</p><pre>${'y'.repeat(MAX_SIZE)}</pre>`, BASE);
    expect(blocks[0]).toEqual({ type: 'paragraph', spans: [{ text: 'Kept.' }] });
    expect(JSON.stringify(blocks).length).toBeLessThan(MAX_SIZE);
    expect(omitted).toContain('other');
  });

  test('code nested 10,000 deep is read quickly and never throws', () => {
    const html = `<pre>${'<span class="token keyword">'.repeat(10_000)}deep${'</span>'.repeat(10_000)}</pre>`;
    const start = performance.now();
    expect(() => htmlToBlocks(html, BASE)).not.toThrow();
    expect(performance.now() - start).toBeLessThan(500);
  });
});
