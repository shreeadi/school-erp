import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';

process.env.ENABLE_JOBS = 'false';
process.env.AUTH_LOGIN_RATE_LIMIT = '1000';
process.env.PUBLIC_FORM_RATE_LIMIT = '1000';

export const PASSWORD = 'Demo@12345';

export interface TestServer { app: INestApplication; base: string }

export async function startServer(): Promise<TestServer> {
  const { createApp } = await import('../src/bootstrap.js');
  const app = await createApp({ logger: process.env.TEST_API_LOGS === '1' });
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  return { app, base: `http://127.0.0.1:${port}` };
}

export class Client {
  cookie = '';
  constructor(private readonly base: string) {}

  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(this.cookie ? { cookie: this.cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    const set = res.headers.getSetCookie();
    if (set.length) this.cookie = set.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
    const text = await res.text();
    let json: any = undefined;
    try { json = text ? JSON.parse(text) : undefined; } catch { json = text; }
    return { status: res.status, body: json };
  }
  get(path: string) { return this.req('GET', `/api/v1${path}`); }
  post(path: string, body?: unknown) { return this.req('POST', `/api/v1${path}`, body ?? {}); }
  patch(path: string, body: unknown) { return this.req('PATCH', `/api/v1${path}`, body); }
  put(path: string, body: unknown) { return this.req('PUT', `/api/v1${path}`, body); }
  delete(path: string) { return this.req('DELETE', `/api/v1${path}`); }

  /** Multipart upload of one file in the "file" field. */
  async upload(path: string, name: string, bytes: Buffer | string, type = 'application/octet-stream') {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(typeof bytes === 'string' ? Buffer.from(bytes) : bytes)], { type }), name);
    const res = await fetch(`${this.base}/api/v1${path}`, { method: 'POST', headers: this.cookie ? { cookie: this.cookie } : {}, body: form });
    const text = await res.text();
    let json: any = undefined;
    try { json = text ? JSON.parse(text) : undefined; } catch { json = text; }
    return { status: res.status, body: json };
  }

  async login(schoolCode: string, email: string, password = PASSWORD) {
    const r = await this.post('/auth/login', { schoolCode, email, password });
    if (r.status !== 200) throw new Error(`login ${email} failed: ${r.status} ${JSON.stringify(r.body)}`);
    return this;
  }
}

export async function loginAs(base: string, schoolCode: string, email: string, password = PASSWORD) {
  return new Client(base).login(schoolCode, email, password);
}

