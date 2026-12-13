'use client';

import { Download, Paperclip } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { api } from '@/lib/api';
import { cn, fileSize } from '@/lib/utils';

export interface FileRef { id: string; originalName: string; contentType: string; sizeBytes: number }

/** Opens a short-lived signed link for a file the user is allowed to see. */
export function FileLink({ file }: { file: FileRef }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const inline = file.contentType === 'application/pdf' || file.contentType.startsWith('image/');
      const { url } = await api<{ url: string }>(`/files/${file.id}/url${inline ? '?inline=true' : ''}`);
      window.open(url, '_blank', 'noopener');
    } finally { setBusy(false); }
  };
  return (
    <button type="button" onClick={open} disabled={busy} className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50">
      <Paperclip className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{file.originalName}</span><span className="text-muted-foreground">{fileSize(file.sizeBytes)}</span><Download className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** Uploads files as soon as they are picked and reports their ids. */
export function FileUploader({ files, onChange }: { files: FileRef[]; onChange: (f: FileRef[]) => void }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true); setError(undefined);
    const added: FileRef[] = [];
    try {
      for (const f of Array.from(list)) {
        const form = new FormData();
        form.append('file', f);
        added.push(await api<FileRef>('/files', { method: 'POST', body: form }));
      }
    } catch (e) { setError((e as Error).message); }
    onChange([...files, ...added]);
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      <label className={cn('inline-flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-border px-3 py-2 text-sm hover:bg-muted', busy && 'opacity-50')}>
        <Paperclip className="h-4 w-4" />{busy ? 'Uploading…' : 'Attach files'}
        <input type="file" multiple className="sr-only" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.pptx,.txt" onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
      </label>
      <p className="text-xs text-muted-foreground">PDF, images, Word, Excel, PowerPoint or text, up to 10 MB each.</p>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {files.length > 0 && <div className="flex flex-wrap gap-2">{files.map((f) => <Badge key={f.id} tone="muted">{f.originalName}</Badge>)}</div>}
    </div>
  );
}

export function StatTile({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'danger' | 'success' }) {
  return (
    <Card className="stat-tile">
      <CardContent className="p-5">
        <div className="text-sm font-medium text-muted-foreground">{label}</div>
        <div className={cn('mt-1 text-2xl font-semibold tabular-nums', tone === 'danger' && 'text-destructive', tone === 'success' && 'text-success')}>{value}</div>
        {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
      </CardContent>
    </Card>
  );
}

const STATUS_TONE: Record<string, 'success' | 'danger' | 'muted' | 'default'> = {
  PRESENT: 'success', ABSENT: 'danger', LATE: 'default', EXCUSED: 'muted',
  SUBMITTED: 'default', LATE_SUB: 'default', GRADED: 'success', RETURNED: 'danger',
  PENDING: 'default', APPROVED: 'success', REJECTED: 'danger', CANCELLED: 'muted',
};
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'muted'}>{label ?? status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' ')}</Badge>;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn('flex min-h-24 w-full rounded-md border border-border bg-card px-3 py-2 text-sm shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30', props.className)} />;
}
