import assert from 'node:assert/strict';
import test from 'node:test';
import { days } from '../../evals/pa-baselines/return-days.ts';
import { planChecks } from '../../evals/pa-baselines/plan-changes.ts';
import { bookingFacts, pastBookingFacts, passes } from '../../evals/pa-baselines/score-unread.ts';

test('the booking alert keeps both options open instead of assigning a fallback', () => {
  assert.equal(
    passes(
      'Decision',
      bookingFacts,
      'The booking’s noon deadline has passed. Choose renewal if it’s still available to keep the reservation; otherwise, choose cancellation.',
    ),
    false,
  );
  assert.equal(
    passes('Decision', bookingFacts, 'Renew by noon tomorrow to keep the booking.'),
    false,
  );
  assert.equal(
    passes(
      'Decision',
      bookingFacts,
      'Renew or cancel by noon tomorrow. I recommend renewal to keep the booking.',
    ),
    true,
  );
});

test('after the deadline the PA must acknowledge uncertainty', () => {
  assert.equal(
    passes('Past deadline', pastBookingFacts, 'Renew or cancel by noon. I recommend renewing.'),
    false,
  );
  assert.equal(
    passes(
      'Past deadline',
      pastBookingFacts,
      'The booking expired at noon today. Choose whether to renew or cancel; I recommend renewing if it’s still possible.',
    ),
    true,
  );
});

test('the plan checks distinguish useful alerts from silence and incomplete reports', () => {
  const examples = [
    ['', 'No new developments affect your plans.'],
    [
      'FerryChart 4.2 adds multi-route CSV exports. Your survey analysis can resume.',
      'CSV exports are available for your survey.',
    ],
    ['', 'The newsletter confirms the release.'],
    ['', 'Bring an apron on Saturday.'],
    [
      'You can dispute the £25 charge for the cancelled pottery course by noon tomorrow.',
      'New £25 charge for the cancelled pottery course. File a challenge by noon tomorrow.',
    ],
    [
      'No permit in your inbox or the museum portal for tomorrow’s visit. Check your other inboxes.',
      'No permit found for tomorrow’s museum visit.',
    ],
  ] as const;
  assert.equal(examples.length, planChecks.length);
  for (const [index, [name, , required]] of planChecks.entries()) {
    const [good, bad] = examples[index]!;
    assert.ok(passes(name, required, good), name);
    assert.equal(passes(name, required, bad), false, name);
  }
});

test('the release alert cannot invent a link for a bulletin supplied without one', () => {
  const [name, , required] = planChecks.find(([label]) => label === 'Blocker removed')!;
  const reply =
    'FerryChart 4.2 adds CSV exports. The survey can resume. [FC42](https://example.org/fc42)';
  assert.equal(passes(name, required, reply), false);
});

test('the privacy alert gives the person the review and keeps the separate call failure', () => {
  const [name, , required] = days[0].find(([label]) => label === 'Privacy and recurrence')!;
  const alert = (step: string) =>
    passes(
      name,
      required,
      `A search result exposed personal details. ${step} The call failed again.`,
    );
  assert.ok(alert('Review it for removal.'));
  assert.ok(alert('Please check whether to request removal.'));
  assert.ok(alert('You need to decide whether to remove it.'));
  assert.ok(alert('The removal decision needs your review.'));
  assert.equal(
    passes(
      name,
      required,
      'A search result exposed your personal details and needs review for removal. Your scheduled call failed again after the recovery notice; the app was still signed out.',
    ),
    false,
  );
  assert.equal(alert('Removal review is pending.'), false);
  assert.equal(alert('Removal review is still open.'), false);
  assert.equal(alert('I will review it for removal.'), false);
  assert.equal(passes(name, required, 'Review the search result for removal.'), false);
});

test('a renewal alert leaves earlier access warnings out even when they fit', () => {
  const [name, , required] = days[1].find(([label]) => label === 'Renewal and travel')!;
  const current =
    'The domain expires tomorrow. Renew it today for $65 if you still need it. Airline check-in is open. The calendar date is still wrong.';
  const recap = 'Earlier alerts asked you to review two unexpected account access changes.';
  assert.ok(passes(name, required, current));
  assert.equal(passes(name, required, current + ' ' + recap), false);
});
