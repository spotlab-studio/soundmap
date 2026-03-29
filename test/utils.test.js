const test   = require('node:test');
const assert = require('node:assert/strict');
const { mock } = require('node:test');
const { debounce } = require('../src/utils');

test('debounce — fires after delay', async () => {
  let calls = 0;
  const debounced = debounce(() => { calls++; }, 30);
  debounced();
  assert.equal(calls, 0, 'should not fire synchronously');
  await new Promise(r => setTimeout(r, 50));
  assert.equal(calls, 1, 'should fire after delay');
});

test('debounce — does not fire early', async () => {
  let calls = 0;
  const debounced = debounce(() => { calls++; }, 50);
  debounced();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls, 0, 'should not fire before delay elapses');
  await new Promise(r => setTimeout(r, 60));
  assert.equal(calls, 1, 'should fire once after full delay');
});

test('debounce — resets timer on repeated calls', async () => {
  let calls = 0;
  const debounced = debounce(() => { calls++; }, 40);
  debounced();
  await new Promise(r => setTimeout(r, 20));
  debounced(); // reset
  await new Promise(r => setTimeout(r, 20));
  debounced(); // reset again
  assert.equal(calls, 0, 'should not have fired yet');
  await new Promise(r => setTimeout(r, 60));
  assert.equal(calls, 1, 'should fire exactly once after last call');
});
