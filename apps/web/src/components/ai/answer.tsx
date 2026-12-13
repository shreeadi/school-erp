'use client';

import { Fragment } from 'react';
import { parseAnswer, type Inline } from '@/lib/ai-text';

function Parts({ parts, onCite }: { parts: Inline[]; onCite?: (n: number) => void }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === 'bold') return <strong key={i}>{p.text}</strong>;
        if (p.kind === 'italic') return <em key={i}>{p.text}</em>;
        if (p.kind === 'cite') {
          return (
            <button key={i} type="button" onClick={() => onCite?.(p.n)} aria-label={`Source ${p.n}`}
              className="mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded bg-indigo-100 px-1 align-super text-[10px] font-semibold text-indigo-700 hover:bg-indigo-200">
              {p.n}
            </button>
          );
        }
        return <Fragment key={i}>{p.text}</Fragment>;
      })}
    </>
  );
}

/** An answer from the assistant or a summary: paragraphs, lists and citation chips, always as text. */
export function AnswerText({ text, onCite }: { text: string; onCite?: (n: number) => void }) {
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {parseAnswer(text).map((b, i) => {
        if (b.kind === 'heading') return <p key={i} className="font-semibold"><Parts parts={b.parts} onCite={onCite} /></p>;
        if (b.kind === 'para') return <p key={i}><Parts parts={b.parts} onCite={onCite} /></p>;
        const List = b.ordered ? 'ol' : 'ul';
        return (
          <List key={i} className={b.ordered ? 'list-decimal space-y-1 pl-5' : 'list-disc space-y-1 pl-5'}>
            {b.items.map((item, j) => <li key={j}><Parts parts={item} onCite={onCite} /></li>)}
          </List>
        );
      })}
    </div>
  );
}
