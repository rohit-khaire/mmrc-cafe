import { expect, test } from 'vitest';
import { safeReturnPath } from '../src/returnPath.ts';

test.each(['/pay/abc', '/orders?x=1', '/'])('keeps %j, a page of this site', (path) => {
  expect(safeReturnPath(path)).toBe(path);
});

test.each(['//evil.com', 'https://evil.com', '/\\evil.com', '/\t/evil.com', 'javascript:alert(1)', 'pay', '', null])(
  'replaces %j with the home page', (path) => {
    expect(safeReturnPath(path)).toBe('/');
  });

test('never returns to the login page itself', () => {
  expect(safeReturnPath('/login?next=/login')).toBe('/');
});
