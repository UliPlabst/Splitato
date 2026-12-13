import { IExpense, IExpenseGroup, IMember } from "./types.api";

export type SplitType = "equal" | "exact" | "percent" | "shares";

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
