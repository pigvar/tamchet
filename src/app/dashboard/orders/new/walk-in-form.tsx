"use client";

// Building a walk-in order, made for speed: drinks on the left, the order and payment on the
// right (below, on a phone). Tapping a drink shows all its options at once with the usual
// choices picked, so a simple drink is two taps. Nothing is saved until staff take payment.

import { useState, useTransition } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SmallCup } from "@/components/cup";
import { MAX_QUANTITY, defaultPicks, groupProblem, linePrice, pickedOptionIds, picksAreValid, togglePick, type Picks } from "@/lib/builder";
import type { CartLine } from "@/lib/cart";
import { MAX_LINES, MAX_NAME_LENGTH } from "@/lib/checkout";
import { cupLook } from "@/lib/cup";
import type { MenuDrink } from "@/lib/menu-data";
import { formatPrice, type Currency } from "@/lib/money";
import { matchLines } from "@/lib/order-lines";
import { forgetRequestId, requestIdFor } from "@/lib/order-request";
import type { PaidBy } from "@/lib/payment";
import type { WalkInError } from "@/lib/walk-in";
import { t } from "@/i18n";
import type { OwnerWords } from "@/i18n/owner";
import { placeWalkIn } from "./actions";

type Shop = { slug: string; name: string; currency: Currency; brandColour: string; logoUrl: string | null; khqrUrl: string | null };
type Props = { shop: Shop; menu: MenuDrink[]; tables: string[]; words: OwnerWords };

// The drink being chosen. index is its place in the order, or null for a new one.
type Editing = { drink: MenuDrink; picks: Picks; quantity: number; index: number | null };
type Saved = { queueNumber: number; total: number; paid: boolean; followQr: string | null };

const BIG_BUTTON = "min-h-14 rounded-full bg-ink px-5 text-lg font-bold text-white disabled:opacity-40";
const SMALL_BUTTON = "min-h-11 rounded-full border-2 border-gray-300 px-4 font-medium disabled:opacity-40";
const FIELD = "min-h-12 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-base";

