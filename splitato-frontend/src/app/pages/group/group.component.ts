import { CommonModule } from '@angular/common';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { Component, OnDestroy, OnInit, TemplateRef, ViewChild, AfterViewInit } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { debounceTime, distinctUntilChanged, filter, firstValueFrom, fromEvent, map, Subject } from 'rxjs';
import { ButtonProgressWrapperComponent } from "src/app/components/button-progress-wrapper/button-progress-wrapper.component";
import { ExpenseDialogComponent, ExpenseDialogResult, IExpenseDialogData } from 'src/app/components/expense-dialog/expense-dialog.component';
import { AddMemberDialogComponent, AddMemberDialogResult } from 'src/app/components/add-member-dialog/add-member-dialog.component';
import { RenameMemberDialogComponent, RenameMemberDialogResult } from 'src/app/components/rename-member-dialog/rename-member-dialog.component';
import { PickMemberDialogComponent, PickMemberResult } from 'src/app/components/pick-member-dialog/pick-member-dialog.component';
import { QrCodeDialogComponent } from 'src/app/components/qrcode-dialog/qrcode-dialog.component';
import { currencyOptions, LOCALE } from 'src/app/constants';
import { MaterialModule } from 'src/app/material.module';
import { IfNullPipe } from 'src/app/pipes/ifNull.pipe';
import { PureCallPipe } from 'src/app/pipes/pureCall.pipe';
import { UtilityService } from 'src/app/services/utility.service';
import { DecryptedExpense, DecryptedExpenseGroup, DecryptedMember, ExpenseData, isDecryptedGroup } from 'src/app/types';
import { EntryState } from 'src/app/types.api';
import { DisposableCollection, exportKey, importKey } from 'src/app/utils';
import { computeBalances, formatAmount, suggestTransfers, Transfer } from 'src/app/utils/splits';
import { createRepeatSecret, generateDueRepeats, todayStr } from 'src/app/utils/repeat';
import { createShareUrl, rebaseLocalEdits } from 'src/app/utils/utils.group';

export type GroupComponentQP = {
  showData?: boolean;
}


type ExpenseRow = {
  expense: DecryptedExpense;
  data: ExpenseData;
};

@Component({
  selector: 'app-group',
  imports: [
    MaterialModule,
    PureCallPipe,
    CommonModule,
    ButtonProgressWrapperComponent,
    IfNullPipe,
    MatSlideToggleModule
  ],
  templateUrl: './group.component.html',
  styleUrl: './group.component.sass'
})
export class GroupComponent implements OnInit, OnDestroy, AfterViewInit
{ 
  EntryState = EntryState;
  private _disp = new DisposableCollection();
  
  form = new FormGroup({
    name: new FormControl<string>(""),
    currency: new FormControl<string>(""),
  });
  groupDisp = new DisposableCollection();
  group: DecryptedExpenseGroup = null;
  oldState: DecryptedExpenseGroup = null;
  private _dirty = false;
  notify = true;
  balancesOpen = false;
  
  /** The key of the member the user of this device is. */
  me: string = null;
  get meName() { return this.members.find(m => m.key == this.me)?.name ?? ""; }
  
  // Derived from the group by refresh()
  members: DecryptedMember[] = [];
  expenses: ExpenseRow[] = [];
  deletedExpenses: ExpenseRow[] = [];
  balances: Record<string, number> = {};
  transfers: Transfer[] = [];
  
  private _changed = new Subject<void>();
  /** Counts local edits, to notice edits made while a save is in flight. */
  private _editVersion = 0;
  private _saveQueue: Promise<void> = Promise.resolve();

  busy: "saving"|null = null;
  @ViewChild('groupDataTpl', { static: true }) groupDataTpl: TemplateRef<any>;
  
  constructor(
    public util: UtilityService,
    private _route: ActivatedRoute,
  )
  {
    
  }
  
  ngAfterViewInit()
  {
    this.util.layout.setSidebarTemplate(this.groupDataTpl).addTo(this._disp);
  }
  
