// One id per order, made on the phone (issue #43). If the signal drops and the customer
// sends the same order again, it goes out with the same id, and the database gives back
// the first order instead of saving a second one. A changed order gets a new id.
// "key" keeps orders apart: the shop's slug for customers, and its own key for staff.

type Saved = { id: string; order: string; at: number };

// Kept until the tab closes, so it survives a page reload. After 30 minutes the same
// drinks are more likely a new order than another try.
const KEEP_MS = 30 * 60 * 1000;

function storageKey(key: string) {
  return `tamchet:request:${key}`;
}

// crypto.randomUUID is missing on older phones, so the id is made from random bytes.
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

// For browsers that block storage: enough for a second tap, but not for a page reload.
const memory = new Map<string, Saved>();

function read(key: string): Saved | null {
  try {
    const text = window.sessionStorage.getItem(storageKey(key));
    return text ? (JSON.parse(text) as Saved) : (memory.get(key) ?? null);
  } catch {
    return memory.get(key) ?? null;
  }
}

export function requestIdFor(key: string, order: object): string {
  const text = JSON.stringify(order);
  const saved = read(key);
  if (saved && saved.order === text && Date.now() - saved.at < KEEP_MS) return saved.id;

  const next: Saved = { id: newId(), order: text, at: Date.now() };
  memory.set(key, next);
  try {
    window.sessionStorage.setItem(storageKey(key), JSON.stringify(next));
  } catch {
    // Storage is blocked: the copy in memory is used.
  }
  return next.id;
}

// After the shop has the order, so ordering the same drinks again is a new order.
export function forgetRequestId(key: string) {
  memory.delete(key);
  try {
    window.sessionStorage.removeItem(storageKey(key));
  } catch {
    // Storage is blocked: there was nothing saved there.
  }
}