export function WalkInForm({ shop, menu, tables, words: allWords }: Props) {
  const words = allWords.newOrder;
  const router = useRouter();
  const [lines, setLines] = useState<CartLine[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [table, setTable] = useState("");
  const [name, setName] = useState("");
  const [showKhqr, setShowKhqr] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [error, setError] = useState<WalkInError | "connection" | null>(null);
  const [isPending, startTransition] = useTransition();

  // Drinks that just sold out don't match the menu any more, so they drop out here.
  const { matched, dropped } = matchLines(lines, menu);
  const total = matched.reduce((sum, item) => sum + item.price, 0);
  const requestKey = `staff:${shop.slug}`;

  function changeLines(next: CartLine[]) {
    setLines(next);
    setError(null);
    setShowKhqr(false);
  }

  function startDrink(drink: MenuDrink) {
    setEditing({ drink, picks: defaultPicks(drink.groups), quantity: 1, index: null });
  }

  function keepDrink({ drink, picks, quantity, index }: Editing) {
    const line = { menuItemId: drink.id, optionIds: pickedOptionIds(drink.groups, picks), quantity };
    const current = matched.map((item) => item.line);
    changeLines(index === null ? [...current, line] : current.map((old, i) => (i === index ? line : old)));
    setEditing(null);
  }

  function editLine(index: number) {
    const { line, picks } = matched[index];
    const drink = menu.find((item) => item.id === line.menuItemId);
    if (drink) setEditing({ drink, picks, quantity: line.quantity, index });
  }

  function save(paidBy: PaidBy | null) {
    setError(null);
    const order = { table: table || null, name, paidBy, lines: matched.map((item) => item.line) };
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof placeWalkIn>>;
      try {
        result = await placeWalkIn({ ...order, requestId: requestIdFor(requestKey, order) });
      } catch (reason) {
        // The signal dropped, so we can't know if it was saved. Sending it again is safe.
        console.error("No answer after saving the walk-in order.", reason);
        setError("connection");
        return;
      }
      if (!result.ok) {
        setError(result.error);
        if (result.error === "menuChanged" || result.error === "tableGone") {
          setShowKhqr(false);
          router.refresh(); // loads the menu and tables as they are now
        }
        return;
      }
      forgetRequestId(requestKey);
      setSaved({ queueNumber: result.queueNumber, total: result.total, paid: paidBy !== null, followQr: result.followQr });
    });
  }

  function nextOrder() {
    setLines([]);
    setEditing(null);
    setTable("");
    setName("");
    setShowKhqr(false);
    setSaved(null);
    router.refresh(); // the menu may have changed since the last order
  }

  if (saved) {
    const amount = formatPrice(saved.total, shop.currency);
    return (
      <div role="status" className="mx-auto flex w-full max-w-md flex-col items-center gap-4 rounded-2xl bg-soft p-6 text-center">
        <p className="text-lg">{words.number}</p>
        <p className="text-9xl leading-none font-bold">{saved.queueNumber}</p>
        <p className={`rounded-full px-4 py-1 text-lg font-bold ${saved.paid ? "bg-green-700 text-white" : "bg-amber-100 text-amber-900"}`}>
          {t(saved.paid ? words.paid : words.notPaid, { amount })}
        </p>
        {/* Optional for the customer: the number alone is enough */}
        {saved.followQr ? (
          <div className="flex flex-col items-center gap-2">
            <Image src={saved.followQr} alt={words.followQr} width={208} height={208} unoptimized className="h-52 w-52 rounded-xl bg-white" />
            <p className="text-sm">{words.followQr}</p>
          </div>
        ) : null}
        <button type="button" onClick={nextOrder} className={`${BIG_BUTTON} w-full`}>
          {words.next}
        </button>
        <Link href="/dashboard/orders" className={`${SMALL_BUTTON} flex items-center`}>
          {words.backToOrders}
        </Link>
      </div>
    );
  }

  const errorWords = error === null || error === "menuChanged" ? null : error === "connection" || error === "tableGone" ? words[error] : allWords.errors[error];

  return (
    <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_22rem]">
      {/* Drinks, or the drink being chosen */}
      <section className="flex flex-col gap-3">
        {editing ? (
          <DrinkOptions key={`${editing.drink.id}-${editing.index}`} editing={editing} shop={shop} words={words} onChange={setEditing} onKeep={keepDrink} onClose={() => setEditing(null)} />
        ) : menu.length === 0 ? (
          <p className="text-gray-600">{words.emptyMenu}</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {menu.map((drink) => (
              <li key={drink.id}>
                <button
                  type="button"
                  onClick={() => startDrink(drink)}
                  disabled={matched.length >= MAX_LINES}
                  className="flex h-full min-h-24 w-full flex-col justify-between gap-2 rounded-2xl bg-soft p-4 text-left active:opacity-70 disabled:opacity-40"
                >
                  <span className="text-lg leading-snug font-bold">{drink.name}</span>
                  <span>{formatPrice(drink.base_price, shop.currency)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* The order so far, and payment */}
      <section id="order" className="flex flex-col gap-3 rounded-2xl border-2 border-gray-300 p-4 md:sticky md:top-4">
        <h2 className="text-xl font-bold">{words.order}</h2>
        {dropped > 0 ? <p className="rounded-xl bg-amber-100 p-3 text-amber-900">{words.someRemoved}</p> : null}
        {matched.length === 0 ? <p className="text-gray-600">{words.emptyOrder}</p> : null}
        <ul className="flex flex-col gap-3 md:max-h-[40svh] md:overflow-y-auto">
          {matched.map((item, index) => (
            <li key={index} className="border-b border-gray-200 pb-2">
              <div className="flex justify-between gap-2 font-bold">
                <p>
                  {item.line.quantity} × {item.drinkName}
                </p>
                <p>{formatPrice(item.price, shop.currency)}</p>
              </div>
              {item.optionNames.length > 0 ? <p className="text-sm text-gray-700">{item.optionNames.join(", ")}</p> : null}
              <div className="flex gap-1">
                <button type="button" onClick={() => editLine(index)} disabled={isPending} className="min-h-11 pr-3 font-medium underline">
                  {words.edit}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    changeLines(matched.map((other) => other.line).filter((_, i) => i !== index));
                    setEditing(null); // its place in the order may have moved
                  }}
                  disabled={isPending}
                  className="min-h-11 px-3 font-medium text-red-700"
                >
                  {words.remove}
                </button>
              </div>
            </li>
          ))}
        </ul>

        {matched.length > 0 ? (
          <>
            <p className="flex justify-between text-2xl font-bold">
              <span>{words.total}</span>
              <span>{formatPrice(total, shop.currency)}</span>
            </p>
            {errorWords ? (
              <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">
                {errorWords}
              </p>
            ) : null}

            {/* No payment while a drink is still open, or that drink would be left out */}
            {editing ? null : showKhqr && shop.khqrUrl ? (
              <div className="flex flex-col items-center gap-3 text-center">
                <Image src={shop.khqrUrl} alt="KHQR" width={320} height={320} unoptimized className="w-full max-w-80 rounded-xl bg-white object-contain" />
                <p className="text-sm">{words.khqrShow}</p>
                <button type="button" onClick={() => save("khqr")} disabled={isPending} className={`${BIG_BUTTON} w-full`}>
                  {isPending ? words.saving : words.khqrReceived}
                </button>
                <button type="button" onClick={() => setShowKhqr(false)} disabled={isPending} className={SMALL_BUTTON}>
                  {words.back}
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {tables.length > 0 ? (
                    <select aria-label={words.table} value={table} onChange={(event) => setTable(event.target.value)} className={FIELD}>
                      <option value="">{words.takeaway}</option>
                      {tables.map((label) => (
                        <option key={label} value={label}>
                          {words.table} {label}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <input aria-label={words.customerName} placeholder={words.customerName} value={name} maxLength={MAX_NAME_LENGTH} onChange={(event) => setName(event.target.value)} className={FIELD} />
                </div>
                <button type="button" onClick={() => save("cash")} disabled={isPending} className={BIG_BUTTON}>
                  {isPending ? words.saving : words.cash}
                </button>
                {/* With no QR uploaded, the shop may still have a printed one at the counter */}
                <button
                  type="button"
                  onClick={() => (shop.khqrUrl ? setShowKhqr(true) : save("khqr"))}
                  disabled={isPending}
                  className="min-h-14 rounded-full border-2 border-ink px-5 text-lg font-bold disabled:opacity-40"
                >
                  {shop.khqrUrl ? words.khqr : words.khqrReceived}
                </button>
                <button type="button" onClick={() => save(null)} disabled={isPending} className="min-h-11 font-medium underline disabled:opacity-40">
                  {words.payLater}
                </button>
              </>
            )}
          </>
        ) : null}
      </section>

      {/* On a phone the order is below the drinks, so keep the total in view */}
      {matched.length > 0 && !editing && !showKhqr ? (
        <a href="#order" className="sticky bottom-3 flex min-h-13 items-center justify-between rounded-full border-2 border-ink bg-white px-5 font-bold md:hidden">
          <span>
            {words.order} ({matched.reduce((sum, item) => sum + item.line.quantity, 0)})
          </span>
          <span>{formatPrice(total, shop.currency)}</span>
        </a>
      ) : null}
    </div>
  );
}

type OptionsProps = {
  editing: Editing;
  shop: Shop;
  words: OwnerWords["newOrder"];
  onChange: (editing: Editing) => void;
  onKeep: (editing: Editing) => void;
  onClose: () => void;
};

// All the options of one drink at once.
function DrinkOptions({ editing, shop, words, onChange, onKeep, onClose }: OptionsProps) {
  const { drink, picks, quantity } = editing;
  const setQuantity = (next: number) => onChange({ ...editing, quantity: Math.min(MAX_QUANTITY, Math.max(1, next)) });

  return (
    <div className="flex flex-col gap-4 rounded-2xl border-2 border-gray-300 p-4">
      <div className="flex items-center gap-4">
        <div className="flex h-32 w-20 shrink-0 items-center justify-center rounded-xl p-2" style={{ backgroundColor: shop.brandColour }}>
          <SmallCup look={cupLook(drink.groups, picks)} brandColour={shop.brandColour} logoUrl={shop.logoUrl} shopName={shop.name} className="h-full w-full" />
        </div>
        <h2 className="flex-1 text-xl leading-snug font-bold">{drink.name}</h2>
        <button type="button" onClick={onClose} className={`${SMALL_BUTTON} self-start`}>
          {words.close}
        </button>
      </div>

      {drink.groups.map((group) => {
        const picked = picks[group.id] ?? [];
        const full = group.max_select > 1 && picked.length >= group.max_select;
        return (
          <fieldset key={group.id}>
            <legend className="mb-1.5 font-medium">
              {group.name}
              {groupProblem(group, picked) === "tooFew" ? (
                <span className="ml-2 text-red-700">{t(words.pickMore, { n: String(group.min_select) })}</span>
              ) : null}
            </legend>
            <div className="flex flex-wrap gap-2">
              {group.options.map((option) => {
                const isPicked = picked.includes(option.id);
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={isPicked}
                    disabled={full && !isPicked}
                    onClick={() => onChange({ ...editing, picks: togglePick(picks, group, option.id) })}
                    className={`min-h-12 rounded-xl px-4 font-semibold disabled:opacity-40 ${isPicked ? "bg-ink text-white" : "bg-soft"}`}
                  >
                    {option.name}
                    {option.extra_price > 0 ? <span className="ml-1.5 text-sm font-normal">+{formatPrice(option.extra_price, shop.currency)}</span> : null}
                  </button>
                );
              })}
            </div>
          </fieldset>
        );
      })}

      {/* Stays in view when a drink has many options */}
      <div className="sticky bottom-0 flex gap-2 bg-white py-2">
        <div className="flex items-center rounded-full border-2 border-gray-300">
          <button type="button" onClick={() => setQuantity(quantity - 1)} aria-label={words.less} className="h-13 w-12 text-2xl">
            −
          </button>
          <span className="w-7 text-center text-lg font-bold">{quantity}</span>
          <button type="button" onClick={() => setQuantity(quantity + 1)} aria-label={words.more} className="h-13 w-12 text-2xl">
            +
          </button>
        </div>
        <button type="button" onClick={() => onKeep(editing)} disabled={!picksAreValid(drink.groups, picks)} className={`${BIG_BUTTON} flex flex-1 items-center justify-between`}>
          <span>{editing.index === null ? words.addToOrder : words.saveChanges}</span>
          <span>{formatPrice(linePrice(drink.base_price, drink.groups, picks, quantity), shop.currency)}</span>
        </button>
      </div>
    </div>
  );
}
