// What the staff's screen sends for a walk-in order, and the check on its shape.
// Like a customer's order it never holds a price.

import type { OwnerError } from "@/i18n/owner";
import { MAX_NAME_LENGTH, checkLines, type CheckoutRequest } from "./checkout";
import { isUuid } from "./menu";
import { isPaidBy, type PaidBy } from "./payment";

export type WalkInRequest = {
  table: string | null; // null = takeaway
  name: string;
  paidBy: PaidBy | null; // null = pay later
  requestId: string;
  lines: CheckoutRequest["lines"];
};

export type WalkInError = Extract<OwnerError, "generic" | "logInAgain" | "createShopFirst"> | "menuChanged" | "tableGone";

export function checkWalkIn(input: unknown): WalkInRequest | null {
  if (typeof input !== "object" || input === null) return null;
  const data = input as Record<string, unknown>;
  const lines = checkLines(data.lines);
  if (!lines) return null;
  if (typeof data.requestId !== "string" || !isUuid(data.requestId)) return null;
  if (data.table !== null && typeof data.table !== "string") return null;
  if (data.paidBy !== null && !isPaidBy(data.paidBy)) return null;
  const name = (typeof data.name === "string" ? data.name : "").trim().slice(0, MAX_NAME_LENGTH);
  return { table: data.table || null, name, paidBy: data.paidBy, requestId: data.requestId, lines };
}
