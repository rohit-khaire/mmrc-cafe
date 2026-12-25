import { useState } from 'react';
import { Field } from '../ui/controls.tsx';
import { PageTitle } from '../ui/display.tsx';
import { HistoryList } from '../ui/HistoryList.tsx';
import { useDebounced } from '../ui/useDebounced.ts';

export function CatererHistory() {
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  return (
    <div className="mx-auto max-w-3xl">
      <PageTitle title="History" note="Every payment, refund and collection" />
      <Field label="Find an employee" type="search" placeholder="Name, designation or department" value={search} onChange={(e) => setSearch(e.target.value)} className="mb-5" />
      <HistoryList path={`/caterer/history${q ? `?q=${encodeURIComponent(q)}` : ''}`} view="caterer" />
    </div>
  );
}
