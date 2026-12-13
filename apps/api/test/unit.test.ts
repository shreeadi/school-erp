import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

/**
 * Pure helpers that every module leans on. No database or server needed, so
 * these run in milliseconds and pin down edge cases the API tests can't reach
 * (time zones, leap years, odd file names, malformed tokens).
 */

describe('dates', async () => {
  const { addDays, dateOnly, daysBetween, isoDate, isoWeekday, schoolToday } = await import('../src/common/dates.js');

  it('parses calendar dates as midnight UTC and rejects anything else', () => {
    assert.equal(dateOnly('2026-12-13').toISOString(), '2026-12-13T00:00:00.000Z');
    assert.equal(dateOnly('2026-12-13T22:15:00+05:30').toISOString(), '2026-12-13T00:00:00.000Z', 'only the date part is used');
    assert.throws(() => dateOnly('13/12/2026'));
    assert.throws(() => dateOnly('2026-13-01'));
    assert.throws(() => dateOnly(''));
  });

  it('rolls the school day over at the school\'s midnight, not UTC\'s', () => {
    // 19:00 UTC on 13 Dec is 00:30 IST on 14 Dec.
    const late = new Date('2026-12-13T19:00:00Z');
    assert.equal(isoDate(schoolToday('Asia/Kolkata', late)), '2026-12-14');
    assert.equal(isoDate(schoolToday('UTC', late)), '2026-12-13');
    assert.equal(isoDate(schoolToday('America/New_York', late)), '2026-12-13');
  });

  it('counts days and weekdays across month, year and leap-day boundaries', () => {
    assert.equal(isoDate(addDays(dateOnly('2028-02-28'), 1)), '2028-02-29');
    assert.equal(isoDate(addDays(dateOnly('2026-12-31'), 1)), '2027-01-01');
    assert.equal(daysBetween(dateOnly('2026-03-01'), dateOnly('2026-02-01')), -28);
    assert.equal(isoWeekday(dateOnly('2026-12-13')), 7, 'Sunday is 7');
    assert.equal(isoWeekday(dateOnly('2026-12-14')), 1, 'Monday is 1');
  });
});

describe('attendance tally', async () => {
  const { tally } = await import('../src/modules/attendance/attendance.service.js');

  it('counts late as attended and leaves excused days out of the base', () => {
    assert.deepEqual(tally(['PRESENT', 'LATE', 'ABSENT', 'EXCUSED']), { present: 1, absent: 1, late: 1, excused: 1, total: 4, percent: 66.7 });
  });
  it('has no percentage when every day is excused or nothing is marked', () => {
    assert.equal(tally([]).percent, null);
    assert.equal(tally(['EXCUSED', 'EXCUSED']).percent, null);
  });
});

describe('upload checks', async () => {
  const { classifyUpload, extensionOf, inlineSafe, safeFileName } = await import('../src/modules/storage/file-types.js');
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

  it('decides the type from the extension and checks the leading bytes', () => {
    assert.equal(classifyUpload('a.PDF', Buffer.from('%PDF-1.7')).contentType, 'application/pdf');
    assert.equal(classifyUpload('pic.png', PNG).contentType, 'image/png');
    assert.equal(classifyUpload('notes.txt', Buffer.from('plain words')).contentType, 'text/plain; charset=utf-8');
    assert.throws(() => classifyUpload('pic.png', Buffer.from('%PDF-1.7')), /does not match/);
    assert.throws(() => classifyUpload('run.exe', Buffer.from('MZ')), /not allowed/);
    assert.throws(() => classifyUpload('empty.pdf', Buffer.alloc(0)), /empty/);
    assert.throws(() => classifyUpload('bin.txt', Buffer.from([0x41, 0x00, 0x42])), /does not match/, 'NUL bytes are not text');
    assert.throws(() => classifyUpload('doc.docx', Buffer.from('not a zip')), /does not match/);
  });

  it('cleans file names and only lets PDFs and images open inline', () => {
    assert.equal(extensionOf('archive.tar.GZ'), 'gz');
    assert.equal(extensionOf('noext'), '');
    assert.equal(safeFileName('../../etc/passwd'), 'passwd');
    assert.equal(safeFileName('C:\\Users\\x\\report<1>.pdf'), 'report_1_.pdf');
    assert.equal(safeFileName('   '), 'file');
    assert.equal(safeFileName('a'.repeat(300)).length, 150);
    assert.equal(inlineSafe('application/pdf'), true);
    assert.equal(inlineSafe('text/plain; charset=utf-8'), false);
    assert.equal(inlineSafe('text/html'), false);
  });
});

