import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatPaise, formatPaiseShort, invoiceState, paiseToRupeeInput, rupeesToPaise } from '../src/lib/money.ts';

describe('formatPaise', () => {
  it('shows rupees with Indian grouping', () => {
    assert.equal(formatPaise(1250000), '₹12,500');
    assert.equal(formatPaise(1250050), '₹12,500.50');
    assert.equal(formatPaise(1234567800), '₹1,23,45,678');
    assert.equal(formatPaise(0), '₹0');
  });
  it('shows a dash for missing values', () => {
    assert.equal(formatPaise(null), '—');
    assert.equal(formatPaise(undefined), '—');
    assert.equal(formatPaise(Number.NaN), '—');
  });
});

describe('formatPaiseShort', () => {
  it('uses thousand, lakh and crore', () => {
    assert.equal(formatPaiseShort(95000), '₹950');
    assert.equal(formatPaiseShort(250000), '₹2.5 K');
    assert.equal(formatPaiseShort(42000000), '₹4.2 L');
    assert.equal(formatPaiseShort(10000000), '₹1 L');
    assert.equal(formatPaiseShort(1300000000), '₹1.3 Cr');
    assert.equal(formatPaiseShort(-42000000), '-₹4.2 L');
  });
});

describe('rupeesToPaise', () => {
  it('reads plain and formatted amounts', () => {
    assert.equal(rupeesToPaise('12500'), 1250000);
    assert.equal(rupeesToPaise('12,500.5'), 1250050);
    assert.equal(rupeesToPaise('₹ 12,500.50'), 1250050);
    assert.equal(rupeesToPaise('0.01'), 1);
  });
  it('avoids floating point drift', () => {
    assert.equal(rupeesToPaise('1.15'), 115);
    assert.equal(rupeesToPaise('4.35'), 435);
  });
  it('refuses anything that is not a positive amount', () => {
    for (const bad of ['', 'abc', '-5', '0', '0.00', '1.234', '1e5', '12.']) assert.equal(rupeesToPaise(bad), null, bad);
  });
  it('round-trips with paiseToRupeeInput', () => {
    for (const p of [1, 99, 100, 1250050, 1250000]) assert.equal(rupeesToPaise(paiseToRupeeInput(p)), p);
    assert.equal(paiseToRupeeInput(1250000), '12500');
    assert.equal(paiseToRupeeInput(1250050), '12500.50');
  });
});

describe('invoiceState', () => {
  it('labels invoices the way a parent reads them', () => {
    assert.deepEqual(invoiceState({ status: 'PAID', balancePaise: 0, overdue: false, paidPaise: 100 }), { label: 'Paid', tone: 'success' });
    assert.deepEqual(invoiceState({ status: 'DUE', balancePaise: 500, overdue: true, paidPaise: 0 }), { label: 'Overdue', tone: 'danger' });
    assert.deepEqual(invoiceState({ status: 'PARTIAL', balancePaise: 500, overdue: false, paidPaise: 100 }), { label: 'Part paid', tone: 'default' });
    assert.deepEqual(invoiceState({ status: 'DUE', balancePaise: 500, overdue: false, paidPaise: 0 }), { label: 'Due', tone: 'default' });
    assert.deepEqual(invoiceState({ status: 'CANCELLED', balancePaise: 0, overdue: false, paidPaise: 0 }), { label: 'Cancelled', tone: 'muted' });
  });
});
