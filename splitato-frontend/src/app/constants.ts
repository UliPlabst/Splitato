import { detectLocaleFromTimezone } from "./utils/locale";

export const EMAIL = "up@rmp.softare";
export const LOCALE = detectLocaleFromTimezone();



export const CURRENCIES: { symbol: string; name: string }[] = [
  { symbol: "€", name: "Euro" },
  { symbol: "$", name: "US Dollar" },
  { symbol: "£", name: "Pound Sterling" },
  { symbol: "CHF", name: "Swiss Franc" },
  { symbol: "¥", name: "Yen / Yuan" },
  { symbol: "kr", name: "Krona / Krone" },
  { symbol: "zł", name: "Złoty" },
  { symbol: "Kč", name: "Czech Koruna" },
  { symbol: "Ft", name: "Forint" },
  { symbol: "lei", name: "Leu" },
  { symbol: "₺", name: "Turkish Lira" },
  { symbol: "₹", name: "Indian Rupee" },
  { symbol: "R$", name: "Brazilian Real" },
  { symbol: "C$", name: "Canadian Dollar" },
  { symbol: "A$", name: "Australian Dollar" },
];

/** Returns the currency list, including `current` if it is a custom value not in the list. */
export function currencyOptions(current?: string | null): string[] {
  const list = CURRENCIES.map(c => c.symbol);
  return current && !list.includes(current) ? [current, ...list] : list;
}