describe('passwords and tokens', async () => {
  const { hashPassword, hashToken, newSessionToken, PASSWORD_POLICY, temporaryPassword, verifyPassword } = await import('../src/modules/auth/crypto.js');

  it('hashes with Argon2id and verifies only the right password', async () => {
    const h = await hashPassword('Correct horse 1');
    assert.match(h, /^\$argon2id\$/);
    assert.equal(await verifyPassword(h, 'Correct horse 1'), true);
    assert.equal(await verifyPassword(h, 'Correct horse 2'), false);
    assert.equal(await verifyPassword(null, 'anything'), false);
    assert.equal(await verifyPassword('not-a-hash', 'anything'), false);
  });

  it('stores only a hash of each session token', () => {
    const { token, tokenHash } = newSessionToken();
    assert.equal(Buffer.from(token, 'base64url').length, 32);
    assert.equal(tokenHash, hashToken(token));
    assert.notEqual(tokenHash, token);
    assert.notEqual(newSessionToken().token, token);
  });

  it('temporary passwords satisfy the password policy', () => {
    for (let i = 0; i < 50; i++) {
      const p = temporaryPassword();
      assert.match(p, /^[A-Za-z0-9]{7}-[A-Za-z0-9]{7}$/);
      assert.doesNotMatch(p, /[0O1lI]/, 'no look-alike characters');
    }
    assert.equal(PASSWORD_POLICY.test('abcdefghij'), false);
    assert.equal(PASSWORD_POLICY.test('1234567890'), false);
    assert.equal(PASSWORD_POLICY.test('abc12'), false);
    assert.equal(PASSWORD_POLICY.test('abcdefghi1'), true);
    assert.equal(PASSWORD_POLICY.test(`a1${'x'.repeat(127)}`), false, 'at most 128 characters');
  });
});

describe('grading', async () => {
  const { ResultsService } = await import('../src/modules/exams/results.service.js');
  const svc = new ResultsService();
  const scale = {
    id: 's', name: 'CBSE', passPercent: 33,
    bands: [
      { label: 'A1', minPercent: 91, maxPercent: 100, gradePoint: 10 }, { label: 'A2', minPercent: 81, maxPercent: 90.99, gradePoint: 9 },
      { label: 'E', minPercent: 0, maxPercent: 32.99, gradePoint: 0 },
    ],
  };

  it('maps a percentage to its band, rounding to one decimal first', () => {
    assert.equal(svc.grade(91, scale)?.label, 'A1');
    assert.equal(svc.grade(90.9, scale)?.label, 'A2');
    assert.equal(svc.grade(90.94, scale)?.label, 'A2', '90.94 rounds to 90.9');
    assert.equal(svc.grade(90.96, scale)?.label, 'A1', '90.96 rounds to 91.0');
    assert.equal(svc.grade(0, scale)?.label, 'E');
  });
  it('falls back to the nearest lower band in a gap, and returns nothing without a scale or marks', () => {
    assert.equal(svc.grade(50, scale)?.label, 'E');
    assert.equal(svc.grade(null, scale), null);
    assert.equal(svc.grade(75, null), null);
  });
});

describe('pagination', async () => {
  const { PageQueryDto, paged } = await import('../src/common/pagination.js');
  it('computes skip/take and at least one page', () => {
    const q = Object.assign(new PageQueryDto(), { page: 3, pageSize: 20 });
    assert.deepEqual([q.skip, q.take], [40, 20]);
    assert.equal(paged([], 0, q).totalPages, 1);
    assert.equal(paged([], 41, q).totalPages, 3);
  });
});

