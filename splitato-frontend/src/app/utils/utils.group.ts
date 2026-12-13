import { firstValueFrom } from "rxjs";
import { InputMasterKeyDialogComponent } from "../components/input-master-key-dialog/input-master-key-dialog.component";
import { DialogService } from "../services/dialog.service";
import { StorageService } from "../services/storage.service";
import { DecryptedExpense, DecryptedExpenseGroup, DecryptedMember, EncryptedExpenseGroup, ExpenseData } from "../types";
import { EntryState, IExpense, IExpenseGroup, IMember } from "../types.api";
import { decrypt, encrypt, exportKey, importKey } from "../utils";

export async function createShareUrl(group: IExpenseGroup, context: {
  storage: StorageService
})
{
  let key = await context.storage.getKey(group.key);
  let exp = await exportKey(key);
  return `${location.origin}/group/${group.key}#key=${exp}`
}

export async function decryptGroupWithDialog(
  group: IExpenseGroup,
  context: {
    storage: StorageService,
    dialog: DialogService
  }
): Promise<DecryptedExpenseGroup>
{
  if(!group)
    return null;
  let id = group.key;
  let keyChanged = false;
  let key = await context.storage.getKey(id);
  if(key == null)
  {
    key = await promptForKey(context);
    keyChanged = true;
  }
  
  if(key == null)
    return null;
    
  while(true)
  {
    try
    {
      let decrypted = await decryptGroup(group, key);
      if(keyChanged)
        await context.storage.saveKey(id, key);
      return decrypted;
    }
    catch(err)
    {
      console.error(err, 'Failed to decrypt group');
      key = await promptForKey(context);
      keyChanged = true;
      if(key == null)
        return null;
    }
  }
}

async function promptForKey(context: { dialog: DialogService }): Promise<CryptoKey>
{
  let dialog = await context.dialog.openDialog(InputMasterKeyDialogComponent, {});
  let res = await firstValueFrom(dialog.afterClosed()) as string;
  res = res?.trim();
  if(String.isNullOrEmpty(res))
    return null;
  let key = await importKey(res);
  return key;
}

/** Re-encrypts only what changed compared to old, so unchanged values keep their ciphertext (needed for the three way merge). */
function encryptIfChanged(key: CryptoKey, value: string, oldValue: string, oldEncrypted: string): Promise<string>
{
  return value !== oldValue
    ? encrypt(key, value)
    : Promise.resolve(oldEncrypted);
}

export async function encryptGroup(group: DecryptedExpenseGroup, old: DecryptedExpenseGroup, key: CryptoKey): Promise<EncryptedExpenseGroup>
{
  if(!group)
    return null;
  let groupKeyStr = await decrypt(key, group.encryptedKey);
  let groupKey    = await importKey(groupKeyStr);
  
  let groupPromise = allObj({
    name: encryptIfChanged(groupKey, group.name, old?.name, old?.encryptedName),
    currency: encryptIfChanged(groupKey, group.currency, old?.currency, old?.encryptedCurrency),
    createdBy: encryptIfChanged(groupKey, group.createdBy, old?.createdBy, old?.encryptedCreatedBy),
    lastModifiedBy: encryptIfChanged(groupKey, group.lastModifiedBy, old?.lastModifiedBy, old?.encryptedLastModifiedBy),
  });
  
  let memberPromises = group.members.map(async (member): Promise<IMember> => {
    let oldMember = old?.members?.find(e => e.key == member.key);
    return {
      key: member.key,
      name: await encryptIfChanged(groupKey, member.name, oldMember?.name, oldMember?.encryptedName),
      state: member.state,
      createdAt: member.createdAt,
      lastModified: member.lastModified,
    };
  });
  
  let expensePromises = group.expenses.map(async (expense) => {
    let oldExpense = old?.expenses?.find(e => e.key == expense.key);
    return await encryptExpense(expense, oldExpense, groupKey);
  });
  
  let { groupData, members, expenses } = await allObj({
    groupData: groupPromise,
    members: Promise.all(memberPromises),
    expenses: Promise.all(expensePromises)
  });
  
  return {
    key: group.key,
    name: groupData.name,
    currency: groupData.currency,
    members,
    expenses,
    createdBy: groupData.createdBy,
    created: group.created,
    lastModified: group.lastModified,
    lastModifiedBy: groupData.lastModifiedBy,
    encryptedKey: group.encryptedKey,
    isEncrypted: true,
  };
}

async function encryptExpense(
  expense: DecryptedExpense,
  old: DecryptedExpense,
  key: CryptoKey
): Promise<IExpense>
{
  let partial = await allObj({
    data: encryptIfChanged(key, expense.dataJson, old?.dataJson, old?.encryptedData),
    createdBy: encryptIfChanged(key, expense.createdBy, old?.createdBy, old?.encryptedCreatedBy),
    lastModifiedBy: encryptIfChanged(key, expense.lastModifiedBy, old?.lastModifiedBy, old?.encryptedLastModifiedBy),
    deletedBy: encryptIfChanged(key, expense.deletedBy, old?.deletedBy, old?.encryptedDeletedBy),
  });
  
  return {
    key: expense.key,
    data: partial.data,
    state: expense.state,
    createdAt: expense.createdAt,
    createdBy: partial.createdBy,
    lastModified: expense.lastModified,
    lastModifiedBy: partial.lastModifiedBy,
    deletedAt: expense.deletedAt,
    deletedBy: partial.deletedBy,
    ...(expense.addOnly ? { addOnly: true } : {}),
  };
}

