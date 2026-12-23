export type Selection = 'next' | 'previous' | 'repeat';

// The cursor counts successful copies. Looking up a candidate never consumes it.
export function selectStory(lines: readonly string[], cursor: number, action: Selection) {
  const position = cursor + (action === 'next' ? 1 : action === 'previous' ? -1 : 0);
  if (position < 1 || position > lines.length) return null;
  return { position, text: lines[position - 1] };
}