describe('AI service tenant context', async () => {
  const { signTenantContext } = await import('../src/modules/ai/ai-client.service.js');
  const fixture = JSON.parse(readFileSync(new URL('../../../../services/ai/tests/fixtures/api-signed-context.json', import.meta.url), 'utf8'));

  it('signs exactly the token the AI service\'s contract test verifies', () => {
    assert.equal(signTenantContext(fixture.payload, fixture.secret), fixture.token);
  });
  it('a different secret or payload gives a different signature', () => {
    assert.notEqual(signTenantContext(fixture.payload, `${fixture.secret}x`), fixture.token);
    assert.notEqual(signTenantContext({ ...fixture.payload, roles: ['SCHOOL_ADMIN'] }, fixture.secret).split('.')[1], fixture.token.split('.')[1]);
  });
});

describe('system roles', async () => {
  const { SYSTEM_ROLES, expandGrants } = await import('../src/modules/access/system-roles.js');
  const { ALL_PERMISSIONS, isPermission } = await import('../src/modules/access/permissions.js');

  it('every grant names a real permission, once per role', () => {
    for (const r of SYSTEM_ROLES) {
      const perms = expandGrants(r.grants).map((g) => g.permission);
      assert.ok(perms.every(isPermission), r.key);
      assert.equal(new Set(perms).size, perms.length, `${r.key} lists a permission twice`);
    }
  });
  it('School Admin holds every permission school-wide; family roles never hold school-wide writes', () => {
    const admin = expandGrants(SYSTEM_ROLES.find((r) => r.key === 'SCHOOL_ADMIN')!.grants);
    assert.equal(admin.length, ALL_PERMISSIONS.length);
    for (const key of ['STUDENT', 'GUARDIAN']) {
      const grants = expandGrants(SYSTEM_ROLES.find((r) => r.key === key)!.grants);
      const writes = grants.filter((g) => /:(manage|mark|enter_marks|publish|review|collect|approve)$/.test(g.permission));
      assert.deepEqual(writes, [], `${key} must not hold write permissions`);
    }
  });
});