  async ngOnInit()
  {
    this.util.layout.set({ showFooter: false}).addTo(this._disp);
    
    // Keep the toggle in sync when notifications are switched on for all groups from the menu
    this.util.push.mutedChanged$
      .subscribe(async () => {
        if(this.group)
          this.notify = !(await this.util.push.isGroupMuted(this.group.key));
      })
      .addTo(this._disp);
    
    this.util.layout.setButtons([
      {
        icon: "share",
        invoke: async () => {
          let url = await createShareUrl(this.group, { storage: this.util.storage });
          this.util.dialog.openDialog(QrCodeDialogComponent, {
            title: `Invite to ${this.group.name}`,
            content: url,
            buttons: [
              {
                label: "Share",
                icon: "share",
                color: "primary",
                invoke: async (ev: MouseEvent) => {
                  console.log("Share url:", url);
                  try
                  {
                    await navigator.share({
                      title: `Group ${this.group.name}`,
                      text: `Join my group on Splitato`,
                      url: url
                    });
                  }
                  catch(e)
                  {
                    // navigator.share is unavailable (or the user dismissed the share sheet)
                    console.warn("Sharing failed or is not available", e);
                  }
                }
              }
            ]
          });
        }
      }
    ]).addTo(this._disp);
    
    this.util.registerBeforeUnloadHandler(async ev => {
      if(this._dirty)
      {
        let dto = await this.getSaveDTO();
        this.util.api.saveGroup(this.group.key, dto, true, true);
      }
    }).addTo(this._disp);
    
    this._route.paramMap
      .pipe(
        map(e => e.get("id")),
        distinctUntilChanged()
      )
      .subscribe(async (id) => {
        let rmKey = false;
        let fragment = await firstValueFrom(this._route.fragment);
        if(fragment?.startsWith("key="))
        {
          let keyStr = fragment.substring(4);
          let key = await importKey(keyStr);
          await this.util.storage.saveKey(id, key);
          rmKey = true;
        }
        
        if(id == null)
        {
          this.util.router.navigate([".."]);
          return;
        }
        let group = await this.util.api.getGroup(id);
        if(!group || !isDecryptedGroup(group))
        {
          this.util.router.navigate([".."]);
          return;
        }
        this.setGroup(group);
        await this.ensureMe();
        this.addDueRepeats();
        this.notify = !(await this.util.push.isGroupMuted(group.key));
        this.util.push.ack(group.key);
        // The group is read from this device, so pull changes made by others in the background
        this.save(true).catch(err => console.warn("Initial sync failed", err));
        if(rmKey)
          this.util.router.navigate([], { fragment: null, replaceUrl: true });
      });
      
    this._route.queryParams
      .subscribe((e: GroupComponentQP) => {
        let changed = false;
        let res: any = { ...e };
        if(e.showData)
        {
          this.util.layout.openSidebar();
          delete res.showData;
          changed = true;
        }
        
        if(changed)
          this.util.router.navigate([], { queryParams: res, replaceUrl: true });
      })
      .addTo(this._disp);
      
    // Sync pending changes as soon as the app goes into the background
    fromEvent(document, "visibilitychange")
      .subscribe(() => {
        if(document.visibilityState == "hidden" && this._dirty && this.group)
          this.save(true).catch(err => console.warn("Background sync failed", err));
      })
      .addTo(this._disp);
      
    this.util.sw.bus.get("groupUpdate")
      .pipe(filter(e => e.group.key == this.group?.key))
      .subscribe(e => {
        this.setGroup(e.group);
      })
      .addTo(this._disp);
      
    // Somebody else changed this group: sync right away. Unsaved local edits are merged by the save.
    this.util.sw.bus.get("groupPushed")
      .pipe(filter(e => e.groupKey == this.group?.key))
      .subscribe(async () => {
        try
        {
          // A save merges unsaved local edits with the server's version and returns the merged group.
          // (Reading the group only returns the local copy, so it would never show the changes.)
          await this.save(true);
          if(document.visibilityState == "visible")
            this.util.push.ack(this.group.key);
        }
        catch(err)
        {
          console.warn("Sync after notification failed", err);
        }
      })
      .addTo(this._disp);
      
    this._changed
      .subscribe(e => {
        this._dirty = true;
        this._editVersion++;
      })
      .addTo(this._disp);
      
    this._changed
      .pipe(debounceTime(5000))
      .subscribe(async e => {
        await this.save(false);
      })
      .addTo(this._disp);
  }
  
