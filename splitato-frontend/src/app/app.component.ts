import "./extensions/extensions";
import { Component, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { RouterModule, RouterOutlet } from '@angular/router';
import { MaterialModule } from "./material.module";
import { SlideBarComponent } from "./components/slidebar/slide-bar.component";
import { UtilityService } from "./services/utility.service";
import { CommonModule } from "@angular/common";
import { SwService } from "./services/sw.service";
import { MatSlideToggleModule } from "@angular/material/slide-toggle";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { DisposableCollection, LambdaDisposable } from "./utils";
import { InfoToastsModule } from "./components/toasts/info-toasts.module";
import { filter, take } from "rxjs";
import { PushState } from "./services/push.service";
import { FileInputDirective } from "./directives/file-input.directive";

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterModule,
    MaterialModule,
    SlideBarComponent,
    MatSlideToggleModule,
    ReactiveFormsModule,
    CommonModule,
    InfoToastsModule,
    FileInputDirective
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.sass'
})
export class AppComponent implements OnInit, OnDestroy
{
  menuExpanded = false;
  @ViewChild('menu') menu: SlideBarComponent;
  autoSaveCtrl = new FormControl<boolean>(false);
  private _disp = new DisposableCollection();
  constructor(
    public util: UtilityService,
    public sw: SwService
  )
  {
  }
  
  async ngOnInit()
  {
    this.sw.addTo(this._disp);
    this.util.layout.sidebarOpenRequest$
      .subscribe(() => this.menu?.toggle(true))
      .addTo(this._disp);
    this.autoSaveCtrl.valueChanges
      .subscribe(e => {
        this.sw.updateOptions({ autoSaveEnabled: e });
      })
      .addTo(this._disp);
      
    this.util.sw.ready$
      .subscribe(e => {
        // if(e == true)
        //   this.sync();
      });
      
    let installPromptDismissed = await this.util.storage.getKeyValue<boolean>("installPromptDismissed");
    if(!installPromptDismissed)
    {
      if(await this.util.storage.getKeyValue<boolean>("installPromptDismissed"))
        return;
      // setTimeout(async () => {
      //   let res = await this.util.dialog.confirm(
      //     "Install Splitato App",
      //     [
      //       "Did you know that you can install this web app on your device for a better experience?",
      //       "Installing this app will allow you to add it to your home screen and increase the storage quota limits to ensure that your data will never be deleted due to storage constraints.",
      //       "Installation instructions are different depending on your browser. Look for a button named 'Add to home screen' or 'Install app' in the context menu.",
      //     ],
      //     "Got it, don't show again",
      //     "Ok"
      //   );
      //   if(res === true)
      //     await this.util.storage.setKeyValue("installPromptDismissed", true);
      // }, 30000)
    }
  }
  
  ngOnDestroy(): void
  {
    this._disp.dispose();
  }
  
  pushHint(state: PushState)
  {
    switch(state)
    {
      case "on":
        return "You are notified when one of your groups changes.";
      case "denied":
        return "Notifications are blocked in your browser settings.";
      case "unsupported":
        return "Not supported here. On iPhone/iPad, add the app to your home screen first.";
      default:
        return "Get notified when one of your groups changes.";
    }
  }
  
  async togglePush(enabled: boolean)
  {
    if(enabled)
      await this.util.push.enable();
    else
      await this.util.push.disable();
  }
}
