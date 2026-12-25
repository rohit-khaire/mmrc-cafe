import { PageTitle } from '../ui/display.tsx';
import { HistoryList } from '../ui/HistoryList.tsx';

export const EmployeeHistory = () => (
  <div className="mx-auto max-w-2xl">
    <PageTitle title="History" note="Every transaction in your wallets" />
    <HistoryList path="/employee/history" view="employee" />
  </div>
);
