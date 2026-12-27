// The customer's own orders, remembered on their phone so the menu can show the way back
// to them. No login: only the order's id and number are kept, and the status is asked for.

import { isFinal, type OrderStatusView } from "./order-status";

export type MyOrder = { id: string; number: number; at: number };

// Long enough for the same day. Queue numbers start again the next day.
const KEEP_MS = 12 * 60 * 60 * 1000;
const MAX_ORDERS = 5;

function storageKey(slug: string) {
  return `tamchet:orders:${slug}`;
}

// Newest first, without the old ones.
export function readMyOrders(slug: string): MyOrder[] {
  try {
    const orders = JSON.parse(window.localStorage.getItem(storageKey(slug)) ?? "[]");
    return Array.isArray(orders) ? (orders as MyOrder[]).filter((order) => Date.now() - order.at < KEEP_MS) : [];
  } catch {
    return []; // Storage is blocked or unreadable: the menu just shows no orders.
  }
}

// Called by the order page, so an order opened from a link or a QR code is remembered too.
export function rememberOrder(slug: string, id: string, number: number) {
  const orders = readMyOrders(slug);
  if (orders.some((order) => order.id === id)) return;
  try {
    const next = [{ id, number, at: Date.now() }, ...orders].slice(0, MAX_ORDERS);
    window.localStorage.setItem(storageKey(slug), JSON.stringify(next));
  } catch (error) {
    console.warn("This phone can't remember the order.", error);
  }
}

// Still something to wait for: the drinks, or money to get back.
export function isGoing(order: Pick<OrderStatusView, "status" | "paymentStatus">): boolean {
  return !isFinal(order.status) || (order.status === "cancelled" && order.paymentStatus === "paid");
}
