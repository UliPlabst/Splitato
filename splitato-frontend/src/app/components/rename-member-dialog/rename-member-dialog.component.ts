import { Component, inject } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { IDialog } from 'src/app/services/dialog.service';

export interface IRenameMemberDialogData
{
  members: { key: string, name: string }[];
  /** Member that is preselected. */
  selected: string | null;
}

export type RenameMemberDialogResult = { key: string, name: string } | null;

@Component({
  selector: 'app-rename-member-dialog',
  imports: [
    MaterialModule
  ],
  templateUrl: './rename-member-dialog.component.html',
  styleUrl: './rename-member-dialog.component.sass',
})
export class RenameMemberDialogComponent implements IDialog<IRenameMemberDialogData, RenameMemberDialogResult>
{
  data = inject(MAT_DIALOG_DATA) as IRenameMemberDialogData;
  dialogRef: any;
  form = new FormGroup({
    key: new FormControl<string>(this.initialKey(), Validators.required),
    name: new FormControl<string>("", Validators.required),
  });

  constructor()
  {
    this.fillName();
    this.form.controls.key.valueChanges.subscribe(() => this.fillName());
  }

  private initialKey()
  {
    const d = this.data;
    return d.members.some(m => m.key == d.selected) ? d.selected! : (d.members[0]?.key ?? "");
  }

  private fillName()
  {
    const m = this.data.members.find(m => m.key == this.form.controls.key.value);
    this.form.controls.name.setValue(m?.name ?? "");
  }

  get result(): RenameMemberDialogResult
  {
    const name = this.form.controls.name.value?.trim() ?? "";
    const key = this.form.controls.key.value;
    return name && key ? { key, name } : null;
  }
}
