import type {
  IDataObject,
  IExecuteFunctions,
  IHookFunctions,
  IHttpRequestMethods,
  ILoadOptionsFunctions,
  IWebhookFunctions,
} from 'n8n-workflow';

type Ctx = IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions | IWebhookFunctions;

/** The account's Comms address, normalised (no trailing slash, no /api suffix). */
export function normalizeBaseUrl(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withScheme.replace(/\/+$/, '').replace(/\/api(\/v1)?$/, '');
}

/** Call the Comms REST API (`/api/v1` + path) with the node's credentials. */
export async function commsRequest(
  this: Ctx,
  method: IHttpRequestMethods,
  path: string,
  body?: IDataObject,
  qs?: IDataObject,
): Promise<any> {
  const credentials = await this.getCredentials('commsApi');
  const baseURL = `${normalizeBaseUrl(credentials.baseUrl as string)}/api/v1`;
  return this.helpers.httpRequestWithAuthentication.call(this, 'commsApi', {
    method,
    baseURL,
    url: path,
    body,
    qs,
    json: true,
  });
}

/** Drop empty values so PATCH only changes what was filled in. */
export function compact(obj: IDataObject): IDataObject {
  const out: IDataObject = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === '') continue;
    out[k] = v;
  }
  return out;
}

/** "a, b" or ["a","b"] → ["a","b"]. */
export function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).map((s) => s.trim()).filter(Boolean);
  if (value === undefined || value === null || value === '') return [];
  return String(value)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
