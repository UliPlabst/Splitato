import "./date-extensions";
import { IServiceWorkerOptions, GroupEntry } from "../global/db";
import { db } from "./constants";
import { ErrorCode, IApiError, IExpenseGroup, ISaveGroupDTO } from "../../src/app/types.api";
import { API_URI } from "../global/environment";
import { SwRouter } from "./sw-router";
import { ackNotification, getGroupName, getPushEndpoint, syncPushSubscription } from "./push";

declare const __PRECACHE_ASSETS__: string[];

let nextSync: Record<string, Date> = {}

declare global {
  interface ServiceWorkerRegistration {
    sync: {
      register(tag: string): Promise<void>;
    }
  }
  interface SyncEvent extends Event
  {
    waitUntil(promise: Promise<any>): void;
    tag: string;
  }
}

let swOptions: IServiceWorkerOptions = {
  autoSaveEnabled: false
};

db.getSwOptions().then(e => {
  if(e)
    swOptions = e
});

const mode = "cors";
const isProd = process.env.NODE_ENV == "production";
const thresholdMinutes = 0;
const _self = self as any as ServiceWorkerGlobalScope;

// _self.addEventListener("sync", (event: SyncEvent) => {
//   if (event.tag === "sync-lists") {
//     const ns = nextSync["sync-lists"];
//     if(ns && new Date().getTime() < ns.getTime())
//     {
//       registerSync("sync-lists");
//       return;
//     }
//     console.log("[sw]", "syncing")
//     event.waitUntil(savePending());
//   }
// })

_self.addEventListener("install", (event) => {
  console.log("[sw] Installed");
  
  if(isProd) 
  {
    event.waitUntil(
      caches.open("v1").then((cache) => {
        return cache.addAll(__PRECACHE_ASSETS__);
      }
    ));
  }
  _self.skipWaiting(); // Optional: activate immediately
});

_self.addEventListener("activate", (event) => {
  console.log("[sw] Activated");
  return _self.clients.claim(); // Take control of uncontrolled clients
});

const swRouter = new SwRouter()
  .on({
    route: "/api/v1/group/:id",
    opts: { method: "GET" },
    fn: (event, params) =>  handleGetGroup(params.get("id"), event.request)
  })
  .on({
    route: "/api/v1/group/:id",
    opts: { method: "POST" },
    fn: (event, params) => handleSaveGroup(params.get("id"), event.request)
  })
  .on({
    route: "/api/v1/group/:id",
    opts: { method: "DELETE" },
    fn: (event, params) => handleDeleteGroup(params.get("id"), event.request)
  });

_self.addEventListener("fetch", (event) => {
  if(swRouter.handle(event))
    return;
  console.log(event.request.url);
  console.log("[ServiceWorker] Fetching:", event.request.url);
  event.respondWith(fallback());
  
  async function fallback()
  {
    let cache = await caches.open("v1");
    let res = await cache.match(event.request);
    if(res == null)
      res = await fetch(event.request);
    return res;
  }
});

_self.addEventListener("message", async (event) => {
  if(event.data.type == "UPDATE_SW_OPTS")
  {
    swOptions = await db.getSwOptions();
    console.log("Update opts", swOptions)
  }
});

_self.addEventListener("push", (event: PushEvent) => {
  event.waitUntil(handlePush(event));
});

async function handlePush(event: PushEvent)
{
  let data: { type?: string, groupKey?: string } = {};
  try
  {
    data = event.data?.json() ?? {};
  }
  catch
  {
  }
  const groupKey = data.groupKey;
  const name = groupKey ? await getGroupName(groupKey) : null;
  // The same tag replaces an earlier notification for the same group that has not been opened yet,
  // so repeated changes never stack up and renotify=false keeps the replacement silent.
  const options: NotificationOptions & { renotify?: boolean } = {
    body: name ? `"${name}" was updated.` : "A group was updated.",
    tag: groupKey ? `group-${groupKey}` : "group-update",
    renotify: false,
    icon: "/logo-192.png",
    badge: "/logo-192.png",
    data: { groupKey }
  };
  await _self.registration.showNotification("Splitato", options);
  // Let open windows sync the group right away
  if(groupKey)
  {
    const windows = await _self.clients.matchAll({ type: "window", includeUncontrolled: true });
    windows.forEach(w => w.postMessage({ type: "GROUP_PUSH", groupKey }));
  }
}

