'use client';

import { Award, BookOpen, ChartColumn, Lightbulb, Sparkles, Briefcase, Bus, ClipboardList, IndianRupee, Library, CalendarClock, CalendarX2, ClipboardCheck, FileText, FolderOpen, GraduationCap, LayoutDashboard, LogOut, Megaphone, Menu, NotebookPen, ShieldCheck, Users, UserSquare2, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { cn, titleCase } from '@/lib/utils';
import { can, useSession } from './session';

export function AppShell({ children }: { children: React.ReactNode }) {
  const me = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const family = me.user.userType !== 'STAFF';
  const nav = [
    { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, show: true },
    { href: '/timetable', label: 'Timetable', icon: CalendarClock, show: can(me, 'timetable:read') },
    { href: '/attendance', label: 'Attendance', icon: ClipboardCheck, show: can(me, 'attendance:read') },
    { href: '/homework', label: 'Homework', icon: NotebookPen, show: can(me, 'homework:read') },
    { href: '/materials', label: 'Notes & materials', icon: FolderOpen, show: can(me, 'materials:read') },
    { href: '/assistant', label: 'Study assistant', icon: Sparkles, show: can(me, 'ai.assistant:use') },
    { href: '/exams', label: family ? 'Exam schedule' : 'Exams & marks', icon: FileText, show: can(me, 'exams:read') },
    { href: '/results', label: family ? 'Results & report card' : 'Class results', icon: Award, show: can(me, 'exams:read') && (family || Boolean(me.teaching) || can(me, 'exams:read', 'ALL')) },
    { href: '/fees', label: family ? 'Fees & receipts' : 'Fees', icon: IndianRupee, show: can(me, 'fees:read') && (family || can(me, 'fees:read', 'ALL')) },
    { href: '/announcements', label: 'Notices & events', icon: Megaphone, show: can(me, 'announcements:read') },
    { href: '/insights', label: 'Class insights', icon: Lightbulb, show: can(me, 'ai.insights:read') && me.user.userType === 'STAFF' },
    { href: '/leave', label: family ? 'Leave applications' : 'Student leave', icon: CalendarX2, show: can(me, 'student_leave:read') },
    { href: '/library', label: 'Library', icon: Library, show: can(me, 'library:read') || can(me, 'library:manage') },
    { href: '/transport', label: family ? 'School bus' : 'Transport', icon: Bus, show: can(me, 'transport:read') },
    { href: '/hr', label: can(me, 'hr.leave:approve', 'ALL') ? 'HR: leave & attendance' : 'My leave', icon: Briefcase, show: me.user.userType === 'STAFF' && (can(me, 'hr.leave:apply') || can(me, 'hr.leave:read', 'ALL')) },
    { href: '/analytics', label: 'School analytics', icon: ChartColumn, show: can(me, 'ai.analytics:read', 'ALL') || can(me, 'ai:manage', 'ALL') },
    { href: '/admissions', label: 'Admissions', icon: ClipboardList, show: can(me, 'admissions:read', 'ALL') },
    { href: '/students', label: me.user.userType === 'GUARDIAN' ? 'My children' : me.user.userType === 'STUDENT' ? 'My profile' : 'Students', icon: GraduationCap, show: can(me, 'students:read') },
    { href: '/staff', label: 'Staff', icon: UserSquare2, show: can(me, 'staff:read') && me.user.userType === 'STAFF' },
    { href: '/academics', label: 'Academic setup', icon: BookOpen, show: can(me, 'academics:read') && me.user.userType === 'STAFF' },
    { href: '/roles', label: 'Roles & access', icon: ShieldCheck, show: can(me, 'roles:read') },
  ].filter((n) => n.show);

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/login');
  }

  const sidebar = (
    <nav className="flex h-full flex-col gap-1 overflow-y-auto p-3">
      <div className="mb-4 flex items-center gap-3 px-2 py-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-300 to-pink-400 text-indigo-950 shadow-md"><GraduationCap className="h-5 w-5" /></div>
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-200">{me.school.board === 'STATE_BOARD' ? me.school.boardName ?? 'State Board' : me.school.board}</div>
          <div className="font-semibold leading-tight text-white">{me.school.name}</div>
        </div>
      </div>
      {nav.map((n) => (
        <Link key={n.href} href={n.href} onClick={() => setOpen(false)}
          className={cn('flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors', pathname.startsWith(n.href) ? 'bg-white font-medium text-indigo-700 shadow-sm' : 'text-indigo-100/90 hover:bg-white/10 hover:text-white')}>
          <n.icon className={cn('h-4 w-4', !pathname.startsWith(n.href) && 'text-indigo-300')} />{n.label}
        </Link>
      ))}
      <div className="mt-auto border-t border-white/15 pt-3">
        <div className="px-3 pb-2 text-sm">
          <div className="font-medium text-white">{me.user.fullName}</div>
          <div className="truncate text-xs text-indigo-200">{me.roles.map(titleCase).join(', ') || titleCase(me.user.userType)}</div>
        </div>
        <button onClick={logout} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-indigo-100/90 hover:bg-white/10 hover:text-white"><LogOut className="h-4 w-4" />Sign out</button>
      </div>
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="app-sidebar hidden w-64 shrink-0 md:block"><div className="sticky top-0 h-screen">{sidebar}</div></aside>
      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} />
          <aside className="app-sidebar absolute inset-y-0 left-0 w-64 shadow-xl">{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="app-sidebar flex h-14 items-center gap-3 px-4 text-white md:hidden">
          <button aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>{open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}</button>
          <span className="font-semibold">{me.school.name}</span>
          <Users className="ml-auto h-4 w-4 text-indigo-200" />
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-8">{children}</main>
      </div>
    </div>
  );
}
