import { Component, inject } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { CURRENCIES } from 'src/app/constants';
import { IDialog } from 'src/app/services/dialog.service';

export interface ICreateGroupDialogData
{
  name: string;
  currency: string;
  /** The name of the creator within this group. */
  userName: string;
}

export type CreateGroupDialogResult = ICreateGroupDialogData;

@Component({
  selector: 'app-create-group-dialog',
  imports: [
    MaterialModule
  ],
  templateUrl: './create-group-dialog.component.html',
  styleUrl: './create-group-dialog.component.sass',
})
export class CreateGroupDialogComponent implements IDialog<ICreateGroupDialogData, CreateGroupDialogResult>
{
  /** Full width, leaving a 10px ($margin-4) gap on each side. */
  static defaultDialogArgs = { width: "calc(100vw - 20px)", maxWidth: "none" };

  data = inject(MAT_DIALOG_DATA) as ICreateGroupDialogData;
  dialogRef: any;
  currencies = CURRENCIES;
  form = new FormGroup({
    name: new FormControl<string>(this.data.name, Validators.required),
    currency: new FormControl<string>(this.data.currency),
    userName: new FormControl<string>(this.data.userName, Validators.required),
  });
}
