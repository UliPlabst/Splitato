import { DecryptedExpense, ExpenseData, RepeatInterval } from "../types";
import { EntryState } from "../types.api";
import { decrypt } from "../utils";

export const REPEAT_OPTIONS: { value: RepeatInterval | "", label: string }[] = [
  { value: "", label: "Does not repeat" },
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
  { value: "yearly", label: "Every year" },
];

/** Safety nets against runaway generation, e.g. a template dated far in the past. */
const MAX_CREATED_PER_RUN = 400;
const MAX_STEPS = 5000;

function parseDate(s: string)
{
  const [y, m, d] = s.split("-").map(Number);
  return { y, m: m - 1, d };
}

function fmt(y: number, m: number, d: number)
{
  return `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** The n-th occurrence (n = 0 is the start date). Days past the end of a month are clamped, e.g. Jan 31 -> Feb 28. */
export function occurrence(start: string, interval: RepeatInterval, n: number): string
{
  const s = parseDate(start);
  if(interval == "weekly")
  {
    const dt = new Date(Date.UTC(s.y, s.m, s.d + 7 * n));
    return fmt(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
  }
  const months = interval == "monthly" ? n : 12 * n;
  const total = s.m + months;
  const y = s.y + Math.floor(total / 12);
  const m = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return fmt(y, m, Math.min(s.d, last));
}

/**
 * The period a date falls in: its week (Monday to Sunday), month or year.
 * A series has at most one copy per period, so moving the start date within a period does not create copies again.
 */
export function periodOf(date: string, interval: RepeatInterval): string
{
  const s = parseDate(date);
  switch(interval)
  {
    case "weekly":
      // Day 0 (1970-01-01) is a Thursday, +3 makes the weeks start on Monday
      return `W${Math.floor((Date.UTC(s.y, s.m, s.d) / 86400000 + 3) / 7)}`;
    case "monthly":
      return `M${fmt(s.y, s.m, 1).slice(0, 7)}`;
    case "yearly":
      return `Y${s.y}`;
  }
}

export function todayStr(): string
{
  const n = new Date();
  return fmt(n.getFullYear(), n.getMonth(), n.getDate());
}

/**
 * The secret used to derive the keys of copies, derived from the group key. Every member has it, the server does not,
 * so it cannot tell from the keys which expenses are copies of which or when they are due.
 */
export async function createRepeatSecret(masterKey: CryptoKey, encryptedGroupKey: string): Promise<CryptoKey>
{
  const groupKey = await decrypt(masterKey, encryptedGroupKey);
  const raw = Uint8Array.from(atob(groupKey), c => c.charCodeAt(0));
  const base = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("splitato/repeat-copy-key") },
    base,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"]
  );
}

/** Deterministic GUID from the template and the period, so every device creates the same key for the same copy. */
export async function copyKey(secret: CryptoKey, templateKey: string, period: string): Promise<string>
{
  const mac = await crypto.subtle.sign("HMAC", secret, new TextEncoder().encode(`${templateKey}|${period}`));
  const b = new Uint8Array(mac).slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50; // version 5 style
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Creates the copies of repeating expenses that are due (up to and including today) and not yet in the group.
 * A copy that exists, even if deleted, is never created again. Returns the number of created expenses.
 *
 * Copies are marked `addOnly`: another device may already have created the same copy and someone may have changed or
 * deleted it since. The server then keeps its version instead of taking this fresh copy.
 */
export async function generateDueRepeats(
  expenses: DecryptedExpense[],
  me: string | null,
  secret: CryptoKey,
  today = todayStr()
): Promise<number>
{
  const existing = new Set(expenses.map(e => e.key));
  const created: DecryptedExpense[] = [];
  templates:
  for(const t of [...expenses])
  {
    const d = t.details;
    if(t.state != EntryState.Active || !d?.repeat || d.kind != "expense" || !d.date)
      continue;
    const interval = d.repeat;
    const after = d.repeatAfter && d.repeatAfter > d.date ? d.repeatAfter : d.date;
    for(let n = 1; n <= MAX_STEPS; n++)
    {
      const date = occurrence(d.date, interval, n);
      if(date > today)
        break;
      if(date <= after)
        continue;
      const key = await copyKey(secret, t.key, periodOf(date, interval));
      if(existing.has(key))
        continue;
      existing.add(key);
      const details: ExpenseData = { ...structuredClone(d), date, repeatOf: t.key };
      delete details.repeat;
      delete details.repeatAfter;
      const now = new Date().toISOString();
      created.push({
        key,
        data: null,
        dataJson: JSON.stringify(details),
        details,
        state: EntryState.Active,
        createdAt: now,
        createdBy: me,
        lastModified: now,
        lastModifiedBy: me,
        deletedAt: null,
        deletedBy: null,
        addOnly: true,
      });
      if(created.length >= MAX_CREATED_PER_RUN)
        break templates;
    }
  }
  // Another run may have added some of them while this one was waiting
  const present = new Set(expenses.map(e => e.key));
  const fresh = created.filter(e => !present.has(e.key));
  expenses.push(...fresh);
  return fresh.length;
}
