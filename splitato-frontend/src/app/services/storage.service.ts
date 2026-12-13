import { Injectable } from "@angular/core";
import { SplitatoDb } from "src/global/db";

@Injectable({
  providedIn: "root"
})
export class StorageService
{
  db = new SplitatoDb();
  
  constructor()
  {
    
  }
  
  async getGroups()
  {
    let entries = await this.db.groups.toArray();
    return entries.map(e => e.new ?? e.old);
  }
  
  /** Removes the group from this device ("my groups"). The group is not deleted on the server and the group key is kept. */
  async removeGroup(id: string)
  {
    await this.db.groups.delete(id);
  }
  
  async getKey(id: string): Promise<CryptoKey>
  {
    let record = await this.db.keys.get(id);
    return record?.key;
  }
  
  async getKeyOrThrow(id: string): Promise<CryptoKey>
  {
    let key = await this.getKey(id);
    if(!key)
      throw new Error("No encryption key found for group.");
    return key;
  }
  
  async saveKey(id: string, key: CryptoKey)
  {
    return this.db.keys.put({ id, key });
  }
  
  async setKeyValue(key: string, value: any)
  {
    await this.db.keyValues.put({ key, value });
  }
  
  async getKeyValue<T = any>(key: string): Promise<T>
  {
    let kv = await this.db.keyValues.get(key);
    return kv?.value;
  }

  /** The key of the member that this device's user is in the group. */
  async getMe(groupKey: string): Promise<string | null>
  {
    return (await this.getKeyValue<string>(`me-${groupKey}`)) ?? null;
  }
  
  async setMe(groupKey: string, memberKey: string)
  {
    await this.setKeyValue(`me-${groupKey}`, memberKey);
  }
}
