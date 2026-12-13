import { inject, Injectable } from "@angular/core";
import { liveQuery } from "dexie";
import { BehaviorSubject, debounceTime, distinctUntilChanged, from, map, Subject } from "rxjs";
import { API_URI } from "src/global/environment";
import { InfoService } from "./info.service";
import { StorageService } from "./storage.service";

export type PushState = "unsupported" | "denied" | "off" | "on";

function urlBase64ToUint8Array(base64: string): Uint8Array
{
  const padding = "=".repeat((4 - base64.length % 4) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

/**
 * Web Push notifications about changes to the groups stored on this device.
 * Uses the standard Push API with VAPID, which is supported by Chrome, Firefox, Edge and Safari
 * (Safari 16.4+; on iOS/iPadOS the app has to be added to the home screen first).
 */
@Injectable({
  providedIn: "root"
})
export class PushService
{
  private storage = inject(StorageService);
  private info = inject(InfoService);
  private _state$ = new BehaviorSubject<PushState>("off");
  state$ = this._state$.asObservable();
  
  private readonly baseUri = `${API_URI}/api/v1/push`;
  
  get supported()
  {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  
  constructor()
  {
    this.init();
  }
  
  private async init()
  {
    if(!this.supported)
    {
      this._state$.next("unsupported");
      return;
    }
    await this.refreshState();
    
    // Keep the server's group subscriptions in sync with the groups stored on this device
    // (groups are added by opening them and removed by "Remove from my groups" or deleting them).
    from(liveQuery(() => this.getSubscribedKeys()))
      .pipe(
        map(keys => [...keys].sort().join(",")),
        distinctUntilChanged(),
        debounceTime(1000)
      )
      .subscribe(() => this.syncGroups());
  }
  
  private static readonly mutedKey = "mutedGroups";
  /** Emits when the per-group notification settings changed. */
  mutedChanged$ = new Subject<void>();
  
  private async getMuted(): Promise<string[]>
  {
    return (await this.storage.getKeyValue<string[]>(PushService.mutedKey)) ?? [];
  }
  
  /** Keys of the groups stored on this device that notifications are enabled for. */
  private async getSubscribedKeys(): Promise<string[]>
  {
    const keys = (await this.storage.db.groups.toCollection().primaryKeys()) as string[];
    const muted = await this.getMuted();
    return keys.filter(k => !muted.includes(k));
  }
  
  async isGroupMuted(groupKey: string): Promise<boolean>
  {
    return (await this.getMuted()).includes(groupKey);
  }
  
  /** Stops (or resumes) notifications for a single group without removing it from "my groups". */
  async setGroupMuted(groupKey: string, muted: boolean)
  {
    const current = (await this.getMuted()).filter(k => k != groupKey);
    if(muted)
      current.push(groupKey);
    await this.storage.setKeyValue(PushService.mutedKey, current);
    this.mutedChanged$.next();
    await this.syncGroups();
  }
  
  private async getRegistration()
  {
    return await navigator.serviceWorker.ready;
  }
  
  private async refreshState()
  {
    if(Notification.permission == "denied")
    {
      this._state$.next("denied");
      return;
    }
    const sub = Notification.permission == "granted"
      ? await (await this.getRegistration()).pushManager.getSubscription()
      : null;
    this._state$.next(sub ? "on" : "off");
  }
  
  /**
   * Turns notifications on for this device and for all groups (clears every per-group opt-out).
   * Must be called from a user gesture (required by Safari).
   */
  async enable(): Promise<boolean>
  {
    if(!this.supported)
      return false;
    try
    {
      const permission = await Notification.requestPermission();
      if(permission != "granted")
      {
        await this.refreshState();
        return false;
      }
      const reg = await this.getRegistration();
      let sub = await reg.pushManager.getSubscription();
      if(!sub)
      {
        const res = await fetch(`${this.baseUri}/public-key`, { mode: "cors" });
        const { publicKey } = await res.json();
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource
        });
      }
      await this.storage.setKeyValue(PushService.mutedKey, []);
      this.mutedChanged$.next();
      await this.syncGroups();
      this._state$.next("on");
      return true;
    }
    catch(err)
    {
      console.error("Could not enable notifications", err);
      this.info.showMessage("error", "Could not enable notifications.");
      await this.refreshState();
      return false;
    }
  }
  
  async disable()
  {
    if(!this.supported)
      return;
    try
    {
      const sub = await (await this.getRegistration()).pushManager.getSubscription();
      if(sub)
      {
        await this.post("unsubscribe", { endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
    }
    catch(err)
    {
      console.error("Could not disable notifications", err);
    }
    await this.refreshState();
  }
  
  /** Subscribes this device to all groups stored on it and unsubscribes from all others. */
  async syncGroups()
  {
    if(this._state$.value != "on" && this._state$.value != "off")
      return;
    try
    {
      const reg = await this.getRegistration();
      const sub = Notification.permission == "granted" ? await reg.pushManager.getSubscription() : null;
      if(!sub)
        return;
      const json = sub.toJSON();
      const groupKeys = await this.getSubscribedKeys();
      await fetch(`${this.baseUri}/subscription`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: sub.endpoint,
          p256dh: json.keys?.p256dh,
          auth: json.keys?.auth,
          groupKeys
        }),
        mode: "cors"
      });
    }
    catch(err)
    {
      console.warn("Could not sync notification subscriptions", err);
    }
  }
  
  /** The user is looking at the group: dismiss its notification and allow new ones. */
  async ack(groupKey: string)
  {
    if(!this.supported || Notification.permission != "granted")
      return;
    try
    {
      const reg = await this.getRegistration();
      (await reg.getNotifications({ tag: `group-${groupKey}` })).forEach(n => n.close());
      const sub = await reg.pushManager.getSubscription();
      if(sub)
        await this.post("ack", { endpoint: sub.endpoint, groupKey });
    }
    catch(err)
    {
      console.warn("Could not acknowledge notification", err);
    }
  }
  
  private async post(path: string, body: any)
  {
    await fetch(`${this.baseUri}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      mode: "cors"
    });
  }
}
