import { Injectable } from "@angular/core";
import { ApiService } from "./api.service";
import { DialogService } from "./dialog.service";
import { Router } from "@angular/router";
import { StorageService } from "./storage.service";
import { LayoutService } from "./layout.service";
import { DisposableCollection, LambdaDisposable } from "../utils";
import { SwService } from "./sw.service";
import { InfoService } from "./info.service";
import { PushService } from "./push.service";

@Injectable({
  providedIn: "root"
})
export class UtilityService
{
  disp = new DisposableCollection();
  private _beforeUnloadHandler: (ev: BeforeUnloadEvent) => any = null;
  
  constructor(
    public api: ApiService,
    public dialog: DialogService,
    public router: Router,
    public storage: StorageService,
    public layout: LayoutService,
    public sw: SwService,
    public info: InfoService,
    public push: PushService
  )
  {
    window.addEventListener("beforeunload", ev => {
      this._beforeUnloadHandler?.(ev);
    });
      
    (window as any).__util = this;
  }
  
  registerBeforeUnloadHandler(handler: (ev: BeforeUnloadEvent) => any)
  {
    if(this._beforeUnloadHandler != null)  
      throw new Error("Before unload handler already registered");
    this._beforeUnloadHandler = handler;
    return new LambdaDisposable(() => this._beforeUnloadHandler = null);
  }
  
  destroy()
  {
    this.disp.dispose();
  }

  newGuid()
  {
    return crypto.randomUUID();
  };

  setCookie(name: string, value: string)
  {
    let expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 365).toUTCString();
    document.cookie = `${name}=${value}; expires=${expires}; path=/`;
  }

  getCookies()
  {
    let cookies = document.cookie.split("; ");
    let cookieObj: { [key: string]: string } = {};
    for (let i = 0; i < cookies.length; i++)
    {
      let cookie = cookies[i].split("=");
      cookieObj[cookie[0]] = cookie[1];
    }
    return cookieObj;
  }
}
