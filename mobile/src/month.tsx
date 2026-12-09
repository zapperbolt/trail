// The month picked on one tab carries over to the others, as it does on the web.

import { createContext, use, useState, type ReactNode } from 'react';

interface Month {
  /** "YYYY-MM", or undefined for the current month. */
  month: string | undefined;
  setMonth(month: string | undefined): void;
}

const MonthContext = createContext<Month | null>(null);

export function MonthProvider({ children }: { children: ReactNode }) {
  const [month, setMonth] = useState<string | undefined>(undefined);
  return <MonthContext value={{ month, setMonth }}>{children}</MonthContext>;
}

export function useMonth(): Month {
  const month = use(MonthContext);
  if (!month) throw new Error('useMonth needs a MonthProvider above it');
  return month;
}
