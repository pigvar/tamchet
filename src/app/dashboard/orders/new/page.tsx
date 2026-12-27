// Staff add a walk-in order: /dashboard/orders/new. The server loads the shop's menu and
// tables; WalkInForm (in the browser) builds the order and saves it.

import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadMenu } from "@/lib/menu-data";
import type { Currency } from "@/lib/money";
import { getOwnerLang } from "@/lib/owner-lang";
import { getOwnerWords } from "@/i18n/owner";
import { OwnerLangToggle } from "../../../lang/owner-lang-toggle";
import { WalkInForm } from "./walk-in-form";

async function NewOrder() {
  await connection();
  const lang = await getOwnerLang();
  const words = getOwnerWords(lang);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: shop } = await supabase
    .from("shops")
    .select("id, name, slug, logo_url, brand_color, currency, khqr_url")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!shop) redirect("/dashboard");

  const [menu, { data: tables }] = await Promise.all([
    loadMenu(supabase, shop.id),
    supabase.from("dining_tables").select("label").eq("shop_id", shop.id).order("sort_order"),
  ]);

  return (
    <div lang={lang} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <Link href="/dashboard/orders" className="flex min-h-11 items-center font-medium">
          {words.newOrder.backToOrders}
        </Link>
        <OwnerLangToggle lang={lang} from="/dashboard/orders/new" />
      </div>
      <h1 className="text-2xl font-bold">{words.newOrder.title}</h1>
      <WalkInForm
        shop={{
          slug: shop.slug,
          name: shop.name,
          currency: shop.currency as Currency,
          brandColour: shop.brand_color,
          logoUrl: shop.logo_url,
          khqrUrl: shop.khqr_url,
        }}
        menu={menu}
        tables={(tables ?? []).map((table) => table.label)}
        words={words}
      />
    </div>
  );
}

export default function NewOrderPage() {
  return (
    // Light page with dark text even in dark mode, like the order screen.
    <div className="min-h-screen bg-white text-gray-900" style={{ colorScheme: "light" }}>
      <main className="mx-auto flex max-w-6xl flex-col gap-4 p-4">
        <Suspense fallback={<p className="text-gray-500">…</p>}>
          <NewOrder />
        </Suspense>
      </main>
    </div>
  );
}
