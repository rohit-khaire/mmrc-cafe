import writeXlsxFile, { type Cell, type Row } from 'write-excel-file/node';
import { istDate, type TxnType } from '@mmrc/shared';
import type { Db } from '../db.ts';
import { AppError } from '../errors.ts';
import {
  meetingsReport, outstandingReport, payableReport, summaryReport, transactionsReport, usageReport, type Period, type TransactionsFilter,
} from './queries.ts';

type Column = { header: string; width: number };
interface Table {
  title: string;
  columns: Column[];
  rows: Row[];
  total?: Row;
}

const text = (header: string, width = 22): Column => ({ header, width });
const amount = (header: string, width = 16): Column => ({ header, width });
/** Rupees as a real number, so Excel can add them up. */
const rupees = (paise: number): Cell => ({ type: Number, value: paise / 100, format: '#,##0.00' });
const words = (value: string | null): Cell => (value ? { type: String, value } : null);
const sum = <T>(rows: T[], pick: (row: T) => number) => rupees(rows.reduce((n, row) => n + pick(row), 0));

export const TYPE_NAMES: Record<TxnType, string> = {
  adjustment: 'Coupon Adjustment', allowance: 'Monthly Credit', lapse: 'Unused Money Lapsed', order: 'Cabin Order', counter: 'Scan & Pay', request: 'Request Accepted',
  auto_debit: '7 PM Auto-Accept', refund: 'Refund', collection: 'Outstanding Collected',
};
const timeText = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const MAX_ROWS = 50_000;

export type ReportName = 'payable' | 'meetings' | 'usage' | 'summary' | 'outstanding' | 'transactions';

