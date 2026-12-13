import { Injectable } from '@nestjs/common';
import { schoolToday } from '../../common/dates.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface PortalSettings {
  timezone: string;
  /** DAILY: the class teacher takes one roll call a day. PERIOD: subject teachers take one per period. */
  attendanceMode: 'DAILY' | 'PERIOD';
  /** How many days back a teacher may still mark or correct attendance. School-wide roles are not limited. */
  attendanceEditWindowDays: number;
  /** Below this percentage a student is flagged for attendance shortage. */
  attendanceShortagePercent: number;
  /** ISO weekdays the school works (1 = Monday). */
  workingDays: number[];
}

export interface LibrarySettings {
  loanDaysStudent: number;
  loanDaysStaff: number;
  maxBooksStudent: number;
  maxBooksStaff: number;
  maxRenewals: number;
  /** Fine per day late, and the most one loan can be fined, in paise. */
  finePerDayPaise: number;
  fineCapPaise: number;
  /** Phase 7: a student's fine (and lost-copy charge) becomes a fee invoice the family pays at the fee desk. Default on. */
  billFinesToFees: boolean;
  /** Charge added to that invoice when a student loses a copy, in paise (0 = none). */
  lostCopyChargePaise: number;
}

export interface AiSettings {
  /** The study assistant (students and staff). On by default. */
  assistantEnabled: boolean;
  /** Questions one person may ask the assistant per day. */
  assistantDailyLimit: number;
  /** Class insights and school analytics. On by default; the figures need no language model. */
  insightsEnabled: boolean;
}

const num = (v: unknown, d: number, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : d);

/** Per-school settings that the portals need, with safe defaults. */
@Injectable()
export class SchoolSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(schoolId: string): Promise<PortalSettings> {
    const school = await this.prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { timezone: true, settings: true } });
    const s = (school.settings ?? {}) as Record<string, unknown>;
    const days = Array.isArray(s.workingDays) && s.workingDays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) ? (s.workingDays as number[]) : [1, 2, 3, 4, 5, 6];
    return {
      timezone: school.timezone,
      attendanceMode: s.attendanceMode === 'PERIOD' ? 'PERIOD' : 'DAILY',
      attendanceEditWindowDays: num(s.attendanceEditWindowDays, 3, 0, 60),
      attendanceShortagePercent: num(s.attendanceShortagePercent, 75, 0, 100),
      workingDays: days,
    };
  }

  /** Library rules (settings.library), with defaults: 14 days for students, 30 for staff, ₹2 a day late, at most ₹200 a loan. */
  async library(schoolId: string): Promise<LibrarySettings> {
    const school = await this.prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { settings: true } });
    const l = (((school.settings ?? {}) as Record<string, unknown>).library ?? {}) as Record<string, unknown>;
    return {
      loanDaysStudent: num(l.loanDaysStudent, 14, 1, 120),
      loanDaysStaff: num(l.loanDaysStaff, 30, 1, 365),
      maxBooksStudent: num(l.maxBooksStudent, 2, 1, 20),
      maxBooksStaff: num(l.maxBooksStaff, 5, 1, 50),
      maxRenewals: num(l.maxRenewals, 2, 0, 10),
      finePerDayPaise: num(l.finePerDayPaise, 200, 0, 100_000),
      fineCapPaise: num(l.fineCapPaise, 20_000, 0, 10_000_000),
      billFinesToFees: l.billFinesToFees !== false,
      lostCopyChargePaise: num(l.lostCopyChargePaise, 0, 0, 10_000_000),
    };
  }

  /** Whether parents may send admission enquiries through the public form (settings.onlineAdmissions). */
  async onlineAdmissions(schoolId: string): Promise<boolean> {
    const school = await this.prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { settings: true } });
    return ((school.settings ?? {}) as Record<string, unknown>).onlineAdmissions === true;
  }

  /** AI features (settings.ai). */
  async ai(schoolId: string): Promise<AiSettings> {
    const school = await this.prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { settings: true } });
    const a = (((school.settings ?? {}) as Record<string, unknown>).ai ?? {}) as Record<string, unknown>;
    return {
      assistantEnabled: a.assistantEnabled !== false,
      assistantDailyLimit: num(a.assistantDailyLimit, 30, 0, 1000),
      insightsEnabled: a.insightsEnabled !== false,
    };
  }

  async today(schoolId: string): Promise<Date> {
    return schoolToday((await this.get(schoolId)).timezone);
  }
}
