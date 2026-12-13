import { inject, Injectable } from "@angular/core";
import { BehaviorSubject, fromEvent, interval, skip } from "rxjs";
import { IServiceWorkerOptions } from "src/global/db";
import { EventBus } from "../misc/EventBus";
import { DecryptedExpenseGroup } from "../types";
import { IExpenseGroup } from "../types.api";
import { Disposable, DisposableCollection } from "../utils";
import { decryptGroup } from "../utils/utils.group";
import { DialogService } from "./dialog.service";
import { InfoService } from "./info.service";
import { StorageService } from "./storage.service";

type SwEventMap = {
  groupUpdate: {
    group: DecryptedExpenseGroup;
  },
  /** Somebody else changed the group (push notification arrived) */
  groupPushed: {
    groupKey: string;
  }
}

@Injectable({
  providedIn: "root"
})
export class SwService extends Disposable
{
  enabled = false;
  private _swOptions$ = new BehaviorSubject<IServiceWorkerOptions>(null);
  swOptions$ = this._swOptions$.asObservable().pipe(skip(1));
  private _disp = new DisposableCollection();
  
  bus = new EventBus<SwEventMap>();
  private _ready$ = new BehaviorSubject<boolean>(false);
  public ready$ = this._ready$.asObservable();
  private info = inject(InfoService);
  private dialogs = inject(DialogService);
  private updatePromptOpen = false;
  
  constructor(
    public storage: StorageService
  )
  {
    super();
    this.init();
  }
  
  dispose()
  {
    this._disp.dispose();
  }
  
  async init()
  {
    if ("serviceWorker" in navigator) 
    {
      let reg = await navigator.serviceWorker.register("service-worker.js");
      this._ready$.next(true);
      console.log("Custom SW registered");
      this.watchForUpdates(reg);
    }
    else
    {
      console.warn("Service worker not supported in this browser");
      this.info.showMessage("warning", "Service worker not supported in this browser. Offline functionality will be disabled.");
      this._ready$.next(false);
    }
    this._ready$.complete();
    
    fromEvent(navigator.serviceWorker, "message")
      .subscribe(async (e: MessageEvent) => {
        if(e.data?.type == "GROUP_PUSH" && e.data.groupKey)
        {
          this.bus.emit("groupPushed", { groupKey: e.data.groupKey });
          return;
        }
        if(e.data?.type == "GROUP_SYNC")
        {
          let group = e.data.group as IExpenseGroup;
          if(!group)
            return;
          let key = await this.storage.getKey(group.key);
          if(!key)
            return;
          let decrypted = await decryptGroup(group, key);
          this.bus.emit("groupUpdate", { group: decrypted });
        }
      })
      .addTo(this._disp);
  }
  
  /** Offers a reload as soon as a new version of the app has been installed in the background. */
  private watchForUpdates(reg: ServiceWorkerRegistration)
  {
    // Only prompt when an older version is already in control (not on the very first install)
    reg.addEventListener("updatefound", () => {
      const worker = reg.installing;
      if(!worker || !navigator.serviceWorker.controller)
        return;
      worker.addEventListener("statechange", () => {
        if(worker.state == "activated")
          this.promptReload();
      });
    });
    
    // Look for a new version when the app is brought back to the foreground and periodically
    const check = () => reg.update().catch(() => {});
    fromEvent(document, "visibilitychange")
      .subscribe(() => {
        if(document.visibilityState == "visible")
          check();
      })
      .addTo(this._disp);
    interval(60 * 60 * 1000)
      .subscribe(check)
      .addTo(this._disp);
  }
  
  private async promptReload()
  {
    if(this.updatePromptOpen)
      return;
    this.updatePromptOpen = true;
    try
    {
      const reload = await this.dialogs.confirm(
        "Update available",
        ["A new version of Splitato is ready.", "Refresh now to use it?"],
        "Refresh",
        "Later"
      );
      if(reload)
        location.reload();
    }
    finally
    {
      this.updatePromptOpen = false;
    }
  }
  
  async updateOptions(options: Partial<IServiceWorkerOptions>)
  {
    let opts = {
      ...this._swOptions$.value,
      ...options
    }
    await this.storage.db.setSwOptions(opts);
    if ("serviceWorker" in navigator) 
    {
      navigator.serviceWorker.getRegistration().then((reg) => {
        if (reg) {
          reg.active?.postMessage({ type: "UPDATE_SW_OPTS" });
        }
      });
    }
  }
  
  
  
}