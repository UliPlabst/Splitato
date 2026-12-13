import { Component, inject, OnDestroy } from '@angular/core';
import { FormControl } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { IDialog } from 'src/app/services/dialog.service';
import { ExpenseData, RepeatInterval, SplitType } from 'src/app/types';
import { DisposableCollection } from 'src/app/utils';
import { allocate, amountToInput, computeSplit, formatAmount, parseAmount } from 'src/app/utils/splits';
import { LOCALE } from 'src/app/constants';
import { REPEAT_OPTIONS } from 'src/app/utils/repeat';

export interface IExpenseDialogData
{
  kind: "expense" | "payment";
  members: { key: string, name: string }[];
  currency: string;
  /** The expense to edit. Not set when a new one is created. */
  expense?: ExpenseData;
  /** Member key of the current user, preselected as payer. */
  me: string | null;
  /** Initial values of a new expense, e.g. for suggested payments. */
  prefill?: Partial<Pick<ExpenseData, "amount" | "paidBy" | "description">> & { to?: string };
}

export type ExpenseDialogResult =
  | { action: "save", data: ExpenseData }
  | { action: "delete" };

type Row = {
  key: string;
  name: string;
  include: FormControl<boolean>;
  value: FormControl<string>;
};

export const SPLIT_TYPES: { type: SplitType, label: string, hint: string }[] = [
  { type: "equal", label: "Equally", hint: "Everyone selected pays the same." },
  { type: "shares", label: "Shares", hint: "Pay proportionally to the shares, e.g. 2 shares pay twice as much as 1." },
  { type: "percent", label: "Percent", hint: "Enter the percentage everyone pays. Must add up to 100%." },
  { type: "exact", label: "Exact", hint: "Enter the exact amount everyone pays. Must add up to the total." },
];

@Component({
  selector: 'app-expense-dialog',
  imports: [
    MaterialModule
  ],
  templateUrl: './expense-dialog.component.html',
  styleUrl: './expense-dialog.component.sass',
})
export class ExpenseDialogComponent implements IDialog<IExpenseDialogData, ExpenseDialogResult>, OnDestroy
{
  data = inject(MAT_DIALOG_DATA) as IExpenseDialogData;
  dialogRef = inject(MatDialogRef) as MatDialogRef<any, ExpenseDialogResult>;
  
  splitTypes = SPLIT_TYPES;
  isPayment = this.data.kind == "payment";
  isEdit = !!this.data.expense;
  
  description = new FormControl<string>("");
  amount = new FormControl<string>("");
  date = new FormControl<string>(new Date().toISOString().substring(0, 10));
  paidBy = new FormControl<string>(null);
  /** Payments only: who receives the money. */
  paidTo = new FormControl<string>(null);
  repeat = new FormControl<RepeatInterval | "">("");
  repeatOptions = REPEAT_OPTIONS;
  /** A generated copy: the repetition is controlled by the original expense. */
  isCopy = !!this.data.expense?.repeatOf;
  splitType: SplitType = "equal";
  rows: Row[] = [];
  
  /** Validation message, null if the input is valid. */
  error: string | null = null;
  /** What everybody owes with the current input. */
  owed: Record<string, number> = {};
  private _disp = new DisposableCollection();
  
  constructor()
  {
    const d = this.data;
    const e = d.expense;
    this.rows = d.members.map(m => ({
      key: m.key,
      name: m.name,
      include: new FormControl<boolean>(true),
      value: new FormControl<string>("1"),
    }));
    
    this.paidBy.setValue(e?.paidBy ?? d.prefill?.paidBy ?? d.me ?? d.members[0]?.key ?? null);
    if(this.isPayment)
    {
      const to = e ? Object.keys(e.owed)[0] : d.prefill?.to;
      this.paidTo.setValue(to ?? d.members.find(m => m.key != this.paidBy.value)?.key ?? null);
    }
    
    if(e)
    {
      this.description.setValue(e.description);
      this.amount.setValue(amountToInput(e.amount));
      this.date.setValue(e.date);
      this.repeat.setValue(e.repeat ?? "");
      this.splitType = e.splitType;
      for(const row of this.rows)
      {
        const v = e.split[row.key];
        row.include.setValue(v != null && v > 0);
        row.value.setValue(v == null ? this.defaultValue(this.splitType) : this.splitToInput(this.splitType, v));
      }
    }
    else if(d.prefill)
    {
      this.description.setValue(d.prefill.description ?? "");
      if(d.prefill.amount != null)
        this.amount.setValue(amountToInput(d.prefill.amount));
    }
    
    const ctrls: FormControl<any>[] = [
      this.description, this.amount, this.date, this.paidBy, this.paidTo,
      ...this.rows.flatMap(r => [r.include, r.value])
    ];
    for(const c of ctrls)
      c.valueChanges.subscribe(() => this.recompute()).addTo(this._disp);
    this.recompute();
  }
  
