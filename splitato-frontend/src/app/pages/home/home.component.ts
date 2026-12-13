import { Component, OnDestroy, OnInit } from '@angular/core';
import { FormControl, Validators } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { debounceTime, firstValueFrom } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { PureCallPipe } from 'src/app/pipes/pureCall.pipe';
import { UtilityService } from 'src/app/services/utility.service';
import { DecryptedExpenseGroup } from 'src/app/types';
import { EntryState, IExpenseGroup } from 'src/app/types.api';
import { createKey, DisposableCollection, download, encrypt, exportKey, importKey } from 'src/app/utils';
import { decryptGroup } from 'src/app/utils/utils.group';
import { computeBalances, formatAmount } from 'src/app/utils/splits';
import { CreateGroupDialogComponent, CreateGroupDialogResult } from 'src/app/components/create-group-dialog/create-group-dialog.component';
import { GroupComponentQP } from '../group/group.component';
import { FileInputChangedEvent, FileInputDirective } from "src/app/directives/file-input.directive";
import { LOCALE } from 'src/app/constants';

type GroupRow = {
  group: DecryptedExpenseGroup;
  members: number;
  /** My balance in cents, null if I am not a member (yet). */
  balance: number | null;
};

@Component({
  selector: 'app-home',
  imports: [
    RouterModule,
    MaterialModule,
    PureCallPipe,
    FileInputDirective
],
  templateUrl: './home.component.html',
  styleUrl: './home.component.sass',
})
export class HomeComponent implements OnInit, OnDestroy
{ 
  goToCtrl = new FormControl<string>("", Validators.required);
  disp = new DisposableCollection();
  rows: GroupRow[] = null;
  
  constructor(
    public util: UtilityService
  )
  {
  }
  
  ngOnInit()
  {
    this.util.layout.resetTitle();
    this.util.sw.bus.get("groupUpdate")
      .pipe(debounceTime(100))
      .subscribe(async e => {
        await this.updateGroups();
      })
      .addTo(this.disp);
    this.util.sw.bus.get("groupPushed")
      .subscribe(async e => {
        // getGroup would only return the copy stored on this device, so pull the changes from the server
        try { await this.util.api.syncGroup(e.groupKey); } catch { }
        await this.updateGroups();
      })
      .addTo(this.disp);
    this.updateGroups();
  }
  
  ngOnDestroy(): void
  {
    this.disp.dispose();
  }
  
  async updateGroups()
  {
    let groups = await this.util.storage.getGroups();
    let rows = await Promise.all(
      groups.map(async (g): Promise<GroupRow> => {
        try
        {
          let d = await decryptGroup(g, await this.util.storage.getKeyOrThrow(g.key));
          let members = d.members.filter(m => m.state == EntryState.Active);
          let me = await this.util.storage.getMe(g.key);
          let balance: number = null;
          if(me && d.members.some(m => m.key == me))
          {
            let balances = computeBalances(
              d.expenses.filter(e => e.state == EntryState.Active).map(e => e.details),
              d.members.map(m => m.key)
            );
            balance = balances[me] ?? 0;
          }
          return { group: d, members: members.length, balance };
        }
        catch(err)
        {
          return {
            group: { ...(g as any), name: "[UNABLE TO DECRYPT]", currency: "", members: [], expenses: [], isEncrypted: false },
            members: 0,
            balance: null
          };
        }
      })
    );
    this.rows = rows.sort((a,b) => new Date(b.group.lastModified).getTime() - new Date(a.group.lastModified).getTime());
  }
  
  balanceText = (row: GroupRow) => {
    if(row.balance == null)
      return "";
    if(row.balance == 0)
      return "settled up";
    return row.balance > 0
      ? `you are owed ${formatAmount(row.balance, row.group.currency, LOCALE)}`
      : `you owe ${formatAmount(row.balance, row.group.currency, LOCALE)}`;
  };
  
