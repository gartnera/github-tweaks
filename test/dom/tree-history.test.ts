// @vitest-environment happy-dom
import { watchTreeHistory } from '../../src/github/tree-history';

const PAGE = 'https://github.com/acme/widgets/pull/1/changes';
const navigation = new EventTarget();
let enabled = true;

/** GitHub asking for a history entry, as the browser reports it. Returns whether it was stopped. */
function navigate(url: string, navigationType = 'push'): boolean {
  const event = Object.assign(new Event('navigate', { cancelable: true }), { navigationType, destination: { url } });
  navigation.dispatchEvent(event);
  return event.defaultPrevented;
}

const press = (selector: string, init: MouseEventInit = {}): boolean | undefined => document.querySelector(selector)?.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));

describe('watchTreeHistory', () => {
  const replace = vi.fn();
  beforeAll(() => {
    Object.defineProperty(window, 'navigation', { value: navigation, configurable: true });
    watchTreeHistory(() => enabled);
  });
  beforeEach(() => {
    enabled = true;
    replace.mockReset();
    window.location.href = PAGE;
    vi.spyOn(window.location, 'replace').mockImplementation(replace);
    document.body.innerHTML = '<ul role="tree"><li role="treeitem"><span id="row">a.ts</span></li></ul><a id="other" href="#diff-b">b.ts</a>';
    // Clears a press left over from the test before.
    press('#row');
    navigate(PAGE + '#diff-reset');
    replace.mockReset();
  });

  it('replaces the entry when a tree row opens a file', () => {
    press('#row');
    expect(navigate(PAGE + '#diff-a')).toBe(true);
    expect(replace).toHaveBeenCalledExactlyOnceWith(PAGE + '#diff-a');
    // One press, one navigation.
    expect(navigate(PAGE + '#diff-b')).toBe(false);
  });

  it('only drops the push when the page is already at that URL', () => {
    window.location.href = PAGE + '#diff-a';
    press('#row');
    expect(navigate(PAGE + '#diff-a')).toBe(true);
    expect(replace).not.toHaveBeenCalled();
  });

  it('leaves every other navigation alone', () => {
    press('#other');
    expect(navigate(PAGE + '#diff-b')).toBe(false);
    press('#row', { metaKey: true });
    expect(navigate(PAGE + '#diff-a')).toBe(false);
    press('#row');
    expect(navigate(PAGE + '#diff-a', 'replace')).toBe(false);
    expect(navigate('https://github.com/acme/widgets/pull/1')).toBe(false);
    enabled = false;
    expect(navigate(PAGE + '#diff-a')).toBe(false);
  });
});
