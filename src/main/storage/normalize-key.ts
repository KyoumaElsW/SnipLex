/**
 * Normalizes a word or phrase into a canonical deduplication key.
 * Collapses whitespace, strips surrounding punctuation, and lowercases.
 */
export function normalizeLexiconKey(term: string): string {
  return term
    .trim()
    .replace(/^[\s"'`“”‘’.,!?;:()[\]{}<>]+|[\s"'`“”‘’.,!?;:()[\]{}<>]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
}
