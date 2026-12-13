import { API_URI } from "../global/environment";
import { db } from "./constants";

const CYPHER = "AES-GCM";

function fromBase64(base64: string): Uint8Array
{
  return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
}

async function decryptText(key: CryptoKey, base64: string): Promise<string>
{
  const bytes = fromBase64(base64);
  const text = await crypto.subtle.decrypt(
    { name: CYPHER, iv: bytes.slice(0, 12) },
    key,
    bytes.slice(12)
  );
  return new TextDecoder().decode(text);
}

/** Returns the decrypted group name if the key for this group is available on this device. */
export async function getGroupName(groupKey: string): Promise<string | null>
{
  try
  {
    const entry = await db.groups.get(groupKey);
    const group = entry?.new ?? entry?.old;
    const masterKey = (await db.keys.get(groupKey))?.key;
    if(!group || !masterKey || !group.name)
      return null;
    const groupKeyStr = await decryptText(masterKey, group.encryptedKey);
    const key = await crypto.subtle.importKey(
      "raw",
      fromBase64(groupKeyStr),
      { name: CYPHER, length: 256 },
      false,
      ["decrypt"]
    );
    return await decryptText(key, group.name);
  }
  catch(err)
  {
    console.warn("[sw] Could not read group name", err);
    return null;
  }
}

export async function getPushEndpoint(reg: ServiceWorkerRegistration): Promise<string | null>
{
  try
  {
    return (await reg.pushManager.getSubscription())?.endpoint ?? null;
  }
  catch
  {
    return null;
  }
}

/** The user has seen (opened or dismissed) the notification, so the server may notify about this group again. */
export async function ackNotification(reg: ServiceWorkerRegistration, groupKey?: string)
{
  const endpoint = await getPushEndpoint(reg);
  if(!endpoint)
    return;
  try
  {
    await fetch(`${API_URI}/api/v1/push/ack`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint, groupKey: groupKey ?? null }),
      mode: "cors",
      keepalive: true
    });
  }
  catch(err)
  {
    console.warn("[sw] Could not acknowledge notification", err);
  }
}

/** Registers the subscription and all groups stored on this device with the server. */
export async function syncPushSubscription(sub: PushSubscription)
{
  const json = sub.toJSON();
  const groupKeys = await db.groups.toCollection().primaryKeys();
  await fetch(`${API_URI}/api/v1/push/subscription`, {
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