async function allObj<T extends Record<string, Promise<any>>>(promises: T): Promise<{ [prop in keyof T]: Awaited<T[prop]> }>
{
  let keys = Object.keys(promises) as (keyof T)[];
  let results = await Promise.all(Object.values(promises));
  return Object.fromEntries(keys.map((k,i) => [k, results[i]])) as any;
}

/**
 * Puts the edits made locally since `base` (the version that was sent to the server) on top of `remote` (the server's answer),
 * so that edits made while a save was in flight are not lost. Changes `remote` and returns it.
 */
export function rebaseLocalEdits(
  base: DecryptedExpenseGroup,
  local: DecryptedExpenseGroup,
  remote: DecryptedExpenseGroup,
  me: string | null
): DecryptedExpenseGroup
{
  if(local.name !== base.name)
    remote.name = local.name;
  if(local.currency !== base.currency)
    remote.currency = local.currency;

  for(const m of local.members)
  {
    const b = base.members.find(e => e.key == m.key);
    const r = remote.members.find(e => e.key == m.key);
    if(!r)
      remote.members.push(structuredClone(m));
    else if(b && (m.name !== b.name || m.state !== b.state))
      Object.assign(r, { name: m.name, state: m.state, lastModified: m.lastModified });
  }

  for(const e of local.expenses)
  {
    const b = base.expenses.find(x => x.key == e.key);
    const r = remote.expenses.find(x => x.key == e.key);
    if(!r)
      remote.expenses.push(structuredClone(e));
    else if(b && (e.dataJson !== b.dataJson || e.state !== b.state))
      Object.assign(r, structuredClone({
        data: e.data,
        dataJson: e.dataJson,
        details: e.details,
        state: e.state,
        deletedAt: e.deletedAt,
        deletedBy: e.deletedBy,
        lastModified: e.lastModified,
        lastModifiedBy: e.lastModifiedBy,
      }));
  }

  // An expense that was sent but then removed locally: it was new when it was removed, so it was dropped instead of
  // being flagged as deleted. The server has it now, so flag it.
  const now = new Date().toISOString();
  for(const b of base.expenses)
  {
    if(local.expenses.some(x => x.key == b.key))
      continue;
    const r = remote.expenses.find(x => x.key == b.key);
    if(r && r.state != EntryState.Deleted)
      Object.assign(r, { state: EntryState.Deleted, deletedAt: now, deletedBy: me, lastModified: now, lastModifiedBy: me });
  }
  return remote;
}

function parseExpenseData(json: string): ExpenseData | null
{
  try
  {
    let data = JSON.parse(json) as ExpenseData;
    return data && typeof data.amount == "number" ? data : null;
  }
  catch
  {
    return null;
  }
}

export async function decryptGroup(group: IExpenseGroup, key: CryptoKey): Promise<DecryptedExpenseGroup>
{
  if(!group)
    return null;
  let groupKeyStr = await decrypt(key, group.encryptedKey);
  let groupKey    = await importKey(groupKeyStr);
  
  let groupPromise = allObj({
    name: decrypt(groupKey, group.name),
    currency: decrypt(groupKey, group.currency),
    createdBy: decrypt(groupKey, group.createdBy),
    lastModifiedBy: decrypt(groupKey, group.lastModifiedBy),
  });
  
  let memberPromises = (group.members ?? []).map(async (m): Promise<DecryptedMember> => ({
    ...m,
    encryptedName: m.name,
    name: await decrypt(groupKey, m.name),
  }));
  
  let expensePromises = (group.expenses ?? []).map(async (e): Promise<DecryptedExpense> => {
    let r = await allObj({
      data: decrypt(groupKey, e.data),
      createdBy: decrypt(groupKey, e.createdBy),
      lastModifiedBy: decrypt(groupKey, e.lastModifiedBy),
      deletedBy: decrypt(groupKey, e.deletedBy),
    });
    return {
      ...e,
      encryptedData: e.data,
      data: r.data,
      dataJson: r.data,
      details: r.data ? parseExpenseData(r.data) : null,
      encryptedCreatedBy: e.createdBy,
      createdBy: r.createdBy,
      encryptedLastModifiedBy: e.lastModifiedBy,
      lastModifiedBy: r.lastModifiedBy,
      encryptedDeletedBy: e.deletedBy,
      deletedBy: r.deletedBy,
    };
  });
  
  let g = await groupPromise;
  let [members, expenses] = await Promise.all([Promise.all(memberPromises), Promise.all(expensePromises)]);
  return {
    ...group,
    encryptedName: group.name,
    name: g.name,
    encryptedCurrency: group.currency,
    currency: g.currency ?? "",
    encryptedCreatedBy: group.createdBy,
    createdBy: g.createdBy,
    encryptedLastModifiedBy: group.lastModifiedBy,
    lastModifiedBy: g.lastModifiedBy,
    members,
    expenses,
    isEncrypted: false
  };
}
