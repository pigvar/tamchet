"use client";

// The customer's orders at the top of the menu, so they can always get back to them.
// The phone remembers which orders are theirs (src/lib/my-orders.ts).

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatPrice, type Currency } from "@/lib/money";
import { isGoing, readMyOrders, type MyOrder } from "@/lib/my-orders";
import type { OrderStatusView } from "@/lib/order-status";
import { shopLink } from "@/lib/links";
import { t, type Dictionary } from "@/i18n";

type Props = {
  slug: string;
  currency: Currency;
  words: Dictionary;
  keep: { table: string | null; lang: string | null };
};

// view: null means the shop could not be reached yet, so only the number is shown.
type Row = MyOrder & { view: OrderStatusView | null };

const CHECK_MS = 15_000;

export function MyOrders({ slug, currency, words, keep }: Props) {
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function check() {
      clearTimeout(timer);
      const saved = readMyOrders(slug);
      if (saved.length === 0) return;
      // Loaded only when needed, so the menu stays light for a first visit.
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const answers = await Promise.all(
        saved.map((order) => supabase.rpc("get_order_status", { p_slug: slug, p_order_id: order.id })),
      );
      if (!current) return;

      setRows((before) =>
        saved.flatMap((order, index) => {
          const { data, error } = answers[index];
          // Weak signal: keep what was shown before.
          if (error) return [{ ...order, view: before.find((row) => row.id === order.id)?.view ?? null }];
          return data ? [{ ...order, view: data as OrderStatusView }] : [];
        }),
      );
      const waiting = answers.some(({ data, error }) => error || (data && isGoing(data as OrderStatusView)));
      clearTimeout(timer);
      if (waiting) timer = setTimeout(refresh, CHECK_MS);
    }
    function refresh() {
      check().catch((error: unknown) => {
        console.warn("Could not check the orders, trying again soon.", error);
        if (current) timer = setTimeout(refresh, CHECK_MS);
      });
    }
    function onVisible() {
      if (document.visibilityState === "visible") refresh();
    }

    refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      current = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [slug]);

  if (rows.length === 0) return null;

  const statusWords: Record<OrderStatusView["status"], string> = {
    new: words.statusNew,
    making: words.statusMaking,
    ready: words.statusReady,
    done: words.statusDone,
    not_collected: words.statusNotCollected,
    cancelled: words.statusCancelled,
  };

  // What the customer should know first: money to get back, then paying, then the drinks.
  function line(view: OrderStatusView): string {
    if (view.status === "cancelled" && view.paymentStatus === "paid") {
      return t(words.refundTitle, { amount: formatPrice(view.total, currency) });
    }
    if (view.status === "new" && view.orderType === "pickup" && view.paymentStatus === "unpaid") return words.payToStart;
    return statusWords[view.status];
  }

  const going = (row: Row) => !row.view || isGoing(row.view);
  const sorted = [...rows.filter(going), ...rows.filter((row) => !going(row))];

  return (
    <section className="flex flex-col gap-2 pb-2">
      <h2 className="text-xl leading-normal font-bold">{words.yourOrder}</h2>
      {sorted.map((row) => (
        <Link
          key={row.id}
          href={shopLink(slug, `/order/${row.id}`, keep)}
          className={`flex min-h-16 items-center gap-3 rounded-2xl px-4 py-2 active:opacity-70 ${
            row.view?.status === "ready" ? "bg-green-700 text-white" : going(row) ? "bg-ink text-white" : "bg-soft text-gray-600"
          }`}
        >
          <span className="min-w-10 text-center text-3xl font-bold">{row.number}</span>
          <span className="min-w-0 flex-1 text-sm font-semibold">{row.view ? line(row.view) : words.orderStatus}</span>
          <span aria-hidden="true">→</span>
        </Link>
      ))}
    </section>
  );
}
