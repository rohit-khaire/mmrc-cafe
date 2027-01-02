import type { Amounts, Category, Meal, Role } from './constants.ts';
import type { Split } from './money.ts';

export type OrderStatus = 'placed' | 'out_for_delivery' | 'delivered' | 'completed' | 'cancelled';
export type OrderSource = 'cabin' | 'counter' | 'request';
export type RequestStatus = 'pending' | 'accepted' | 'declined' | 'auto_debited' | 'withdrawn';
export type TxnType = 'adjustment' | 'allowance' | 'lapse' | 'order' | 'counter' | 'request' | 'auto_debit' | 'refund' | 'collection';
export type ChangeKind = 'add' | 'edit' | 'remove';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

/** What an open screen should fetch again. */
export type Topic = 'wallet' | 'menu' | 'orders' | 'requests' | 'counter' | 'outstanding' | 'menuRequests';

export interface ApiError {
  code: string;
  message: string;
  /** Messages for single form fields, by field name. */
  fields?: Record<string, string>;
  details?: unknown;
}

export interface SessionUser {
  id: number;
  role: Role;
  username: string;
  name: string;
  mustChangePassword: boolean;
}

export interface Page<T> {
  rows: T[];
  total: number;
}

export interface EmployeeRow {
  id: number;
  name: string;
  employeeCode: string | null;
  designation: string;
  department: string;
  email: string | null;
  isSodexo: boolean;
  username: string;
  isActive: boolean;
}

export interface MeetingRow {
  id: number;
  name: string;
  email: string;
  username: string;
  isActive: boolean;
}

export interface CatererRow {
  id: number;
  businessName: string;
  contactPerson: string;
  phone: string;
  email: string | null;
  username: string;
  isActive: boolean;
}

export interface MenuItem {
  id: number;
  name: string;
  category: Category;
  pricePaise: number;
}

