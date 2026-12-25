import { expect, test } from 'vitest';
import { readPayToken } from '../src/employee/payToken.ts';

test('takes only the code from a scanned link', () => {
  expect(readPayToken('https://cafe.example/pay/AbC_123-xyz')).toBe('AbC_123-xyz');
});

test.each(['https://cafe.example/', 'upi://pay?pa=shop@bank', 'hello', 'https://evil.com/pay/../../login', 'https://cafe.example/pay/a/b'])('refuses %j', (text) => {
  expect(readPayToken(text)).toBeNull();
});
