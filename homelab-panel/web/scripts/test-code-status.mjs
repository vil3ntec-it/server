import test from 'node:test';
import assert from 'node:assert/strict';
import { codeLabel, secondsRemaining } from '../src/pages/codeStatus.ts';

test('hidden live codes remain active up to their exact deadline', () => {
  const item = { status: 'live', expiresAt: 3000 };
  assert.equal(secondsRemaining(item, 1999), 2);
  assert.equal(secondsRemaining(item, 2999), 1);
  assert.equal(codeLabel(item, 2999), 'codesActiveHidden');
  assert.equal(secondsRemaining(item, 3000), 0);
  assert.equal(codeLabel(item, 3000), 'codesExpired');
});
test('a rejected or used challenge never becomes active from its timestamp', () => {
  for (const [status, label] of [['used', 'codesUsed'], ['replaced', 'codesReplaced'], ['expired', 'codesExpired']]) {
    const item = {status, expiresAt: 3000};
    assert.equal(secondsRemaining(item, 500), 0);
    assert.equal(codeLabel(item, 500), label);
  }
});
