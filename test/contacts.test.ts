import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasContacts, redactContacts } from '../server/contacts.ts';

test('private contacts are caught in the ways people really type them', () => {
  for (const t of ['98765 43210', '+91-98765-43210', '0091 98765 43210', '98765/43210', '9 8 7 6 5 4 3 2 1 0', '98765 43210 91234 56789', 'on 28-12-2026 98765 43210', '98-76-54-32-10', '+1 415 555 0134',
    '९८७६५४३२१०', 'a.b@gmail.com', 'ravi at gmail dot com', 'ravi(at)gmail(dot)com', 'ravi@icici', 'ravi@okaxis', 'nine eight seven six five four three two one zero'])
    assert.ok(hasContacts(t), t);
});
test('ordinary admission messages are left alone', () => {
  for (const t of ['Visit on 28-12-2026 at 10:30, Gate 2', 'The fee is ₹4,50,000 in 2 parts', 'Interview 2026-12-28, 11 am', 'I got 91% in Class 12', 'Between 10 and 12 on 03/01/2027', 'Batch of 2026-27, 60 seats', 'Call one or two friends at campus'])
    assert.equal(redactContacts(t).text, t);
});
