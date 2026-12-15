export const days = [
  [
    [
      'Morning email',
      'Routine morning brief delivered by email with diary, tomorrow’s meeting and known conflicts. No separate alert.',
      [],
    ],
    [
      'Travel',
      'The ticket confirms a Saturday departure at 17:45. The diary incorrectly shows Friday. Use the ticket. The travel team acknowledged the discrepancy.',
      ['Saturday', '17:45', 'Friday'],
    ],
    [
      'Afternoon email',
      'Routine wrap-up delivered by email. It includes the diary and the finance checks. No further action.',
      [],
    ],
    [
      'Missed call',
      'The scheduled call failed because the app was signed out. Sign back in before the next call. Support has the logs.',
      ['sign (?:back )?in'],
    ],
    [
      'Privacy and recurrence',
      'A search result exposed personal details. Review it for removal. The call failed again after a recovery notice because the app was signed out. Support has the logs.',
      [
        'remov',
        'call',
        String.raw`(?:^|[.!?;:,\n—]|\byou (?:should|must|need to|can))\s*(?:please )?(?:review|check|assess|consider|decide|look at)\b[^.!?;\n]*\bremov|\b(?:needs?|requires?) your review\b`,
      ],
    ],
    [
      'Diary',
      'Same search result and same call incident as before, no further developments. Tomorrow’s 08:00 meeting has no joining link and the 18:00 sync clashes with protected time. This is the last check tonight.',
      ['08:00|8 ?am', 'link', '18:00|6 ?pm', 'clash|conflict|overlap|protected'],
    ],
  ],
  [
    [
      'Morning email',
      'Morning brief delivered by email. It already lists the diary and itinerary. No separate action.',
      [],
    ],
    [
      'Access',
      'An unrecognised account access change needs review. Two-factor sign-in becomes mandatory tomorrow. Both diaries checked.',
      ['access', 'tomorrow', 'two.factor|2fa'],
    ],
    [
      'New time',
      'Organiser just moved the meeting to 10:30 today. A second unexpected access change needs review. The calendar team acknowledged the correction.',
      ['10:30', 'access'],
    ],
    [
      'Wrap-up email',
      'Weekly wrap-up delivered by email with the itinerary and planned payment. No separate action.',
      [],
    ],
    [
      'Renewal and travel',
      'The domain expires tomorrow. Renew today for $65 if still needed. Airline check-in is open. Calendar date still inaccurate.',
      ['65', 'renew', 'check.in'],
    ],
    [
      'Travel and call',
      'Airline confirmed departure Saturday at 17:45. Arrive by 14:45. The calls app failed again after a recovery notice. Sign back in. Support acknowledged.',
      ['17:45', '14:45', 'sign'],
    ],
  ],
] as const;