export interface MenuRequest {
  id: number;
  catererId: number;
  catererName: string;
  kind: ChangeKind;
  itemId: number | null;
  name: string;
  category: Category;
  pricePaise: number;
  /** The item as it is now, for edits and removals. */
  current: { name: string; category: Category; pricePaise: number } | null;
  status: ApprovalStatus;
  decisionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface TodayItem {
  /** Identifies the item on today's menu. Orders use this id. */
  id: number;
  itemId: number;
  meal: Meal;
  name: string;
  category: Category;
  pricePaise: number;
}

export interface TodayMenu {
  open: boolean;
  items: TodayItem[];
}

export interface EmployeeMenu {
  catererId: number;
  catererName: string;
  items: TodayItem[];
}

export interface AllowanceSettings {
  /** First day of the active month ('YYYY-MM-01'). */
  currentMonth: string;
  /** Allowance in effect for the current month. */
  current: Amounts;
  /** First day of next month ('YYYY-MM-01'). */
  nextMonth: string;
  /** Allowance scheduled for next month onwards, or null if unchanged. */
  scheduled: Amounts | null;
  updatedAt: string | null;
}

export interface Wallet {
  foodPaise: number;
  teaPaise: number;
  isSodexo: boolean;
  isMeeting: boolean;
  /** Owed to all caterers. Below zero is a credit. */
  outstandingPaise: number;
  /** Total spent by this meeting account across all caterers (payable by MMRC). */
  meetingTotalPaise: number;
  lastDeliverTo: string | null;
}

export interface PersonSummary {
  id: number;
  name: string;
  designation: string;
  department: string;
  isMeeting?: boolean;
}

export interface OrderLine {
  name: string;
  category: Category;
  unitPricePaise: number;
  quantity: number;
}

export interface OrderView {
  id: number;
  source: OrderSource;
  status: OrderStatus;
  employee: PersonSummary;
  catererName: string;
  foodPaise: number;
  teaPaise: number;
  /** The part that went to outstanding when it was paid. */
  outstandingPaise: number;
  items: OrderLine[];
  deliverTo: string | null;
  cancelReason: string | null;
  placedAt: string;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  deliveredByRole: 'employee' | 'meeting' | 'caterer' | null;
  cancelledAt: string | null;
}

export interface PaymentResult {
  orderId: number;
  transactionId: number;
  foodPaise: number;
  teaPaise: number;
  split: Split;
  paidAt: string;
  catererName: string;
  employee: PersonSummary;
}

export interface PayPoint {
  catererId: number;
  catererName: string;
}

export interface RequestLine {
  id: number;
  name: string;
  category: Category;
  unitPricePaise: number;
  originalQuantity: number;
  quantity: number;
}

export interface RequestView {
  requestedByName?: string | null;
  id: number;
  status: RequestStatus;
  employee: PersonSummary;
  catererName: string;
  peonName: string | null;
  items: RequestLine[];
  foodPaise: number;
  teaPaise: number;
  originalTotalPaise: number;
  modifyReason: string | null;
  declineReason: string | null;
  dueAt: string;
  createdAt: string;
  resolvedAt: string | null;
}

/** One transaction. Amounts are signed: below zero means money left that balance. */
export interface HistoryRow {
  id: number;
  type: TxnType;
  at: string;
  businessDate: string;
  orderId: number | null;
  employee: PersonSummary;
  catererName: string | null;
  foodPaise: number;
  teaPaise: number;
  /** Change in what is owed, by category. A collection has no category. */
  outstandingFoodPaise: number;
  outstandingTeaPaise: number;
  /** Meeting spend payable by MMRC, by category. */
  meetingFoodPaise: number;
  meetingTeaPaise: number;
  collectedPaise: number;
  /** What was bought, such as "Poha × 2, Tea × 1". Counter payments have no items. */
  items: string | null;
  note: string | null;
  actorName: string | null;
}

export interface OutstandingRow {
  employee: PersonSummary;
  balancePaise: number;
  isActive: boolean;
}

export interface QrInfo {
  catererName: string;
  payUrl: string;
}

export interface PayableDay {
  date: string;
  foodPaise: number;
  teaPaise: number;
  refundPaise: number;
  /** Net meeting spend (included in payablePaise). */
  meetingPaise: number;
  payablePaise: number;
  outstandingPaise: number;
}

export interface PayableReport {
  from: string;
  to: string;
  caterers: {
    catererId: number;
    catererName: string;
    foodPaise: number;
    teaPaise: number;
    foodRefundPaise: number;
    teaRefundPaise: number;
    /** Net meeting spend (included in payablePaise). */
    meetingPaise: number;
    payablePaise: number;
    /** Paid by employees, not by MMRC. For information only. */
    outstandingPaise: number;
    days: PayableDay[];
  }[];
  totalPayablePaise: number;
  totalMeetingPaise: number;
}

export interface MeetingReportRow {
  meeting: PersonSummary;
  catererId: number;
  catererName: string;
  foodPaise: number;
  teaPaise: number;
  refundPaise: number;
  totalPaise: number;
  ordersCount: number;
}

export interface UsageRow {
  employee: PersonSummary;
  employeeCode: string | null;
  isSodexo: boolean;
  creditedPaise: number;
  foodUsedPaise: number;
  teaUsedPaise: number;
  lapsedPaise: number;
  outstandingAddedPaise: number;
}

export interface SummaryRow {
  month: string;
  creditedPaise: number;
  consumedPaise: number;
  lapsedPaise: number;
  meetingPaise: number;
  inWalletsPaise: number;
  /** True when credited = consumed + lapsed + still in wallets. */
  balanced: boolean;
}

export interface OutstandingReportRow {
  employee: PersonSummary;
  catererId: number;
  catererName: string;
  addedPaise: number;
  collectedPaise: number;
  /** What is owed right now, whatever the dates chosen. */
  owedNowPaise: number;
}

export interface TransactionsReport extends Page<HistoryRow> {
  /** Totals of every matching transaction, not just this page. Signed like the rows. */
  totals: { foodPaise: number; teaPaise: number; meetingPaise: number; outstandingPaise: number; collectedPaise: number };
}

export interface BalanceCheck {
  ranAt: string;
  accountsChecked: number;
  mismatches: number;
  details: { employeeId: number; name: string; account: string; storedPaise: number; ledgerPaise: number }[];
}
