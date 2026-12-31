import type { Category, Meal, Role } from './constants.ts';
import type { Split } from './money.ts';

export type OrderStatus = 'placed' | 'out_for_delivery' | 'delivered' | 'completed' | 'cancelled';
export type OrderSource = 'cabin' | 'counter' | 'request';
export type RequestStatus = 'pending' | 'accepted' | 'declined' | 'auto_debited' | 'withdrawn';
export type TxnType = 'allowance' | 'lapse' | 'order' | 'counter' | 'request' | 'auto_debit' | 'refund' | 'collection';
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
  /** Sent for the super admin only, who sets it in the account window. Null until then. */
  email?: string | null;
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
  isMeeting: boolean;
  username: string;
  isActive: boolean;
}

/** The amounts credited each month from `month` ('YYYY-MM-01') on. Sodexo gets the Tea amount only. */
export interface AllowanceRate {
  month: string;
  foodPaise: number;
  teaPaise: number;
}

export interface AllowanceSettings {
  /** This month in India, and the amounts it gets. */
  current: AllowanceRate;
  /** Changes that have not started, soonest first. */
  scheduled: AllowanceRate[];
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

export interface Wallet {
  foodPaise: number;
  teaPaise: number;
  isSodexo: boolean;
  isMeeting: boolean;
  /** Owed to all caterers. Below zero is a credit. */
  outstandingPaise: number;
  lastDeliverTo: string | null;
}

export interface PersonSummary {
  id: number;
  name: string;
  designation: string;
  department: string;
}

/** The helpers an employee has saved, offered to the caterer as quick picks. */
export interface HelperNames {
  names: string[];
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
  /** On a meeting account, MMRC pays the outstanding part. */
  isMeeting: boolean;
  meetingName: string | null;
  items: OrderLine[];
  deliverTo: string | null;
  cancelReason: string | null;
  placedAt: string;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  /** Who marked it delivered. Null until then, and on orders delivered before this was saved. */
  deliveredByRole: Role | null;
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
  id: number;
  /** Who the caterer gave the order to. Null on requests sent before this was asked. */
  peonName: string | null;
  status: RequestStatus;
  employee: PersonSummary;
  catererName: string;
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
  collectedPaise: number;
  isMeeting: boolean;
  meetingName: string | null;
  /** What was bought, such as "Poha × 2, Tea × 1". Counter payments have no items. */
  items: string | null;
  /** Who collected it, on a Send request entry. Null on every other entry, and on requests sent before this was asked. */
  peonName: string | null;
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
  /** Meeting refreshments, net of cancellations. Included in payablePaise. */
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
    meetingPaise: number;
    payablePaise: number;
    /** Paid by employees, not by MMRC. For information only. */
    outstandingPaise: number;
    days: PayableDay[];
  }[];
  totalPayablePaise: number;
}

/** One charge to a meeting account, or one cancellation (amount below zero). */
export interface MeetingRow {
  id: number;
  date: string;
  account: PersonSummary;
  catererName: string;
  meetingName: string | null;
  deliverTo: string | null;
  items: string | null;
  amountPaise: number;
  cancelled: boolean;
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
  totals: { foodPaise: number; teaPaise: number; outstandingPaise: number; collectedPaise: number };
}

export interface BalanceCheck {
  ranAt: string;
  accountsChecked: number;
  mismatches: number;
  details: { employeeId: number; name: string; account: string; storedPaise: number; ledgerPaise: number }[];
}
