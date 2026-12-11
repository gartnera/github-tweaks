import type { Category } from './categories';
import { pluralize } from './format';

/**
 * How the switched-on categories are named, as Geld names them: with one on, in its words ("6 tests", "test files");
 * with several, as hidden files ("9 hidden", "hidden files").
 */
function only(categories: readonly Category[]): Category | null {
  return categories.length === 1 ? (categories[0] ?? null) : null;
}

/** The compact count label: "6 tests", "1 doc", "9 hidden". */
export function countLabel(categories: readonly Category[], count: number): string {
  const one = only(categories);
  return one === null ? pluralize(count, 'hidden', 'hidden') : pluralize(count, one.shortNoun, one.shortNounPlural);
}

/** A count for sentences: "6 test files", "1 file", "9 files" (several categories: the row says they are hidden). */
export function filesPhrase(categories: readonly Category[], count: number): string {
  const one = only(categories);
  return one === null ? pluralize(count, 'file', 'files') : pluralize(count, one.noun, one.nounPlural);
}

/** "test files", "hidden files": what the tweak sets aside, for buttons and sentences. */
export function setAsidePlural(categories: readonly Category[]): string {
  return only(categories)?.nounPlural ?? 'hidden files';
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