describe('fee arithmetic', async () => {
  const { applyConcessions, balanceDue, daysOverdue, formatInr, lateFeeDue, receiptNumber, statusFor } = await import('../src/modules/fees/fee-math.js');
  const { dateOnly } = await import('../src/common/dates.js');
  const lines = [{ feeHeadId: 'tuition', amountPaise: 1_000_000 }, { feeHeadId: 'lab', amountPaise: 50_000 }];

  it('applies percent concessions to matching heads, rounding down to the paisa', () => {
    assert.deepEqual(applyConcessions(lines, [{ feeHeadId: 'tuition', type: 'PERCENT', value: 50 }]), [500_000, 0]);
    assert.deepEqual(applyConcessions(lines, [{ feeHeadId: null, type: 'PERCENT', value: 10 }]), [100_000, 5_000]);
    assert.deepEqual(applyConcessions([{ feeHeadId: 'x', amountPaise: 999 }], [{ feeHeadId: null, type: 'PERCENT', value: 33 }]), [329], '329.67 rounds down');
    assert.deepEqual(applyConcessions(lines, [{ feeHeadId: null, type: 'PERCENT', value: 100 }]), [1_000_000, 50_000]);
  });

  it('spreads fixed amounts over matching lines, after percentages, never below zero', () => {
    assert.deepEqual(applyConcessions(lines, [{ feeHeadId: null, type: 'AMOUNT', value: 20_000 }]), [20_000, 0]);
    assert.deepEqual(applyConcessions(lines, [{ feeHeadId: 'lab', type: 'AMOUNT', value: 80_000 }]), [0, 50_000], 'capped at the line');
    assert.deepEqual(applyConcessions(lines, [{ feeHeadId: null, type: 'AMOUNT', value: 2_000_000 }]), [1_000_000, 50_000]);
    assert.deepEqual(
      applyConcessions(lines, [{ feeHeadId: null, type: 'AMOUNT', value: 600_000 }, { feeHeadId: 'tuition', type: 'PERCENT', value: 50 }]),
      [1_000_000, 50_000],
      '50% of tuition first (500000), then 600000 fills the remaining 500000 of tuition and all 50000 of lab',
    );
    assert.deepEqual(applyConcessions(lines, []), [0, 0]);
  });

  const inv = (over: Partial<Parameters<typeof lateFeeDue>[0]> = {}) => ({
    dueDate: dateOnly('2026-12-01'), netPaise: 100_000, paidPaise: 0, status: 'DUE' as const,
    lateFeeRulePaise: 5_000, lateFeeGraceDays: 3, lateFeeChargedPaise: 0, lateFeeWaived: false, ...over,
  });

  it('charges the late fee only after the grace period, once', () => {
    assert.equal(lateFeeDue(inv(), dateOnly('2026-12-04')), 0, 'last day of grace');
    assert.equal(lateFeeDue(inv(), dateOnly('2026-12-05')), 5_000);
    assert.equal(lateFeeDue(inv(), dateOnly('2027-03-01')), 5_000, 'flat, not per day');
    assert.equal(lateFeeDue(inv({ lateFeeWaived: true }), dateOnly('2026-12-20')), 0);
    assert.equal(lateFeeDue(inv({ status: 'PAID' }), dateOnly('2026-12-20')), 0);
    assert.equal(lateFeeDue(inv({ status: 'PAID', lateFeeChargedPaise: 5_000 }), dateOnly('2026-12-20')), 5_000, 'locked in once charged');
    assert.equal(lateFeeDue(inv({ status: 'CANCELLED' }), dateOnly('2026-12-20')), 0);
    assert.equal(lateFeeDue(inv({ lateFeeRulePaise: 0 }), dateOnly('2026-12-20')), 0);
  });

  it('works out the balance, status and days overdue', () => {
    assert.equal(balanceDue(inv({ paidPaise: 40_000 }), dateOnly('2026-12-10')), 65_000);
    assert.equal(balanceDue(inv({ paidPaise: 200_000 }), dateOnly('2026-12-10')), 0, 'never negative');
    assert.equal(balanceDue(inv({ status: 'CANCELLED' }), dateOnly('2026-12-10')), 0);
    assert.equal(statusFor(100_000, 5_000, 0), 'DUE');
    assert.equal(statusFor(100_000, 5_000, 100_000), 'PARTIAL', 'the late fee is still owed');
    assert.equal(statusFor(100_000, 5_000, 105_000), 'PAID');
    assert.equal(statusFor(0, 0, 0), 'PAID');
    assert.equal(daysOverdue(inv(), dateOnly('2026-12-11')), 10);
    assert.equal(daysOverdue(inv(), dateOnly('2026-11-30')), 0);
    assert.equal(daysOverdue(inv({ paidPaise: 105_000 }), dateOnly('2026-12-11')), 0);
  });

  it('formats receipts and rupees', () => {
    assert.equal(receiptNumber('2026-27', 42), 'RCPT/2026-27/000042');
    assert.equal(receiptNumber('Year 2026 / A', 1), 'RCPT/Year2026A/000001');
    assert.equal(formatInr(12_345_678), '₹1,23,456.78');
  });
});

describe('Razorpay signatures', async () => {
  const { createHmac } = await import('node:crypto');
  const { hmacHexMatches } = await import('../src/modules/fees/razorpay.gateway.js');
  const sig = (secret: string, msg: string) => createHmac('sha256', secret).update(msg).digest('hex');

  it('accepts only the exact HMAC-SHA256 hex digest', () => {
    const good = sig('secret', 'order_1|pay_1');
    assert.equal(hmacHexMatches('secret', 'order_1|pay_1', good), true);
    assert.equal(hmacHexMatches('secret', 'order_1|pay_1', good.toUpperCase()), true, 'hex case does not matter');
    assert.equal(hmacHexMatches('secret', 'order_1|pay_2', good), false);
    assert.equal(hmacHexMatches('other', 'order_1|pay_1', good), false);
    assert.equal(hmacHexMatches('secret', 'order_1|pay_1', good.slice(0, 62)), false);
    assert.equal(hmacHexMatches('secret', 'order_1|pay_1', 'zz'), false);
    assert.equal(hmacHexMatches('secret', 'order_1|pay_1', ''), false);
    assert.equal(hmacHexMatches('', 'order_1|pay_1', sig('', 'order_1|pay_1')), false, 'an unset secret never verifies');
  });
});