const tables: Record<ReportName, (db: Db, query: Period & Partial<TransactionsFilter>) => Promise<Table>> = {
  async payable(db, query) {
    const report = await payableReport(db, query);
    const days = report.caterers.flatMap((caterer) => caterer.days.map((day) => ({ ...day, name: caterer.catererName })));
    return {
      title: 'Amount MMRC owes to caterers (includes Meetings)',
      columns: [text('Caterer', 28), text('Date', 14), amount('Food (₹)'), amount('Tea (₹)'), amount('Refunds (₹)'), amount('Meetings (₹)'), amount('Payable by MMRC (₹)', 22), amount('Paid by Employees (₹)', 24)],
      rows: days.map((day) => [
        words(day.name), words(day.date), rupees(day.foodPaise), rupees(day.teaPaise), rupees(day.refundPaise), rupees(day.meetingPaise), rupees(day.payablePaise), rupees(day.outstandingPaise),
      ]),
      total: [
        'Total', null, sum(days, (d) => d.foodPaise), sum(days, (d) => d.teaPaise), sum(days, (d) => d.refundPaise),
        sum(days, (d) => d.meetingPaise), sum(days, (d) => d.payablePaise), sum(days, (d) => d.outstandingPaise),
      ],
    };
  },
  async meetings(db, query) {
    const rows = await meetingsReport(db, query);
    return {
      title: 'Meeting Accounts (Payable by MMRC)',
      columns: [
        text('Meeting Account', 28), text('Caterer', 28), text('Orders', 10),
        amount('Food (₹)'), amount('Tea (₹)'), amount('Refunds (₹)'), amount('Payable by MMRC (₹)', 22),
      ],
      rows: rows.map((row) => [
        words(row.meeting.name), words(row.catererName), row.ordersCount,
        rupees(row.foodPaise), rupees(row.teaPaise), rupees(row.refundPaise), rupees(row.totalPaise),
      ]),
      total: [
        'Total', null, rows.reduce((n, r) => n + r.ordersCount, 0),
        sum(rows, (r) => r.foodPaise), sum(rows, (r) => r.teaPaise), sum(rows, (r) => r.refundPaise), sum(rows, (r) => r.totalPaise),
      ],
    };
  },
  async usage(db, query) {
    const rows = await usageReport(db, query);
    return {
      title: 'Employee Usage',
      columns: [
        text('Employee', 28), text('Employee ID', 14), text('Designation'), text('Department'), text('Sodexo', 10),
        amount('Credited (₹)'), amount('Food (₹)'), amount('Tea (₹)'), amount('Lapsed (₹)'),
        amount('Payable by MMRC (₹)', 22), amount('Payable to Caterer by the Employee (Outstanding Added) (₹)', 62),
      ],
      rows: rows.map((row) => [
        words(row.employee.name), words(row.employeeCode), words(row.employee.designation), words(row.employee.department), row.isSodexo ? 'Yes' : 'No',
        rupees(row.creditedPaise), rupees(row.foodUsedPaise), rupees(row.teaUsedPaise), rupees(row.lapsedPaise),
        rupees(row.foodUsedPaise + row.teaUsedPaise), rupees(row.outstandingAddedPaise),
      ]),
      total: [
        'Total', null, null, null, null, sum(rows, (r) => r.creditedPaise), sum(rows, (r) => r.foodUsedPaise), sum(rows, (r) => r.teaUsedPaise),
        sum(rows, (r) => r.lapsedPaise), sum(rows, (r) => r.foodUsedPaise + r.teaUsedPaise), sum(rows, (r) => r.outstandingAddedPaise),
      ],
    };
  },
  async summary(db, query) {
    const rows = await summaryReport(db, query);
    return {
      title: 'Monthly Summary',
      columns: [text('Month', 14), amount('Credited (₹)'), amount('Consumed (₹)'), amount('Lapsed (₹)'), amount('Meeting Spendings (₹)', 22), amount('Remaining Coupons (₹)', 20), text('Totals Agree', 14)],
      rows: rows.map((row) => [
        words(row.month.slice(0, 7)), rupees(row.creditedPaise), rupees(row.consumedPaise), rupees(row.lapsedPaise), rupees(row.meetingPaise), rupees(row.inWalletsPaise), row.balanced ? 'Yes' : 'NO',
      ]),
    };
  },
  async outstanding(db, query) {
    const rows = await outstandingReport(db, query);
    return {
      title: 'Outstanding (paid by employees, not by MMRC)',
      columns: [
        text('Employee', 28), text('Designation'), text('Department'), text('Caterer', 28), amount('Outstanding (₹)'), amount('Collected (₹)'), amount('Balance Payable (₹)'),
      ],
      rows: rows.map((row) => [
        words(row.employee.name), words(row.employee.designation), words(row.employee.department), words(row.catererName),
        rupees(row.addedPaise), rupees(row.collectedPaise), rupees(row.owedNowPaise),
      ]),
      total: ['Total', null, null, null, sum(rows, (r) => r.addedPaise), sum(rows, (r) => r.collectedPaise), sum(rows, (r) => r.owedNowPaise)],
    };
  },
  async transactions(db, query) {
    const { rows, total, totals } = await transactionsReport(db, { ...query, page: 1 }, MAX_ROWS);
    if (total > MAX_ROWS) throw new AppError(400, 'TOO_MANY', 'There are more than 50,000 transactions. Please choose a shorter period.');
    return {
      title: 'Transactions',
      columns: [
        text('No.', 10), text('Date', 14), text('Recorded at', 24), text('Type'), text('Employee / Meeting', 28), text('Department'), text('Caterer', 28), text('Items', 36),
        amount('Food Coupons (₹)'), amount('Tea Coupons (₹)'), amount('Meeting (₹)'), amount('Outstanding (₹)'), amount('Collected (₹)'), text('Note', 30),
      ],
      rows: rows.map((row) => [
        row.id, words(row.businessDate), words(timeText.format(new Date(row.at))), TYPE_NAMES[row.type], words(row.employee.name), words(row.employee.department),
        words(row.catererName), words(row.items), rupees(row.foodPaise), rupees(row.teaPaise), rupees(row.meetingFoodPaise + row.meetingTeaPaise),
        rupees(row.outstandingFoodPaise + row.outstandingTeaPaise), rupees(row.collectedPaise), words(row.note),
      ]),
      total: ['Total', null, null, null, null, null, null, null, rupees(totals.foodPaise), rupees(totals.teaPaise), rupees(totals.meetingPaise), rupees(totals.outstandingPaise), rupees(totals.collectedPaise), null],
    };
  },
};

const bold = (cell: Cell): Cell => (typeof cell === 'object' && cell !== null && !(cell instanceof Date)
  ? { ...cell, fontWeight: 'bold' } as Cell
  : cell === null || cell === undefined ? null : { value: cell, fontWeight: 'bold' } as Cell);

export async function buildExcel(db: Db, name: ReportName, query: Period & Partial<TransactionsFilter>, now: Date): Promise<Buffer> {
  const table = await tables[name](db, query);
  const heading: Row[] = [
    [{ value: `MMRC Café: ${table.title}`, fontWeight: 'bold', fontSize: 14 }],
    [`Period: ${query.from} to ${query.to}`],
    [`Created: ${istDate(now)}`],
    [],
    table.columns.map((column): Cell => ({ value: column.header, fontWeight: 'bold', backgroundColor: '#D6EEF1' })),
  ];
  return writeXlsxFile([...heading, ...table.rows, ...(table.total ? [table.total.map(bold)] : [])], {
    sheet: name, columns: table.columns.map(({ width }) => ({ width })), stickyRowsCount: heading.length, orientation: 'landscape',
  }).toBuffer();
}
