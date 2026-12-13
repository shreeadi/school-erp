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
