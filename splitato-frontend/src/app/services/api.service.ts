import { ErrorHandler, inject, Injectable } from "@angular/core";
import { API_URI } from "src/global/environment";
import { DecryptedExpenseGroup, EncryptedExpenseGroup, isDecryptedGroup, MaybeDecryptedGroup } from "../types";
import { ErrorCode, IApiError, IExpenseGroup, ISaveGroupDTO } from "../types.api";
import { decryptGroupWithDialog, encryptGroup } from "../utils/utils.group";
import { DialogService } from "./dialog.service";
import { InfoService } from "./info.service";
import { StorageService } from "./storage.service";

export type SaveDTO = DecryptedSaveDTO | EncryptedSaveDTO;
export type EncryptedSaveDTO = { new: EncryptedExpenseGroup; old: EncryptedExpenseGroup }
export type DecryptedSaveDTO = { new: DecryptedExpenseGroup; old: DecryptedExpenseGroup }

export function isDecryptedSaveDTO(dto: SaveDTO): dto is DecryptedSaveDTO
{
  if(dto.old == null && dto.new == null)
    throw new Error("Inconsistent DTO: both new and old groups cannot be null");
  if(dto.old != null && isDecryptedGroup(dto.old))
  {
    if(dto.new != null && !isDecryptedGroup(dto.new))
      throw new Error("Inconsistent DTO: both new and old groups must be either decrypted or encrypted");
    return true;
  }
  else if(dto.new != null && isDecryptedGroup(dto.new))
  {
    if(dto.old != null && !isDecryptedGroup(dto.old))
      throw new Error("Inconsistent DTO: both new and old groups must be either decrypted or encrypted");
    return true;
  }
  return false;
}

@Injectable({
  providedIn: "root"
})
export class ApiService
{
  baseUri = `${API_URI}/api/v1/`
  headers = {
    "Content-Type": "application/json"
  }
  
  errorHandler = inject(ErrorHandler);
  info         = inject(InfoService);
  storage      = inject(StorageService);
  dialog       = inject(DialogService);
  
  readonly mode = "cors";
  
  private async prepareDto(dto: SaveDTO): Promise<ISaveGroupDTO>
  {
    if(isDecryptedSaveDTO(dto))
    {
      let key = await this.storage.getKeyOrThrow(dto.new?.key ?? dto.old?.key);
      return {
        new: await encryptGroup(dto.new, dto.old, key),
        old: await encryptGroup(dto.old, dto.old, key) //noop decryption
      };
    }
    else
    {
      if(isDecryptedGroup(dto.new) || isDecryptedGroup(dto.old))
        throw new Error("Inconsistent DTO: both new and old groups must be either decrypted or encrypted");
      return dto;
    }
  }
  
  async saveGroup(
    id: string, 
    dto: SaveDTO,
    forceSave = false, 
    keepalive = false
  )
  {
    let uri = `group/${id}${forceSave ? "?forceSave=true" : ""}`;
    let saveDto = await this.prepareDto(dto);
      
    let res = await this.request(uri, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(saveDto),
      keepalive: keepalive,
    }) as IExpenseGroup;
    return await decryptGroupWithDialog(res, {
      storage: this.storage,
      dialog: this.dialog
    });
  }
  
  async getGroup(id: string): Promise<MaybeDecryptedGroup>
  {
    let res = await this.request(`group/${id}`, {
      method: "GET"
    }) as IExpenseGroup;
    return await decryptGroupWithDialog(res, {
      storage: this.storage,
      dialog: this.dialog
    });
  }
  
  /**
   * Merges this device's copy of the group with the server's version and stores the result on this device.
   * Unlike getGroup, which returns the local copy as soon as there is one, this pulls in changes made by others.
   * Returns the encrypted group, so no key dialog is shown.
   */
  async syncGroup(id: string): Promise<IExpenseGroup>
  {
    let entry = await this.storage.db.groups.get(id);
    if(!entry)
      return null;
    let dto: ISaveGroupDTO = { new: entry.new ?? entry.old, old: entry.old };
    return await this.request(`group/${id}?forceSave=true`, {
      method: "POST",
      body: JSON.stringify(dto),
    });
  }

  async deleteGroup(id: string)
  {
    return await this.request(`group/${id}`, {
      method: "DELETE"
    });
  }
  
  async request(uri: string, options?: RequestInit)
  {
    let json: any = null;
    let res: Response = null;
    let error: Error = null;
    try
    {
      res = await fetch(`${this.baseUri}${uri}`, {
        ...options,
        headers: {
          ...(options?.headers ?? {}),
          ...this.headers
        },
        mode: "cors"
      });
      json = await res.json();
    }
    catch(err)
    {
      error = err;
    }
    
    if(!res || !res.ok)
    {
      if(json)
      {
        let apiError = toApiError(json);
        console.error("API Error:", apiError);
        this.info.showApiError(apiError);
      }
      return null;
    }
    else if(error)
    {
      this.errorHandler.handleError(error);
    }
    return json;
  }
}


export function isApiError(e: any): e is IApiError
{
  return e != null && typeof e.code == "number";
}

export function isTimeoutError(err: any): err is { name: "TimeoutError", message: string }
{
  return err != null && typeof err == "object" && err.name == "TimeoutError";
}

export function toApiError(e: any): IApiError
{
  if(e == null)
    return null;
  if(isApiError(e))
    return e;
  return {
    code: ErrorCode.GenericError,
    message: e?.message
  };
}
