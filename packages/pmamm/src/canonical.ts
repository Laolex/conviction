// Canonical JSON for hashing (RFC 8785 style: sorted keys, no insignificant whitespace).
// Deliberate restriction: no floating point. Numbers must be safe integers; anything else must be a string.

export function canonicalJson(value: unknown): string {
  return encode(value, "$");
}

function encode(v: unknown, path: string): string {
  if (v === null) return "null";
  switch (typeof v) {
    case "boolean":
      return v ? "true" : "false";
    case "string":
      return JSON.stringify(v);
    case "number":
      if (!Number.isSafeInteger(v)) throw new Error(`canonicalJson: non-integer or unsafe number at ${path}; use a decimal string`);
      return String(v);
    case "bigint":
      return v.toString();
    case "object": {
      if (Array.isArray(v)) return "[" + v.map((x, i) => encode(x, `${path}[${i}]`)).join(",") + "]";
      const obj = v as Record<string, unknown>;
      const keys = Object.keys(obj).sort();
      const parts: string[] = [];
      for (const k of keys) {
        const val = obj[k];
        if (val === undefined) throw new Error(`canonicalJson: undefined at ${path}.${k}`);
        parts.push(JSON.stringify(k) + ":" + encode(val, `${path}.${k}`));
      }
      return "{" + parts.join(",") + "}";
    }
    default:
      throw new Error(`canonicalJson: unsupported type ${typeof v} at ${path}`);
  }
}
