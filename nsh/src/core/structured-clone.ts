// Local structuredClone for the PDF.js in-process worker loopback.
// Ported unchanged from the measured ts-only probe. QuickJS in NSH
// has no global structuredClone, and PDF.js clones messages that
// carry TypedArrays and plain objects between API and worker.

function cloneValue<T>(value: T, seen = new WeakMap<object, unknown>()): T {
  if (value === null || typeof value !== "object") return value;
  const object = value as unknown as object;
  if (seen.has(object)) return seen.get(object) as T;
  if (value instanceof ArrayBuffer) return value.slice(0) as T;
  if (ArrayBuffer.isView(value)) {
    const view = value as unknown as { slice: () => T };
    return view.slice();
  }
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (value instanceof Map) {
    const result = new Map();
    seen.set(object, result);
    for (const [key, entry] of value) {
      result.set(cloneValue(key, seen), cloneValue(entry, seen));
    }
    return result as T;
  }
  if (value instanceof Set) {
    const result = new Set();
    seen.set(object, result);
    for (const entry of value) result.add(cloneValue(entry, seen));
    return result as T;
  }
  if (Array.isArray(value)) {
    const result: unknown[] = [];
    seen.set(object, result);
    for (const entry of value) result.push(cloneValue(entry, seen));
    return result as T;
  }
  const result: Record<string, unknown> = {};
  seen.set(object, result);
  for (const [key, entry] of Object.entries(value)) {
    result[key] = cloneValue(entry, seen);
  }
  return result as T;
}

export function installStructuredClone(): void {
  const runtime = globalThis as unknown as {
    structuredClone?: <T>(value: T) => T;
  };
  if (!runtime.structuredClone) {
    runtime.structuredClone = <T>(value: T): T => cloneValue(value);
  }
}