  async ngOnDestroy()
  {
    this._changed.complete();
    this._disp.dispose();
    this.groupDisp.dispose();
    if(this._dirty)
      this.save(true);
  }
  
  /** Shows `group`. `base` is the last version known to be saved, the next save sends the changes made since. */
  setGroup(group: DecryptedExpenseGroup, base: DecryptedExpenseGroup = group)
  {
    if(!group)
      return;
    this.groupDisp.dispose();

    this.util.layout.setTitle(group.name || "Untitled");

    this.group = group;
    this.oldState = structuredClone(base);
    
    this.form.patchValue(group, { emitEvent: false });
    this.form.valueChanges
      .subscribe(e => {
        this.group.name = e.name;
        this.group.currency = e.currency;
        this.util.layout.setTitle(e.name || "Untitled");
        this.refresh();
        this._changed.next();
      })
      .addTo(this.groupDisp);
    this.refresh();
    this.addDueRepeats();
  }
  
  private _repeatSecret: { groupKey: string, encryptedKey: string, secret: Promise<CryptoKey | null> } = null;

  /** The secret the keys of copies are derived from, see createRepeatSecret. Null if the key of the group is not on this device. */
  private repeatSecret(g: DecryptedExpenseGroup): Promise<CryptoKey | null>
  {
    const cached = this._repeatSecret;
    if(cached?.groupKey == g.key && cached.encryptedKey == g.encryptedKey)
      return cached.secret;
    const secret = this.util.storage.getKey(g.key)
      .then(master => master ? createRepeatSecret(master, g.encryptedKey) : null)
      .catch(err => {
        console.warn("Could not derive the key for repeating expenses", err);
        return null;
      });
    this._repeatSecret = { groupKey: g.key, encryptedKey: g.encryptedKey, secret };
    return secret;
  }

  /** Creates the due copies of repeating expenses. Creating them again on another device yields the same keys, so they merge. */
  private async addDueRepeats()
  {
    const g = this.group;
    if(!g || !this.me)
      return; // The creator is recorded on the expense, so wait until it is known
    const secret = await this.repeatSecret(g);
    if(!secret || this.group !== g)
      return;
    const n = await generateDueRepeats(g.expenses, this.me, secret);
    if(n > 0 && this.group === g)
    {
      this.refresh();
      this._changed.next();
    }
  }

  /** A change by the user: from now on this device's version of the expense counts, even if it is a generated copy. */
  private touch(expense: DecryptedExpense)
  {
    delete expense.addOnly;
    expense.lastModified = new Date().toISOString();
    expense.lastModifiedBy = this.me;
  }
  
  /** Recomputes everything that is derived from the group. */
  refresh()
  {
    const g = this.group;
    this.members = g.members.filter(m => m.state == EntryState.Active);
    
    const rows = g.expenses.map(expense => ({ expense, data: expense.details }));
    const byDate = (a: ExpenseRow, b: ExpenseRow) =>
      (b.data?.date ?? "").localeCompare(a.data?.date ?? "")
      || b.expense.createdAt.localeCompare(a.expense.createdAt);
    this.expenses = rows.filter(r => r.expense.state == EntryState.Active).sort(byDate);
    this.deletedExpenses = rows.filter(r => r.expense.state == EntryState.Deleted).sort(byDate);
    
    // Expenses dated in the future only count once their date has come
    const today = todayStr();
    this.balances = computeBalances(
      this.expenses.map(r => r.data).filter(d => !d?.date || d.date <= today),
      g.members.map(m => m.key)
    );
    this.transfers = suggestTransfers(this.balances);
  }
  
  // ---- display helpers ----
  
  get currencyList()
  {
    return currencyOptions(this.form.controls.currency.value);
  }

  get currency()
  {
    return this.group?.currency ?? "";
  }
  
  money = (cents: number) => formatAmount(cents, this.currency, LOCALE);
  
  name = (key: string) => {
    const m = this.group.members.find(e => e.key == key);
    return m ? (key == this.me ? `${m.name} (you)` : m.name) : "?";
  };
  