/** A short unique suffix for records a test run creates (tests write into the seeded database). */
export function uniqueStamp() {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`.toUpperCase();
}

export const SUPER_ADMIN = 'superadmin@school-erp.demo';

/** Signs in as the platform Super Admin (separate cookie and routes). */
export async function platformLogin(base: string): Promise<Client> {
  const c = new Client(base);
  const r = await c.post('/platform/auth/login', { email: SUPER_ADMIN, password: PASSWORD });
  if (r.status !== 200) throw new Error(`platform login failed: ${r.status} ${JSON.stringify(r.body)}`);
  return c;
}

export interface FreshSchool {
  id: string;
  code: string;
  admin: Client;
  adminEmail: string;
}

/**
 * Provisions a brand-new school through the platform API, so a test can work on
 * a clean slate (its own academic years, classes, people) without disturbing the
 * seeded demo schools that other tests rely on.
 */
export async function provisionSchool(base: string, board = 'CBSE'): Promise<FreshSchool> {
  const platform = await platformLogin(base);
  const code = `T${uniqueStamp()}`.slice(0, 16);
  const adminEmail = `admin@${code.toLowerCase()}.test`;
  const r = await platform.post('/platform/schools', {
    code, name: `Test School ${code}`, board, city: 'Mysuru', state: 'Karnataka',
    admin: { fullName: 'Test Admin', email: adminEmail, password: PASSWORD },
  });
  if (r.status !== 201) throw new Error(`provisioning failed: ${r.status} ${JSON.stringify(r.body)}`);
  const admin = await loginAs(base, code, adminEmail);
  return { id: r.body.school.id, code, admin, adminEmail };
}

/** Today's date (YYYY-MM-DD) in India, where every demo and test school is. */
export function todayIst(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

/**
 * Builds a minimal current academic year in a fresh school: one class with one
 * section, a teaching staff member as class teacher, and students each with a
 * guardian who has a portal login. Returns everything a test needs to sign in.
 */
export async function buildClass(base: string, school: FreshSchool, opts: { students?: number; gradeCode?: string } = {}) {
  const a = school.admin;
  // A year around today (120 days back, 240 ahead), so date rules never depend on when the suite runs.
  const yearRes = await a.post('/academics/years', { name: `Year ${todayIst(-120).slice(0, 4)}`, startDate: todayIst(-120), endDate: todayIst(240), isCurrent: true });
  if (yearRes.status !== 201 && yearRes.status !== 409) throw new Error(`year: ${JSON.stringify(yearRes.body)}`);
  const academicYearId = yearRes.status === 201 ? yearRes.body.id : (await a.get('/academics/years')).body.find((y: any) => y.isCurrent).id;
  const gradeCode = opts.gradeCode ?? '5';
  const grade = await a.post('/academics/grades', { name: `Class ${gradeCode}`, code: gradeCode, sortOrder: Number(gradeCode) || 0 });
  if (grade.status !== 201) throw new Error(`grade: ${JSON.stringify(grade.body)}`);
  const stamp = uniqueStamp().toLowerCase();
  const t = await a.post('/staff', { fullName: `Teacher ${stamp}`, email: `teacher.${stamp}@${school.code.toLowerCase()}.test`, employeeCode: `E${stamp}`.slice(0, 20), designation: 'PRT', staffType: 'TEACHING' });
  if (t.status !== 201) throw new Error(`staff: ${JSON.stringify(t.body)}`);
  const section = await a.post('/academics/sections', { academicYearId, gradeId: grade.body.id, name: 'A', classTeacherId: t.body.staff.id });
  if (section.status !== 201) throw new Error(`section: ${JSON.stringify(section.body)}`);
  const teacher = await loginAs(base, school.code, t.body.staff.user.email, t.body.temporaryPassword);
  await teacher.post('/auth/change-password', { currentPassword: t.body.temporaryPassword, newPassword: PASSWORD });

  const students: { id: string; guardianId: string; parent: Client; parentEmail: string }[] = [];
  for (let i = 0; i < (opts.students ?? 2); i++) {
    const st = await a.post('/students', {
      firstName: `Pupil${i + 1}`, lastName: stamp, dateOfBirth: '2016-05-10', gender: i % 2 ? 'MALE' : 'FEMALE', sectionId: section.body.id, rollNumber: i + 1,
      guardians: [{ relationship: 'MOTHER', isPrimary: true, guardian: { fullName: `Parent${i + 1} ${stamp}`, phone: `+9198000${String(10000 + i).slice(-5)}` } }],
    });
    if (st.status !== 201) throw new Error(`student: ${JSON.stringify(st.body)}`);
    const detail = (await a.get(`/students/${st.body.id}`)).body;
    const guardianId = detail.guardians[0].guardian.id;
    const parentEmail = `parent${i + 1}.${stamp}@${school.code.toLowerCase()}.test`;
    const acct = await a.post(`/guardians/${guardianId}/account`, { email: parentEmail });
    if (acct.status !== 201) throw new Error(`account: ${JSON.stringify(acct.body)}`);
    const parent = await loginAs(base, school.code, parentEmail, acct.body.temporaryPassword);
    students.push({ id: st.body.id, guardianId, parent, parentEmail });
  }
  return { academicYearId, gradeId: grade.body.id, sectionId: section.body.id, teacher, teacherStaffId: t.body.staff.id as string, students };
}
