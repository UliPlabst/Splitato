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