  /** What the current user paid/owes for an expense, e.g. "you lent 10.00". */
  myShare = (row: ExpenseRow) => {
    const d = row.data;
    if(!d || !this.me)
      return null;
    const owed = d.owed[this.me] ?? 0;
    if(d.kind == "payment")
    {
      if(d.paidBy == this.me)
        return { text: "you paid", cents: d.amount, positive: true };
      return owed > 0 ? { text: "you received", cents: owed, positive: false } : null;
    }
    if(d.paidBy == this.me)
    {
      const lent = d.amount - owed;
      return lent > 0 ? { text: "you lent", cents: lent, positive: true } : { text: "not involved", cents: 0, positive: null as boolean };
    }
    return owed > 0 ? { text: "you borrowed", cents: owed, positive: false } : null;
  };
  
  rowTitle = (row: ExpenseRow) => {
    const d = row.data;
    if(!d)
      return "[unreadable]";
    if(d.kind == "payment")
      return `${this.name(d.paidBy)} paid ${this.name(Object.keys(d.owed)[0])}`;
    return d.description;
  };
  
  rowSubtitle = (row: ExpenseRow) => {
    const d = row.data;
    if(!d)
      return "";
    const date = new Date(d.date + "T00:00:00").toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" });
    const upcoming = d.date > todayStr() ? " · upcoming" : "";
    if(d.kind == "payment")
      return date + upcoming;
    return `${this.name(d.paidBy)} paid ${this.money(d.amount)} · ${date}${upcoming}`;
  };
  
  balanceText = (cents: number) => cents == 0 ? "settled up" : cents > 0 ? `is owed ${this.money(cents)}` : `owes ${this.money(-cents)}`;
  
  get myBalance()
  {
    return this.me ? (this.balances[this.me] ?? 0) : null;
  }
  
  // ---- who am I ----
  
  async ensureMe()
  {
    const g = this.group;
    let me = await this.util.storage.getMe(g.key);
    if(me && this.members.some(m => m.key == me))
    {
      this.me = me;
      return;
    }
    await this.pickMe(true);
  }
  
  /** Lets the user choose who they are in this group. */
  async pickMe(required = false)
  {
    const dialog = this.util.dialog.openDialog(PickMemberDialogComponent, {
      members: this.members.map(m => ({ key: m.key, name: m.name }))
    }, { disableClose: required });
    const res = await firstValueFrom(dialog.afterClosed()) as PickMemberResult | null;
    if(!res)
      return;
    if("newName" in res)
    {
      const member = this.addMember(res.newName);
      await this.setMe(member.key);
    }
    else
      await this.setMe(res.key);
  }
  
  async setMe(memberKey: string)
  {
    this.me = memberKey;
    await this.util.storage.setMe(this.group.key, memberKey);
  }
  
  // ---- members ----
  
  addMember(name: string): DecryptedMember
  {
    const now = new Date().toISOString();
    const member: DecryptedMember = {
      key: this.util.newGuid(),
      name: name.trim(),
      state: EntryState.Active,
      createdAt: now,
      lastModified: now,
    };
    this.group.members.push(member);
    this.refresh();
    this._changed.next();
    return member;
  }
  
  async openAddMember()
  {
    const dialog = this.util.dialog.openDialog(AddMemberDialogComponent, null);
    const name = await firstValueFrom(dialog.afterClosed()) as AddMemberDialogResult;
    if(name)
      this.addMember(name);
  }
  
  async openRenameMember()
  {
    const dialog = this.util.dialog.openDialog(RenameMemberDialogComponent, {
      members: this.members.map(m => ({ key: m.key, name: m.name })),
      selected: this.me,
    });
    const res = await firstValueFrom(dialog.afterClosed()) as RenameMemberDialogResult;
    const member = res && this.members.find(m => m.key == res.key);
    if(!member || member.name == res.name)
      return;
    member.name = res.name;
    member.lastModified = new Date().toISOString();
    this.refresh();
    this._changed.next();
  }
  
  isReferenced = (member: DecryptedMember) =>
    this.group.expenses.some(e => e.details && (e.details.paidBy == member.key || (e.details.owed[member.key] ?? 0) > 0 || (e.details.split[member.key] ?? 0) > 0));
  
