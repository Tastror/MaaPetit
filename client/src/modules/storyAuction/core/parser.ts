export function parseStories(input: string): string[] {
  return input.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
}
