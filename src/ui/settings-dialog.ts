import type { Category, CategoryId } from '../core/categories';
import { CATEGORIES, GROUP_KEYS, groupKey } from '../core/categories';
import { createMatcher } from '../core/matcher';
import type { Settings } from '../core/settings';
import { h, own } from './dom';

function checkbox(name: string, label: string, checked: boolean, hint = ''): HTMLLabelElement {
  const input = h('input', { type: 'checkbox', name });
  input.checked = checked;
  return h('label', { title: hint }, [input, ' ', label]);
}

function hint(text: string): HTMLParagraphElement {
  return h('p', { class: 'ght-settings__hint' }, [text]);
}

/** A category's switch, and under a fold its built-in groups and the reader's extra patterns for it. */
function categoryBlock(category: Category, current: Settings): HTMLElement {
  const extra = h('textarea', { name: 'extra:' + category.id, class: 'form-control', spellcheck: 'false', placeholder: 'Extra ' + category.nounPlural });
  extra.value = current.extraPatterns[category.id] ?? '';
  return h('div', { class: 'ght-settings__category' }, [
    checkbox('cat:' + category.id, category.title, current.categories.includes(category.id), category.description),
    h('details', {}, [
      h('summary', {}, ['Patterns']),
      ...category.groups.map((group) => checkbox('group:' + groupKey(category.id, group.id), group.label, !current.disabledGroups.includes(groupKey(category.id, group.id)), group.patterns.join('  '))),
      extra,
    ]),
  ]);
}

/** Opens the settings as a modal dialog; `onSave` gets the new settings. */
export function openSettings(current: Settings, repo: string | null, onSave: (next: Settings) => void): void {
  document.querySelector('dialog.ght-settings')?.remove();

  const rules = h('textarea', { name: 'repoRules', class: 'form-control', spellcheck: 'false' });
  rules.value = current.repoRules;
  const testerInput = h('input', { type: 'text', class: 'form-control input-sm', placeholder: 'src/foo.test.ts', spellcheck: 'false' });
  const testerOut = hint('');

  const form = h('form', { method: 'dialog' });
  const read = (): Settings => {
    const flag = (name: string): boolean => form.querySelector<HTMLInputElement>('input[name="' + name + '"]')?.checked === true;
    return {
      testSplit: flag('testSplit'),
      headerCounts: flag('headerCounts'),
      approve: flag('approve'),
      approveMerge: flag('approveMerge'),
      confirmMerge: flag('confirmMerge'),
      returnToPull: flag('returnToPull'),
      expandLargeDiffs: flag('expandLargeDiffs'),
      hideWhitespace: flag('hideWhitespace'),
      treeHistory: flag('treeHistory'),
      categories: CATEGORIES.filter((category) => flag('cat:' + category.id)).map((category) => category.id),
      disabledGroups: GROUP_KEYS.filter((key) => !flag('group:' + key)),
      extraPatterns: Object.fromEntries(
        CATEGORIES.map((category): [CategoryId, string] => [category.id, form.querySelector<HTMLTextAreaElement>('textarea[name="extra:' + category.id + '"]')?.value ?? '']).filter(([, text]) => text.trim() !== ''),
      ),
      repoRules: rules.value,
    };
  };
  const test = (): void => {
    const path = testerInput.value.trim();
    if (path === '') {
      testerOut.textContent = '';
      return;
    }
    const verdict = createMatcher(read(), repo).explain(path);
    testerOut.textContent =
      verdict.category !== null
        ? 'Hidden as ' + verdict.category.title + ', matched by ' + verdict.pattern + ' (' + verdict.source + ')'
        : verdict.rescuedBy !== null
          ? 'Not hidden, rescued by ' + verdict.rescuedBy
          : 'Not hidden';
  };

  const cancel = h('button', { type: 'button', class: 'btn' }, ['Cancel']);
  const save = h('button', { type: 'submit', class: 'btn btn-primary' }, ['Save']);
  form.append(
    h('fieldset', {}, [
      h('legend', {}, ['Tweaks']),
      checkbox('testSplit', 'Hidden files (tests, and the categories below) in their own section, at the bottom of diffs and the file tree', current.testSplit),
      checkbox('headerCounts', 'Header line and file counts leave out hidden files (hover "N tests" for the breakdown)', current.headerCounts),
      checkbox('approve', 'Review buttons (✓ ✗ 💬) in place of GitHub review button', current.approve),
      checkbox('approveMerge', '🚀 Approve and merge button, live while ⌘ / Ctrl is held', current.approveMerge),
      checkbox('confirmMerge', 'Ask before Approve and merge', current.confirmMerge),
      checkbox('returnToPull', 'After a review or merge from the review buttons, go to the pull request\'s main page (Conversation)', current.returnToPull),
      checkbox('expandLargeDiffs', 'Load large diffs GitHub collapses', current.expandLargeDiffs),
      checkbox('hideWhitespace', 'Hide whitespace changes on diff pages (?w=1, unless turned off there)', current.hideWhitespace),
      checkbox('treeHistory', 'Opening files from the file tree adds no browser history (Back leaves the diff)', current.treeHistory),
    ]),
    h('fieldset', {}, [
      h('legend', {}, ['Hidden files']),
      hint('A file goes to the first category that matches it. Extra patterns: one per line, gitignore style. !pattern keeps a path out of that category. [owner/repo] or [owner] scopes the lines below it, [*] goes back to every repository. # starts a comment.'),
      ...CATEGORIES.map((category) => categoryBlock(category, current)),
    ]),
    h('fieldset', {}, [
      h('legend', {}, ['Repository rules']),
      hint('Where the tweaks run. owner/repo turns them off there, owner for all its repositories, !owner/repo turns them back on, * then !owner/* is an allowlist. The last matching line wins. Empty runs everywhere.'),
      rules,
    ]),
    h('fieldset', {}, [h('legend', {}, ['Path tester' + (repo === null ? '' : ' (' + repo + ')')]), testerInput, testerOut]),
    h('div', { class: 'ght-settings__footer' }, [cancel, save]),
  );
  const dialog = own(h('dialog', { class: 'ght-settings', 'aria-label': 'github-tweaks settings' }, [form]));

  testerInput.addEventListener('input', test);
  form.addEventListener('change', test);
  form.addEventListener('input', test);
  cancel.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    onSave(read());
    dialog.close();
  });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