  removeMember(member: DecryptedMember)
  {
    if(this.isReferenced(member))
      return;
    member.state = EntryState.Deleted;
    member.lastModified = new Date().toISOString();
    this.refresh();
    this._changed.next();
  }
  
  // ---- expenses ----
  
  /** Members that can take part in the expense: active ones plus the ones that are already part of it. */
  private membersFor(data?: ExpenseData)
  {
    return this.group.members
      .filter(m => m.state == EntryState.Active
        || (data && (data.paidBy == m.key || (data.split[m.key] ?? 0) > 0)))
      .map(m => ({ key: m.key, name: m.name }));
  }
  
  async openExpense(row?: ExpenseRow, kind: "expense" | "payment" = "expense", prefill?: IExpenseDialogData["prefill"])
  {
    if(row && !row.data)
      return;
    if(this.members.length < 2 && !row)
    {
      this.util.info.showMessage("info", "Add at least one more person first.", "Open the menu to add people to the group.", 4000);
      this.util.layout.openSidebar();
      return;
    }
    const data: IExpenseDialogData = {
      kind: row ? row.data.kind : kind,
      members: this.membersFor(row?.data),
      currency: this.currency,
      expense: row?.data,
      me: this.me,
      prefill,
    };
    const dialog = this.util.dialog.openDialog(ExpenseDialogComponent, data, { autoFocus: false });
    const res = await firstValueFrom(dialog.afterClosed()) as ExpenseDialogResult | null;
    if(!res)
      return;
    if(res.action == "delete")
    {
      const conf = await this.util.dialog.confirm(
        "Delete expense",
        ["Are you sure you want to delete this expense? You can restore it later from the deleted expenses list."],
        "Delete",
        "Cancel"
      );
      if(!conf)
        return;
      this.deleteExpense(row);
      return;
    }
    if(row)
      this.updateExpense(row.expense, res.data);
    else
      this.createExpense(res.data);
  }
  
  recordPayment(t: Transfer)
  {
    return this.openExpense(null, "payment", { paidBy: t.from, to: t.to, amount: t.amount });
  }
  
  private createExpense(details: ExpenseData)
  {
    const user = this.me;
    const now = new Date().toISOString();
    const expense: DecryptedExpense = {
      key: this.util.newGuid(),
      data: null,
      dataJson: JSON.stringify(details),
      details,
      state: EntryState.Active,
      createdAt: now,
      createdBy: user,
      lastModified: now,
      lastModifiedBy: user,
      deletedAt: null,
      deletedBy: null,
    };
    this.group.expenses.push(expense);
    this.refresh();
    this._changed.next();
  }
  
  /** The group may have been replaced by a sync while a dialog was open: edit the current copy of the expense. */
  private currentExpense(expense: DecryptedExpense): DecryptedExpense
  {
    return this.group.expenses.find(e => e.key == expense.key) ?? expense;
  }

  private updateExpense(expense: DecryptedExpense, details: ExpenseData)
  {
    expense = this.currentExpense(expense);
    const prev = expense.details;
    if(details.repeat)
    {
      if(prev?.repeat == details.repeat)
      {
        if(prev.repeatAfter)
          details.repeatAfter = prev.repeatAfter;
      }
      else if(prev?.repeat || this.group.expenses.some(e => e.details?.repeatOf == expense.key))
      {
        // The interval changed or the repetition was switched on again: continue from today instead of filling in the past
        details.repeatAfter = todayStr();
      }
    }
    expense.details = details;
    expense.dataJson = JSON.stringify(details);
    this.touch(expense);
    this.refresh();
    this._changed.next();
  }
  
  deleteExpense(row: ExpenseRow)
  {
    const e = this.currentExpense(row.expense);
    const known = this.oldState.expenses.some(o => o.key == e.key);
    // A copy of a repeating expense is kept as deleted even if it was never saved: without it, the copy would be created again
    if(!known && !e.details?.repeatOf)
    {
      // Never saved, so there is nothing to delete on the server
      this.group.expenses = this.group.expenses.filter(x => x !== e);
    }
    else
    {
      e.state = EntryState.Deleted;
      e.deletedBy = this.me;
      this.touch(e);
      e.deletedAt = e.lastModified;
    }
    this.refresh();
    this._changed.next();
  }
  
