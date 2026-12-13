export interface IExpenseGroup {
  key: string;
  /** Encrypted on the wire. */
  name: string;
  /** Currency symbol, encrypted on the wire. */
  currency: string;
  createdBy: string;
  created: string;
  lastModified: string;
  lastModifiedBy: string;
  encryptedKey: string;
  members: IMember[];
  expenses: IExpense[];
}

export enum EntryState
{
  Active,
  Deleted
}

export interface IMember {
  key: string;
  /** Encrypted on the wire. */
  name: string;
  state: EntryState;
  createdAt: string;
  lastModified: string;
}

export interface IExpense {
  key: string;
  /** Encrypted JSON of ExpenseData on the wire. */
  data: string;
  state: EntryState;
  createdAt: string;
  createdBy: string;
  lastModified: string;
  lastModifiedBy: string;
  deletedAt: string;
  deletedBy: string;
  /**
   * Only sent to the server, never stored: add the expense only if it does not exist yet, otherwise keep the server's version.
   * Set on generated copies of repeating expenses until the server has them or the user changes them.
   */
  addOnly?: boolean;
}

export interface IApiError
{
  code: ErrorCode;
  message: string;
}

export enum ErrorCode
{
  NotFound,
  NoUser,
  BadRequest,
  GenericNotAllowed,
  Offline,
  GenericError,
  /** The group was deleted on the server. */
  GroupDeleted,
  ServerError = 500
}

export interface ISaveGroupDTO
{
  new: IExpenseGroup;
  old?: IExpenseGroup;
}
