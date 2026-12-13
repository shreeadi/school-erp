import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { citedNumbers, parseAnswer, parseInline } from '../src/lib/ai-text.ts';

describe('assistant answer formatting', () => {
  it('splits bold text and citations out of a line', () => {
    assert.deepEqual(parseInline('Speed is **distance over time** [1][2].'), [
      { kind: 'text', text: 'Speed is ' }, { kind: 'bold', text: 'distance over time' }, { kind: 'text', text: ' ' },
      { kind: 'cite', n: 1 }, { kind: 'cite', n: 2 }, { kind: 'text', text: '.' },
    ]);
  });

  it('reads *italic* but leaves a lone asterisk or 2*3 alone', () => {
    assert.deepEqual(parseInline('size *and* direction'), [{ kind: 'text', text: 'size ' }, { kind: 'italic', text: 'and' }, { kind: 'text', text: ' direction' }]);
    assert.deepEqual(parseInline('2*3*4 = 24'), [{ kind: 'text', text: '2*3*4 = 24' }]);
  });

  it('groups paragraphs, bullet lists, numbered lists and headings', () => {
    const blocks = parseAnswer('## Motion\nFirst line\ncontinues here.\n\n- one [1]\n- two\n1. step\n2. next\n\nEnd.');
    assert.deepEqual(blocks.map((b) => b.kind), ['heading', 'para', 'list', 'list', 'para']);
    assert.deepEqual(blocks[1], { kind: 'para', parts: [{ kind: 'text', text: 'First line continues here.' }] });
    assert.equal(blocks[2].kind === 'list' && blocks[2].ordered, false);
    assert.equal(blocks[3].kind === 'list' && blocks[3].items.length, 2);
  });

  it('keeps anything that looks like HTML as plain text', () => {
    assert.deepEqual(parseAnswer('<img src=x onerror=alert(1)>'), [{ kind: 'para', parts: [{ kind: 'text', text: '<img src=x onerror=alert(1)>' }] }]);
  });

  it('lists the citations used, once each', () => {
    assert.deepEqual(citedNumbers('a [2] b [1] c [2]'), [2, 1]);
    assert.deepEqual(citedNumbers('no sources'), []);
  });
});