  getLink = (row: GroupRow) => `/group/${row.group.key}`;
  
  async createGroup()
  {
    const dialog = this.util.dialog.openDialog(CreateGroupDialogComponent, { name: "", currency: "€", userName: "" });
    const input = await firstValueFrom(dialog.afterClosed()) as CreateGroupDialogResult | null;
    const user = input?.userName?.trim();
    if(!input?.name || !user)
      return;
    let masterKey = await createKey();
    let groupEncryptionKey = await createKey();
    let encryptedKey = await encrypt(
      masterKey,
      await exportKey(groupEncryptionKey)
    );
    let now = new Date().toISOString();
    let me = this.util.newGuid();
    let group: DecryptedExpenseGroup = {
      name: input.name,
      currency: input.currency?.trim() ?? "",
      key: this.util.newGuid(),
      encryptedKey,
      createdBy: me,
      created: now,
      lastModified: now,
      lastModifiedBy: me,
      members: [
        { key: me, name: user, state: EntryState.Active, createdAt: now, lastModified: now }
      ],
      expenses: [],
      isEncrypted: false,
    };
    await this.util.storage.saveKey(group.key, masterKey);
    await this.util.storage.setMe(group.key, me);
    
    let res = await this.util.api.saveGroup(group.key, {
      new: group,
      old: null
    });
    if(!res)
      return;
    this.util.router.navigate(["/group", res.key], {
      queryParams: {
        showData: true
      } satisfies GroupComponentQP
    });
  }
  
  async goToGroup()
  {
    let id = this.goToCtrl.value?.trim();
    if(!id)
      return;
    // Accept a full share link as well as a bare ID
    let link = id.match(/\/group\/([0-9a-f-]{36})(?:#key=(.+))?$/i);
    if(link)
    {
      id = link[1];
      if(link[2])
        await this.util.storage.saveKey(id, await importKey(link[2]));
    }
    let group = await this.util.api.getGroup(id);
    if(!group)
    {
      this.goToCtrl.setErrors({ invalid: true });
      return;
    }
    this.goToCtrl.setErrors(null);
    this.util.router.navigate(["/group", group.key]);
  }
  
  async exportGroups()
  {
    await this.updateGroups();
    let json = JSON.stringify(this.rows.map(r => ({
      ...r.group,
      expenses: r.group.expenses.map(e => ({ ...e, data: undefined, encryptedData: undefined }))
    })), null, 3);
    await download(`splitato-backup-${new Date().toISOString()}.json`, json, "application/json");
  }
  
  async exportMasterKeys()
  {
    let keys = await this.util.storage.db.keys.toArray();
    let obj: Record<string, string> = {};
    for(let k of keys)
    {
      let exported = await exportKey(k.key);
      obj[k.id] = exported;
    }
    let json = JSON.stringify(obj, null, 3);
    await download(`splitato-master-keys-${new Date().toISOString()}.json`, json, "application/json");
  }
  
  async importMasterKeys(ev: FileInputChangedEvent)
  {
    try
    {
      let file = ev.files[0];
      let text = await file.text();
      let obj: Record<string, string> = JSON.parse(text);
      if(!obj || typeof obj !== "object" || Object.values(obj).some(v => typeof v !== "string"))
      {
        this.util.info.showMessage(
          "error",
          "Invalid master key file.",
          "The selected file has an invalid format and cannot be imported."
        );
        return;
      }
      
      for(let id of Object.keys(obj))
      {
        let existing = await this.util.storage.getKey(id);
        if(existing) //prevent override
          continue;
          
        let key = await importKey(obj[id]);
        await this.util.storage.saveKey(id, key);
        await this.util.api.getGroup(id);
      } 
      
      await this.updateGroups();
      this.util.info.showMessage(
        "success",
        "Master keys imported.",
        "The master keys have been successfully imported."
      );
    }
    finally
    {
      ev.target.value = "";
    }
  }
  
}
