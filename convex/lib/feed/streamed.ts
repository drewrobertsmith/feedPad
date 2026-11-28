/**
 * Pages streamed by React's server rendering (FEE-145): the page arrives with `<template id="B:n">` placeholders
 * where content goes, the content further down in hidden `<div hidden id="S:m">` blocks, and inline instructions,
 * `$RC("B:n","S:m")`, that a browser's script runs to move each block into its placeholder. Its two counters can
 * differ, so the instructions, not the numbers, say which block goes where.
 *
 * No script runs here (T18): the instructions are read as text, and the move is plain DOM moving. A hidden block
 * that no instruction pairs with a placeholder stays hidden, since it may be something the page really hides.
 */

/** React's instruction to reveal a streamed block in its placeholder: `$RC("B:0","S:0")`. */
const REVEAL = /\$RC\("(B:\d+)","(S:\d+)"\)/g;

/**
 * Moves each streamed block into its placeholder, in the order the page's instructions give, as the browser would.
 * Returns whether anything moved: a moved block can sit deeper than the markup did, so the caller bounds it again.
 */
export function revealStreamed(document: Document): boolean {
  // Found once, up front: looking each instruction's ids up in the page would cost instructions × elements (Q8).
  const parts = new Map<string, Element>();
  for (const part of document.querySelectorAll('template[id^="B:"], div[hidden][id^="S:"]')) {
    if (!parts.has(part.id)) parts.set(part.id, part);
  }
  if (parts.size === 0) return false;
  let moved = false;
  for (const script of document.querySelectorAll('script')) {
    for (const [, placeholderId, segmentId] of (script.textContent ?? '').matchAll(REVEAL)) {
      const placeholder = parts.get(placeholderId!);
      const segment = parts.get(segmentId!);
      // A placeholder inside its own block has nowhere to put it.
      if (!placeholder || !segment || segment.contains(placeholder)) continue;
      placeholder.replaceWith(...segment.childNodes);
      segment.remove();
      parts.delete(placeholderId!);
      parts.delete(segmentId!);
      moved = true;
    }
  }
  return moved;
}
