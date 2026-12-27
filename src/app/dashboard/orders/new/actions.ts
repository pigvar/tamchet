"use server";

// Saves a walk-in order that staff built at the counter. It uses the same database function
// as customers (place_order), which works out the price and checks every option again.
// The function only accepts it from this shop's own login (supabase/016_walk_in_orders.sql).

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { checkWalkIn, type WalkInError } from "@/lib/walk-in";

export type WalkInResult = { ok: true; queueNumber: number; total: number } | { ok: false; error: WalkInError };

export async function placeWalkIn(input: unknown): Promise<WalkInResult> {
  const order = checkWalkIn(input);
  if (!order) return { ok: false, error: "generic" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "logInAgain" };
  const { data: shop } = await supabase.from("shops").select("slug").eq("owner_id", user.id).maybeSingle();
  if (!shop) return { ok: false, error: "createShopFirst" };

  const { data, error } = await supabase.rpc("place_order", {
    p_order: {
      ...order,
      slug: shop.slug,
      source: "staff",
      orderType: order.table ? "dine_in" : "pickup",
      payment: "counter",
    },
  });
  if (error || !data) {
    if (error?.message === "tamchet:errorCart") return { ok: false, error: "menuChanged" };
    if (error?.message === "tamchet:errorTable") return { ok: false, error: "tableGone" };
    if (error?.message === "tamchet:logInAgain") return { ok: false, error: "logInAgain" };
    console.error(`Could not save a walk-in order: ${error?.message ?? "no answer"}`);
    return { ok: false, error: "generic" };
  }

  revalidatePath("/dashboard/orders");
  const saved = data as { queueNumber: number; total: number };
  return { ok: true, queueNumber: saved.queueNumber, total: saved.total };
}
