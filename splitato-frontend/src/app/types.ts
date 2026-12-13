import { IExpense, IExpenseGroup, IMember } from "./types.api";

export type SplitType = "equal" | "exact" | "percent" | "shares";
export type RepeatInterval = "weekly" | "monthly" | "yearly";

/**
 * The content of an expense. This is what gets encrypted as one blob, the server never sees any of it.
 * All amounts are integer cents.
 */
export interface ExpenseData
{
  /** A payment is money handed from `paidBy` to the one member in `owed` (settling up). */
  kind: "expense" | "payment";
  description: string;
  amount: number;
  /** yyyy-mm-dd */
  date: string;
  /** Member key of the one who paid. */
  paidBy: string;
  splitType: SplitType;
  /**
   * The input of the split per member key, interpreted by splitType:
   * equal: 1 if the member takes part, shares: the number of shares,
   * percent: the percentage, exact: the amount in cents.
   */
  split: Record<string, number>;
  /** The result of the split in cents per member key. Always sums up to `amount`. */
  owed: Record<string, number>;
  /**
   * Set on the first expense of a series: new copies are created on every interval after `date`.
   * Copies are created by the clients (the server cannot read the data) and only follow the values at creation time.
   */
  repeat?: RepeatInterval;
  /**
   * Copies are only created for dates after this one (yyyy-mm-dd). Set when the repetition of an existing expense is
   * changed or switched on again, so the new interval does not fill in the past.
   */
  repeatAfter?: string;
  /** Set on copies created from a repeating expense: the key of that expense. */
  repeatOf?: string;
}

export interface DecryptedExpenseGroup extends IExpenseGroup
{
  encryptedName?: string;
  encryptedCurrency?: string;
  encryptedCreatedBy?: string;
  encryptedLastModifiedBy?: string;
  isEncrypted: false;
  members: DecryptedMember[];
  expenses: DecryptedExpense[];
}

export interface DecryptedMember extends IMember
{
  encryptedName?: string;
}

export interface DecryptedExpense extends IExpense
{
  /** The decrypted JSON, used to detect changes. */
  dataJson?: string;
  /** Parsed `data`, null if it could not be read. */
  details: ExpenseData | null;
  encryptedData?: string;
  encryptedCreatedBy?: string;
  encryptedLastModifiedBy?: string;
  encryptedDeletedBy?: string;
}

export interface EncryptedExpenseGroup extends IExpenseGroup
{
  isEncrypted: true;
}

export type MaybeDecryptedGroup = DecryptedExpenseGroup | EncryptedExpenseGroup;

export function isDecryptedGroup(group: MaybeDecryptedGroup): group is DecryptedExpenseGroup
{
  return group != null && (group as DecryptedExpenseGroup).isEncrypted === false;
}
