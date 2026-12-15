// Small hand-rolled input checks (the queue has no runtime dependencies).

export class HttpError extends Error {
  status: number;
  code: string;
  details: Record<string, unknown> | undefined;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const bad = (message: string) => new HttpError(400, "bad_request", message);

export type Json = Record<string, unknown>;

export function asObject(v: unknown, what = "body"): Json {
  if (v === undefined || v === null) return {};
  if (typeof v !== "object" || Array.isArray(v)) throw bad(`${what} must be a JSON object`);
  return v as Json;
}

/** undefined = field absent (keep current value); null = clear it. */
export function optString(o: Json, key: string, max = 20000): string | null | undefined {
  const v = o[key];
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw bad(`${key} must be a string`);
  if (v.length > max) throw bad(`${key} is longer than ${max} characters`);
  const t = v.trim();
  return t.length ? v : null;
}

export function reqString(o: Json, key: string, max = 20000): string {
  const v = optString(o, key, max);
  if (v === undefined || v === null) throw bad(`${key} is required`);
  return v.trim();
}

export function optNumber(
  o: Json,
  key: string,
  min = -Infinity,
  max = Infinity,
): number | null | undefined {
  const v = o[key];
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) throw bad(`${key} must be a number`);
  if (v < min || v > max) throw bad(`${key} must be between ${min} and ${max}`);
  return v;
}

export function optBool(o: Json, key: string): boolean | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean") throw bad(`${key} must be true or false`);
  return v;
}

export function optEnum<T extends string>(
  o: Json,
  key: string,
  values: readonly T[],
): T | null | undefined {
  const v = o[key];
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string" || !(values as readonly string[]).includes(v)) {
    throw bad(`${key} must be one of: ${values.join(", ")}`);
  }
  return v as T;
}

export function optStringArray(o: Json, key: string, maxItems = 50): string[] | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string"))
    throw bad(`${key} must be an array of strings`);
  if (v.length > maxItems) throw bad(`${key} has more than ${maxItems} items`);
  return v as string[];
}