  restoreExpense(row: ExpenseRow)
  {
    const e = this.currentExpense(row.expense);
    e.state = EntryState.Active;
    e.deletedAt = null;
    e.deletedBy = null;
    this.touch(e);
    this.refresh();
    this._changed.next();
  }
  
  // ---- saving & group actions ----
  
  async exportMasterKey()
  {
    let key = await this.util.storage.getKeyOrThrow(this.group.key);
    let masterKey = await exportKey(key);
    navigator.clipboard.writeText(masterKey);
    await this.util.storage.setKeyValue(`masterKeyExported-${this.group.key}`, true);
    this.util.info.showMessage("success", "Master key copied to clipboard.", null, 2000);
  }
  
  async getSaveDTO(): Promise<{ old: DecryptedExpenseGroup, new: DecryptedExpenseGroup }>
  {
    // Deep copies: the user may keep editing while the save is in flight
    return {
      new: structuredClone(this.group),
      old: structuredClone(this.oldState),
    };
  }

  /**
   * Saves run one after another: overlapping saves would send the same changes twice
   * and the response of one would overwrite the state the other one is based on.
   */
  save = (forceSave = true): Promise<void> => {
    const run = this._saveQueue.then(() => this.doSave(forceSave));
    this._saveQueue = run.catch(() => {});
    return run;
  }

  private async doSave(forceSave: boolean)
  {
    if(!this.group)
      return;
    const groupKey = this.group.key;
    const editVersion = this._editVersion;
    const sent = await this.getSaveDTO();
    console.log("[Group]", "Save", sent.new);
    let res = await this.util.api.saveGroup(groupKey, sent, forceSave);
    if(this.group?.key != groupKey)
      return; // Another group was opened in the meantime
    if(!res)
    {
      if(!(await this.util.storage.db.groups.get(groupKey)))
      {
        // The service worker drops the local copy when the server says the group was deleted
        // (the API service already showed the server's message)
        this._dirty = false;
        this.util.router.navigate([".."]);
        return;
      }
      // Keep the group dirty so the changes are retried and not lost
      this._dirty = true;
      this.util.info.showMessage("error", "Could not sync the group. Your changes are kept and will be synced later.", null, 4000);
      return;
    }
    if(this._editVersion == editVersion)
    {
      this._dirty = false;
      this.setGroup(res);
      return;
    }
    // The group was edited while the save was in flight: keep those edits on top of the saved version.
    // They stay unsaved (dirty) and go out with the next save.
    const merged = rebaseLocalEdits(sent.new, this.group, structuredClone(res), this.me);
    this.setGroup(merged, res);
  }
  
  async deleteGroup()
  {
    let conf = await this.util.dialog.confirm(
      "Delete Group",
      [
        "Are you sure you want to delete this group for everyone? Deletion is instant and permanent. This action cannot be undone."
      ],
      "Delete",
      "Cancel"
    );
    if(!conf)
      return;
    // Stays on the page if the deletion failed (the error is shown by the API service)
    const res = await this.util.api.deleteGroup(this.group.key);
    if(!res)
      return;
    this._dirty = false;
    this.util.router.navigate([".."]);
  }
  
  async setNotify(enabled: boolean)
  {
    this.notify = enabled;
    await this.util.push.setGroupMuted(this.group.key, !enabled);
  }
  
  /** Removes the group from "my groups" and unsubscribes from its notifications without deleting it. */
  async removeFromMyGroups()
  {
    let conf = await this.util.dialog.confirm(
      "Remove from my groups",
      [
        "Remove this group from your groups? The group is not deleted and others can still use it. You will stop receiving notifications for it on this device.",
        "You can add it again later by opening its link or ID."
      ],
      "Remove",
      "Cancel"
    );
    if(!conf)
      return;
    // Make sure the pending autosave does not add the group again
    this._dirty = false;
    await this.util.storage.removeGroup(this.group.key);
    this.util.push.syncGroups();
    this.util.router.navigate([".."]);
  }
}