describe('staff leave arithmetic', async () => {
  const { leaveDays, remaining, workingDaysBetween } = await import('../src/modules/hr/hr-math.js');
  const { dateOnly } = await import('../src/common/dates.js');
  const MON_SAT = [1, 2, 3, 4, 5, 6];

  it('counts only working days, both ends included', () => {
    // 2026-12-12 is a Saturday, 2026-12-13 a Sunday, 2026-12-14 a Monday.
    assert.equal(workingDaysBetween(dateOnly('2026-12-12'), dateOnly('2026-12-14'), MON_SAT), 2);
    assert.equal(workingDaysBetween(dateOnly('2026-12-12'), dateOnly('2026-12-14'), [1, 2, 3, 4, 5]), 1);
    assert.equal(workingDaysBetween(dateOnly('2026-12-13'), dateOnly('2026-12-13'), MON_SAT), 0);
  });
  it('a half day is half a day, but not on a holiday', () => {
    assert.equal(leaveDays(dateOnly('2026-12-14'), dateOnly('2026-12-14'), true, MON_SAT), 0.5);
    assert.equal(leaveDays(dateOnly('2026-12-13'), dateOnly('2026-12-13'), true, MON_SAT), 0);
  });
  it('remaining allowance counts pending applications and never goes negative', () => {
    assert.equal(remaining({ annualDays: 12, approved: 4, pending: 2.5 }), 5.5);
    assert.equal(remaining({ annualDays: 2, approved: 3, pending: 0 }), 0);
    assert.equal(remaining({ annualDays: null, approved: 30, pending: 5 }), null);
  });
});

describe('library rules', async () => {
  const { daysOverdue, isValidIsbn, libraryFine, nextAccession } = await import('../src/modules/library/library-math.js');
  const { dateOnly } = await import('../src/common/dates.js');

  it('fines whole days late at the daily rate, up to the cap', () => {
    assert.equal(libraryFine(dateOnly('2026-12-10'), dateOnly('2026-12-10'), 200, 20_000), 0, 'due today is not late');
    assert.equal(libraryFine(dateOnly('2026-12-10'), dateOnly('2026-12-13'), 200, 20_000), 600);
    assert.equal(libraryFine(dateOnly('2026-01-01'), dateOnly('2026-12-13'), 200, 20_000), 20_000);
    assert.equal(libraryFine(dateOnly('2026-12-20'), dateOnly('2026-12-13'), 200, 20_000), 0, 'returned early');
    assert.equal(daysOverdue(dateOnly('2026-12-10'), dateOnly('2026-12-13')), 3);
  });
  it('numbers copies after the highest so far', () => {
    assert.equal(nextAccession(null), 'A00001');
    assert.equal(nextAccession('A00041'), 'A00042');
    assert.equal(nextAccession('A99999'), 'A100000');
  });
  it('checks ISBN-10 and ISBN-13 check digits', () => {
    assert.equal(isValidIsbn('978-0-14-303965-5'), true);
    assert.equal(isValidIsbn('9780143039651'), false);
    assert.equal(isValidIsbn('0-306-40615-2'), true);
    assert.equal(isValidIsbn('0-8044-2957-X'), true);
    assert.equal(isValidIsbn('0-306-40615-3'), false);
    assert.equal(isValidIsbn('12345'), false);
  });
});

describe('admissions pipeline', async () => {
  const { ageOn, applicationNumber, canMove, NEXT } = await import('../src/modules/admissions/admissions-flow.js');
  const { dateOnly } = await import('../src/common/dates.js');

  it('moves forward only, and closed applications stay closed', () => {
    assert.equal(canMove('ENQUIRY', 'APPLIED'), true);
    assert.equal(canMove('ENQUIRY', 'OFFERED'), false, 'no offer without an application');
    assert.equal(canMove('INTERVIEW', 'INTERVIEW'), true, 'an interview can be rescheduled');
    assert.equal(canMove('OFFERED', 'ADMITTED'), false, 'admission goes through the admit action');
    for (const closed of ['ADMITTED', 'REJECTED', 'WITHDRAWN'] as const) assert.deepEqual(NEXT[closed], []);
  });
  it('works out age on the first day of the year', () => {
    assert.equal(ageOn(dateOnly('2016-04-01'), dateOnly('2026-04-01')), 10);
    assert.equal(ageOn(dateOnly('2016-04-02'), dateOnly('2026-04-01')), 9, 'birthday the day after');
  });
  it('numbers applications per year', () => {
    assert.equal(applicationNumber(2026, 7), 'ADM-2026-0007');
  });
});
