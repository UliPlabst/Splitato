import { Component, inject } from '@angular/core';
import { FormControl } from '@angular/forms';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { IDialog } from 'src/app/services/dialog.service';

export interface IPickMemberDialogData
{
  members: { key: string, name: string }[];
}

/** Result: the key of an existing member, or the name to join the group as a new member. */
export type PickMemberResult = { key: string } | { newName: string };

@Component({
  selector: 'app-pick-member-dialog',
  imports: [
    MaterialModule
  ],
  templateUrl: './pick-member-dialog.component.html',
  styleUrl: './pick-member-dialog.component.sass',
})
export class PickMemberDialogComponent implements IDialog<IPickMemberDialogData, PickMemberResult>
{
  data = inject(MAT_DIALOG_DATA) as IPickMemberDialogData;
  dialogRef: any;
  choice = new FormControl<string>(this.data.members.length == 0 ? "new" : "");
  newName = new FormControl<string>("");

  get valid()
  {
    return this.choice.value == "new" ? !!this.newName.value?.trim() : !!this.choice.value;
  }

  get result(): PickMemberResult
  {
    return this.choice.value == "new"
      ? { newName: this.newName.value!.trim() }
      : { key: this.choice.value! };
  }
}
