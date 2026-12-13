import { Component, inject } from '@angular/core';
import { FormControl, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { IDialog } from 'src/app/services/dialog.service';

/** Result: the trimmed name of the new person, or null if cancelled. */
export type AddMemberDialogResult = string | null;

@Component({
  selector: 'app-add-member-dialog',
  imports: [
    MaterialModule
  ],
  templateUrl: './add-member-dialog.component.html',
  styleUrl: './add-member-dialog.component.sass',
})
export class AddMemberDialogComponent implements IDialog<null, AddMemberDialogResult>
{
  data = inject(MAT_DIALOG_DATA) as null;
  dialogRef: any;
  name = new FormControl<string>("", Validators.required);

  get result()
  {
    return this.name.value?.trim() ?? "";
  }
}
