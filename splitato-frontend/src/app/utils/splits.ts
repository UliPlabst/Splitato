import { ExpenseData, SplitType } from "../types";

/** Business logic of the app: splitting expenses, balances and settling up. All amounts are integer cents. */

export type Balances = Record<string, number>;
export type Transfer = { from: string, to: string, amount: number };

/** Parses user input like "12.5", "12,50" or "1 234,5" into cents. Returns null if invalid. */
export function parseAmount(input: string | number | null | undefined): number | null
{
  if(input == null)
    return null;
  if(typeof input == "number")
    return Number.isFinite(input) ? Math.round(input * 100) : null;
  let s = input.trim().replace(/\s/g, "");
  if(s === "")
    return null;
  // The last separator is the decimal separator if it is followed by 1-2 digits, otherwise it groups thousands
  const m = s.match(/^[-+]?(\d+(?:[.,]\d{3})*|\d*)(?:[.,](\d{1,2}))?$/);
  if(!m)
    return null;
  const whole = (m[1] ?? "").replace(/[.,]/g, "");
  const frac = (m[2] ?? "").padEnd(2, "0");
  const cents = Number.parseInt(whole || "0", 10) * 100 + Number.parseInt(frac || "0", 10);
  return s.startsWith("-") ? -cents : cents;
}

export function formatAmount(cents: number, currency: string = "", locale?: string): string
{
  const abs = Math.abs(cents) / 100;
  const num = abs.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${num} ${currency}` : num;
}

/** Amount as it is written in an input field. */
export function amountToInput(cents: number): string
{
  return (cents / 100).toFixed(2);
}

/**
 * Distributes `amount` over the keys proportionally to their weights without losing a cent
 * (largest remainder method). Ties are broken by key so that all devices compute the same result.
 */
export function allocate(amount: number, weights: Record<string, number>): Record<string, number>
{
  const keys = Object.keys(weights).filter(k => weights[k] > 0).sort();
  const result: Record<string, number> = {};
  const total = keys.reduce((s, k) => s + weights[k], 0);
  if(keys.length == 0 || total <= 0)
    return result;
  const sign = amount < 0 ? -1 : 1;
  const abs = Math.abs(amount);
  const parts = keys.map(k => {
    const exact = abs * weights[k] / total;
    const floor = Math.floor(exact + 1e-9);
    return { k, floor, rest: exact - floor };
  });
  let remainder = abs - parts.reduce((s, p) => s + p.floor, 0);
  const byRest = [...parts].sort((a, b) => (b.rest - a.rest) || (a.k < b.k ? -1 : 1));
  for(const p of byRest)
  {
    if(remainder <= 0)
      break;
    p.floor++;
    remainder--;
  }
  for(const p of parts)
    result[p.k] = sign * p.floor;
  return result;
}

export type SplitResult =
  | { ok: true, owed: Record<string, number> }
  | { ok: false, error: string };

/** Computes how much every member owes for an expense, or why the split is not valid. */
export function computeSplit(type: SplitType, amount: number, input: Record<string, number>): SplitResult
{
  const active = Object.fromEntries(Object.entries(input).filter(([, v]) => v > 0));
  if(Object.keys(active).length == 0)
    return { ok: false, error: "Select at least one person." };
  switch(type)
  {
    case "equal":
    case "shares":
      return { ok: true, owed: allocate(amount, type == "equal" ? mapValues(active, () => 1) : active) };
    case "percent":
    {
      const sum = Object.values(active).reduce((s, v) => s + v, 0);
      if(Math.abs(sum - 100) > 0.001)
        return { ok: false, error: `Percentages add up to ${round2(sum)}%, they must add up to 100%.` };
      return { ok: true, owed: allocate(amount, active) };
    }
    case "exact":
    {
      const sum = Object.values(active).reduce((s, v) => s + v, 0);
      if(sum !== amount)
        return { ok: false, error: `Amounts differ from the total by ${round2((amount - sum) / 100)}.` };
      return { ok: true, owed: { ...active } };
    }
  }
}

function mapValues<T, R>(obj: Record<string, T>, fn: (v: T) => R): Record<string, R>
{
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fn(v)]));
}

function round2(n: number)
{
  return Math.round(n * 100) / 100;
}

/** The balance of every member: positive means the member is owed money, negative means the member owes money. */
export function computeBalances(expenses: (ExpenseData | null)[], memberKeys: string[] = []): Balances
{
  const balances: Balances = Object.fromEntries(memberKeys.map(k => [k, 0]));
  for(const e of expenses)
  {
    if(!e)
      continue;
    balances[e.paidBy] = (balances[e.paidBy] ?? 0) + e.amount;
    for(const [k, v] of Object.entries(e.owed))
      balances[k] = (balances[k] ?? 0) - v;
  }
  return balances;
}

/**
 * Suggests a small set of payments that settles all balances: repeatedly the biggest debtor pays the biggest creditor.
 * This needs at most (people - 1) transfers.
 */
export function suggestTransfers(balances: Balances): Transfer[]
{
  const creditors = Object.entries(balances).filter(([, v]) => v > 0).map(([k, v]) => ({ k, v }));
  const debtors = Object.entries(balances).filter(([, v]) => v < 0).map(([k, v]) => ({ k, v: -v }));
  const order = (a: { k: string, v: number }, b: { k: string, v: number }) => (b.v - a.v) || (a.k < b.k ? -1 : 1);
  const transfers: Transfer[] = [];
  while(creditors.length > 0 && debtors.length > 0)
  {
    creditors.sort(order);
    debtors.sort(order);
    const c = creditors[0];
    const d = debtors[0];
    const amount = Math.min(c.v, d.v);
    transfers.push({ from: d.k, to: c.k, amount });
    c.v -= amount;
    d.v -= amount;
    if(c.v == 0)
      creditors.shift();
    if(d.v == 0)
      debtors.shift();
  }
  return transfers;
}
