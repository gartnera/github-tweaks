import { createTestMatcher } from '../core/matcher';
import type { Settings } from '../core/settings';
import { TEST_PATTERN_GROUPS } from '../core/test-patterns';
import { h, own } from './dom';

function checkbox(name: string, label: string, checked: boolean, hint = ''): HTMLLabelElement {
  const input = h('input', { type: 'checkbox', name });
  input.checked = checked;
  return h('label', { title: hint }, [input, ' ', label]);
}

function hint(text: string): HTMLParagraphElement {
  return h('p', { class: 'ght-settings__hint' }, [text]);
}

/** Opens the settings as a modal dialog; `onSave` gets the new settings. */
export function openSettings(current: Settings, repo: string | null, onSave: (next: Settings) => void): void {
  document.querySelector('dialog.ght-settings')?.remove();

  const extra = h('textarea', { name: 'extraPatterns', class: 'form-control', spellcheck: 'false' });
  extra.value = current.extraPatterns;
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
      disabledGroups: TEST_PATTERN_GROUPS.filter((group) => !flag('group:' + group.id)).map((group) => group.id),
      extraPatterns: extra.value,
      repoRules: rules.value,
    };
  };
  const test = (): void => {
    const path = testerInput.value.trim();
    if (path === '') {
      testerOut.textContent = '';
      return;
    }
    const verdict = createTestMatcher(read(), repo).explain(path);
    testerOut.textContent = verdict.test
      ? 'Test file, matched by ' + verdict.pattern + ' (' + verdict.source + ')'
      : verdict.rescuedBy !== null
        ? 'Not a test file, rescued by ' + verdict.rescuedBy
        : 'Not a test file';
  };

  const cancel = h('button', { type: 'button', class: 'btn' }, ['Cancel']);
  const save = h('button', { type: 'submit', class: 'btn btn-primary' }, ['Save']);
  form.append(
    h('fieldset', {}, [
      h('legend', {}, ['Tweaks']),
      checkbox('testSplit', 'Test files in their own section, at the bottom of diffs and the file tree', current.testSplit),
      checkbox('headerCounts', 'Header line and file counts leave out test files (hover "N tests" for the breakdown)', current.headerCounts),
      checkbox('approve', 'Review buttons (✓ ✗ 💬) in place of GitHub review button', current.approve),
      checkbox('approveMerge', '🚀 Approve and merge button, live while ⌘ / Ctrl is held', current.approveMerge),
      checkbox('confirmMerge', 'Ask before Approve and merge', current.confirmMerge),
    ]),
    h('fieldset', {}, [
      h('legend', {}, ['Built-in test patterns']),
      ...TEST_PATTERN_GROUPS.map((group) => checkbox('group:' + group.id, group.label, !current.disabledGroups.includes(group.id), group.patterns.join('  '))),
    ]),
    h('fieldset', {}, [
      h('legend', {}, ['Extra test patterns']),
      hint('One per line, gitignore style. !pattern keeps a path visible. [owner/repo] or [owner] scopes the lines below it, [*] goes back to every repository. # starts a comment.'),
      extra,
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
  extra.addEventListener('input', test);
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