_self.addEventListener("notificationclick", (event: NotificationEvent) => {
  event.notification.close();
  const groupKey: string | undefined = event.notification.data?.groupKey;
  event.waitUntil((async () => {
    await ackNotification(_self.registration, groupKey);
    const path = groupKey ? `/group/${groupKey}` : "/";
    const url = new URL(path, _self.location.origin).href;
    const windows = await _self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(w => w.url.startsWith(url)) ?? windows[0];
    if(existing)
    {
      await existing.focus();
      if(!existing.url.startsWith(url))
        await existing.navigate(url);
      return;
    }
    await _self.clients.openWindow(url);
  })());
});

_self.addEventListener("notificationclose", (event: NotificationEvent) => {
  const groupKey: string | undefined = event.notification.data?.groupKey;
  event.waitUntil(ackNotification(_self.registration, groupKey));
});

_self.addEventListener("pushsubscriptionchange", (event: any) => {
  event.waitUntil((async () => {
    const key = event.oldSubscription?.options?.applicationServerKey;
    if(!key)
      return;
    const sub = await _self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key
    });
    await syncPushSubscription(sub);
  })());
});

async function registerSync(name: string)
{
  let registration = await _self.registration;
  nextSync[name] = new Date().addMinutes(thresholdMinutes);
  registration.sync.register(name);
}

async function handleGetGroup(id: string, request: Request): Promise<Response>
{
  let url = new URL(request.url);
  if(!id)
  {
    let error: IApiError = {
      code: ErrorCode.BadRequest,
      message: "Missing id query"
    };
    return createJsonResponse(error, 400)
  }  
  
  let entry = await db.groups.get(id);
  if(entry)
    return createJsonResponse(entry.new ?? entry.old);
  
  let r = await fetch(request);
  if(r.status != 200)
    return r;
  let group = await r.json();
  entry = {
    id,
    new: group,
    old: group,
    pending: null
  };
  await db.groups.put(entry, id);
  return createJsonResponse(entry.new ?? entry.old);
}

async function updateGroupEntry(id: string, newGroup: IExpenseGroup): Promise<GroupEntry>
{
  let entry = await db.groups.get(id);
  if(!entry) 
  {
    entry = {
      id,
      new: newGroup,
      old: null,
      pending: new Date()
    };
    await db.groups.put(entry, entry.id);
  }
  else
  {
    if(!newGroup)
      return entry;
    entry.new = newGroup;
    await db.groups.update(id, { new: newGroup, pending: new Date() });
  }
  return entry;
}


async function handleSaveGroup(id: string, request: Request): Promise<Response>
{
  let url = new URL(request.url);
  
  let clone = request.clone();
  let dto = await clone.json() as ISaveGroupDTO;
  
  let entry = await updateGroupEntry(id, dto.new);
  let resultGroup = dto.new;
  if(url.searchParams.get("forceSave") != null && navigator.onLine)
  {
    dto = {
      ...dto,
      old: entry.old
    };
    let r: Response;
    try
    {
      r = await fetch(`${API_URI}/api/v1/group/${id}`, {
        body: JSON.stringify(dto),
        method: "POST",
        headers: await createHeaders(),
        mode
      });
    }
    catch(err)
    {
      console.warn("[sw] Could not reach the server", err);
      return createErrorResonse(ErrorCode.Offline, "Could not reach the server. Your changes are saved on this device.", 503);
    }
    // The group was deleted on the server: drop this device's copy, it must not be saved (and recreated) again
    if(r.status == 410)
      await db.groups.delete(entry.id);
    // Report server errors (e.g. 4xx/5xx) instead of pretending the save worked
    if(!r.ok)
      return r;
    resultGroup = await r.json();
    await db.groups.update(entry.id, { 
      old: resultGroup,
      new: resultGroup,
      pending: null
    });
  }
  return createJsonResponse(resultGroup);
}

async function handleDeleteGroup(id: string, request: Request): Promise<Response>
{
  if(!navigator.onLine)
    return createErrorResonse(ErrorCode.Offline, "Cannot delete group while offline", 503);
  let res = await fetch(request);
  if(res.ok)
  {
    let entry = await db.groups.get(id);
    if(entry)
      await db.groups.delete(id);
  }
  return res;
}

/** Tells the server which device makes the change, so that this device is not notified about its own changes. */
async function createHeaders(): Promise<Record<string, string>>
{
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const endpoint = await getPushEndpoint(_self.registration);
  if(endpoint)
    headers["X-Push-Endpoint"] = endpoint;
  return headers;
}

function createJsonResponse(data: any, status = 200)
{
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" }});
}

function createErrorResonse(code: ErrorCode, message: string, status = 400)
{
  let error: IApiError = {
    code,
    message
  };
  return createJsonResponse(error, status);
}