  ngOnDestroy()
  {
    this._disp.dispose();
  }
  
  get hint()
  {
    return SPLIT_TYPES.find(t => t.type == this.splitType)?.hint;
  }
  
  get cents()
  {
    return parseAmount(this.amount.value);
  }
  
  setSplitType(type: SplitType)
  {
    if(type == this.splitType)
      return;
    // Seed the inputs of the new type with the current (equal) split so the user only has to adjust it
    const cents = this.cents ?? 0;
    const included = this.rows.filter(r => r.include.value);
    const base = included.length > 0 ? included : this.rows;
    const equal = allocate(cents, Object.fromEntries(base.map(r => [r.key, 1])));
    const pct = allocate(10000, Object.fromEntries(base.map(r => [r.key, 1])));
    for(const row of this.rows)
    {
      if(type == "exact")
        row.value.setValue(amountToInput(equal[row.key] ?? 0), { emitEvent: false });
      else if(type == "percent")
        row.value.setValue(((pct[row.key] ?? 0) / 100).toString(), { emitEvent: false });
      else
        row.value.setValue("1", { emitEvent: false });
    }
    this.splitType = type;
    this.recompute();
  }
  
  private defaultValue(type: SplitType)
  {
    return type == "exact" ? "0.00" : type == "percent" ? "0" : "1";
  }
  
  private splitToInput(type: SplitType, v: number)
  {
    return type == "exact" ? amountToInput(v) : v.toString();
  }
  
  private inputToSplit(type: SplitType, row: Row): number
  {
    if(!row.include.value)
      return 0;
    const raw = row.value.value;
    switch(type)
    {
      case "equal":
        return 1;
      case "exact":
        return parseAmount(raw) ?? 0;
      case "percent":
      case "shares":
      {
        const n = Number((raw ?? "").replace(",", "."));
        return Number.isFinite(n) && n > 0 ? n : 0;
      }
    }
  }
  
  toggleAll()
  {
    const all = this.rows.every(r => r.include.value);
    this.rows.forEach(r => r.include.setValue(!all));
  }
  
  private buildSplit(): Record<string, number>
  {
    return Object.fromEntries(
      this.rows
        .map(r => [r.key, this.inputToSplit(this.splitType, r)] as [string, number])
        .filter(([, v]) => v > 0)
    );
  }
  
  recompute()
  {
    this.owed = {};
    const cents = this.cents;
    if(cents == null || cents <= 0)
    {
      this.error = "Enter an amount greater than zero.";
      return;
    }
    if(this.isPayment)
    {
      if(!this.paidBy.value || !this.paidTo.value || this.paidBy.value == this.paidTo.value)
      {
        this.error = "Choose two different people.";
        return;
      }
      this.error = null;
      return;
    }
    if(String.isNullOrWhitespace(this.description.value))
    {
      this.error = "Enter a description.";
      return;
    }
    if(!this.paidBy.value)
    {
      this.error = "Choose who paid.";
      return;
    }
    const res = computeSplit(this.splitType, cents, this.buildSplit());
    if("owed" in res)
    {
      this.owed = res.owed;
      this.error = null;
    }
    else
    {
      this.error = res.error;
    }
  }
  
  fmt(cents: number | undefined)
  {
    return formatAmount(cents ?? 0, this.data.currency, LOCALE);
  }
  
  save()
  {
    this.recompute();
    if(this.error)
      return;
    const cents = this.cents;
    let data: ExpenseData;
    if(this.isPayment)
    {
      data = {
        kind: "payment",
        description: "Payment",
        amount: cents,
        date: this.date.value || new Date().toISOString().substring(0, 10),
        paidBy: this.paidBy.value,
        splitType: "exact",
        split: { [this.paidTo.value]: cents },
        owed: { [this.paidTo.value]: cents },
      };
    }
    else
    {
      data = {
        kind: "expense",
        description: this.description.value.trim(),
        amount: cents,
        date: this.date.value || new Date().toISOString().substring(0, 10),
        paidBy: this.paidBy.value,
        splitType: this.splitType,
        split: this.buildSplit(),
        owed: this.owed,
      };
      if(this.repeat.value && !this.isCopy)
        data.repeat = this.repeat.value;
      if(this.data.expense?.repeatOf)
        data.repeatOf = this.data.expense.repeatOf;
    }
    this.dialogRef.close({ action: "save", data });
  }
  
  delete()
  {
    this.dialogRef.close({ action: "delete" });
  }
}
