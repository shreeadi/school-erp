export interface StudentRef { id: string; firstName: string; lastName: string | null; admissionNumber: string }

export interface Invoice {
  id: string; title: string; dueDate: string; grossPaise: number; discountPaise: number; netPaise: number; paidPaise: number;
  lateFeeRulePaise: number; lateFeeGraceDays: number; lateFeeChargedPaise: number; lateFeeWaived: boolean;
  status: 'DUE' | 'PARTIAL' | 'PAID' | 'CANCELLED'; cancelledReason: string | null; createdAt: string;
  student: StudentRef; section: { id: string; label: string; rollNumber: number | null } | null;
  lateFeePaise: number; balancePaise: number; overdue: boolean; daysOverdue: number;
}

export interface Payment {
  id: string; amountPaise: number; method: string; status: 'SUCCESS' | 'REFUNDED'; receiptNumber: string | null; reference: string | null; note: string | null;
  paidAt: string | null; refundedAt: string | null; refundReason: string | null; gatewayPaymentId: string | null; createdAt: string; invoiceId: string;
  collectedBy: { id: string; fullName: string; userType: string } | null;
}

export interface InvoiceDetail extends Invoice {
  lines: { id: string; name: string; amountPaise: number; discountPaise: number; feeHead: { id: string; code: string } }[];
  payments: Payment[];
}

export interface Concession { id: string; type: 'PERCENT' | 'AMOUNT'; value: number; reason: string; feeHead: { id: string; name: string } | null }

export interface FeeAccount {
  totals: { billedPaise: number; discountPaise: number; lateFeePaise: number; paidPaise: number; duePaise: number; overduePaise: number };
  nextDue: null | { invoiceId: string; title: string; dueDate: string; balancePaise: number; overdue: boolean };
  invoices: Invoice[]; payments: Payment[]; concessions: Concession[]; canPayOnline: boolean;
}

export interface OnlineStatus { enabled: boolean; provider: string; testMode: boolean | null; webhooks: boolean }
