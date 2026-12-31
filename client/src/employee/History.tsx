import { PageTitle } from '../ui/display.tsx';
import { HistoryList } from '../ui/HistoryList.tsx';

export const EmployeeHistory = () => (
  <div className="mx-auto max-w-2xl">
    <PageTitle title="All Transactions" note="All your coupon transactions" />
    <HistoryList path="/employee/history" view="employee" />
  </div>
);
