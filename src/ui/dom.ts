import { ATTR_UI } from '../github/diff-view';

type Child = Node | string;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, children: readonly Child[] = []): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

/** Marks a root element of ours, so the page observer ignores changes inside it. */
export function own<T extends HTMLElement>(element: T): T {
  element.setAttribute(ATTR_UI, '');
  return element;
}
