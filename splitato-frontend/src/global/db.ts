import Dexie, { Table } from "dexie";
import { IExpenseGroup } from "../app/types.api";

export type IServiceWorkerOptions = {
  autoSaveEnabled: boolean;
}

export type GroupEntry = {
  new: IExpenseGroup;
  old: IExpenseGroup;
  id: string;
  pending: Date;
}

export class SplitatoDb extends Dexie
{
  groups: Table<GroupEntry, string>;
  keyValues: Table<{ key: string, value: any }, string>;
  keys: Table<{ id: string, key: CryptoKey }, string>
  
  constructor()
  {
    super("SplitatoDB");
    this.version(1)
      .stores({
        groups: "++id, value",
        keyValues: "key, value",
        keys: "id, key"
      });
    this.groups = this.table("groups");
    this.keyValues = this.table("keyValues");
    this.keys = this.table("keys");
  }
  
  setSwOptions(options: IServiceWorkerOptions)
  {
    return this.keyValues.put({ key: "swOptions", value: options });
  }
  
  getSwOptions(): Promise<IServiceWorkerOptions>
  {
    return this.keyValues.get("swOptions").then((v) => {
      if(!v)
        return { autoSaveEnabled: true };
      return v.value;
    });
  }
}
