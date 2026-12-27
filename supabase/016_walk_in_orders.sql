-- TamChet issue #61: walk-in orders, added by staff at the counter
-- Run once in Supabase SQL Editor, after 015 and BEFORE the new website code goes live.
-- The old website code keeps working with it. Safe to run again. It deletes nothing.

begin;

-- 1. Where an order came from
alter table public.orders add column if not exists source text not null default 'customer';
alter table public.orders drop constraint if exists orders_source_check;
alter table public.orders add constraint orders_source_check check (source in ('customer', 'staff'));

-- 2. Saving an order (from 014). New: staff can add one, with "source": "staff".
--    Prices, option rules, queue numbers and "sent twice" are the same for both.
--    Different for staff: must be signed in as this shop's owner, works while the shop is
--    closed, no phone number, no limit on unpaid orders, and it can be saved as paid.
create or replace function public.place_order(p_order jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop public.shops%rowtype;
  v_today date := (now() at time zone 'Asia/Phnom_Penh')::date;
  v_type text := p_order->>'orderType';
  v_payment text := p_order->>'payment';
  v_phone text := nullif(btrim(coalesce(p_order->>'phone', '')), '');
  v_request text := p_order->>'requestId';
  v_staff boolean := coalesce(p_order->>'source', '') = 'staff';  -- a walk-in order
  v_paid_by text := p_order->>'paidBy';                           -- walk-in only: already paid
  v_existing public.orders%rowtype;
  v_name text := nullif(left(btrim(coalesce(p_order->>'name', '')), 40), '');
  v_pickup text := p_order->>'pickupAt';
  v_lines jsonb := p_order->'lines';
  v_table_id uuid;
  v_pickup_at timestamptz;
  v_order_id uuid;
  v_queue int;
  v_total int := 0;
  v_line jsonb;
  v_item public.menu_items%rowtype;
  v_qty int;
  v_option_ids uuid[];
  v_extra int;
  v_line_total int;
  v_order_item_id uuid;
begin
  -- The shop
  select * into v_shop from public.shops where slug = p_order->>'slug';
  if not found then raise exception 'tamchet:errorGeneric'; end if;

  -- Walk-in orders come from the shop itself, so only its owner's login may send them.
  if v_staff and (select auth.uid()) is distinct from v_shop.owner_id then
    raise exception 'tamchet:logInAgain';
  end if;
  if v_paid_by is not null and (not v_staff or v_paid_by not in ('cash', 'khqr')) then
    raise exception 'tamchet:errorPayment';
  end if;

  -- One order at a time per shop, so two copies sent together can't both be saved,
  -- and the limits below can't be passed by sending many at once.
  perform pg_advisory_xact_lock(hashtextextended('tamchet:place_order:' || v_shop.id::text, 0));

  -- The same request again (weak signal, second tap): give back the order it already made.
  -- Checked before anything else, so it works even if the shop has closed since.
  if v_request is not null then
    if v_request !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then raise exception 'tamchet:errorGeneric'; end if;
    select * into v_existing from public.orders where shop_id = v_shop.id and request_id = v_request::uuid;
    if found then
      return jsonb_build_object('orderId', v_existing.id, 'queueNumber', v_existing.queue_number, 'total', v_existing.total);
    end if;
  end if;

  -- "Closed" stops online orders only. Staff at the counter can still add one.
  if not v_shop.is_open and not v_staff then raise exception 'tamchet:closed'; end if;

  -- Dine-in at a real table of this shop, or pickup now or at a time today
  if v_type = 'dine_in' then
    select id into v_table_id from public.dining_tables
      where shop_id = v_shop.id and label = p_order->>'table';
    if v_table_id is null then raise exception 'tamchet:errorTable'; end if;
  elsif v_type = 'pickup' then
    if v_pickup is not null then
      if v_pickup !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'tamchet:errorTime'; end if;
      v_pickup_at := (v_today + v_pickup::time) at time zone 'Asia/Phnom_Penh';
      if v_pickup_at < date_trunc('minute', now()) + interval '10 minutes' then
        raise exception 'tamchet:errorTime';
      end if;
    end if;
  else
    raise exception 'tamchet:errorGeneric';
  end if;

  -- Phone as 0 + 8 or 9 digits (the website tidies it first). Optional at a table,
  -- and for walk-in orders.
  if v_phone is null then
    if v_type <> 'dine_in' and not v_staff then raise exception 'tamchet:errorPhone'; end if;
  elsif v_phone !~ '^0[0-9]{8,9}$' then
    raise exception 'tamchet:errorPhone';
  end if;

  -- Fake orders: at most 3 open unpaid orders per phone, and 10 per table
  if not v_staff and ((select count(*) from public.orders o
       where o.shop_id = v_shop.id and o.customer_phone = v_phone and o.payment_status = 'unpaid'
         and o.status in ('new', 'making', 'ready') and o.created_at > now() - interval '24 hours') >= 3
     or (select count(*) from public.orders o
       where o.shop_id = v_shop.id and o.table_id = v_table_id and o.payment_status = 'unpaid'
         and o.status in ('new', 'making', 'ready') and o.created_at > now() - interval '24 hours') >= 10) then
    raise exception 'tamchet:errorTooMany';
  end if;

  -- KHQR only if the shop uploaded one
  if v_payment = 'counter' then null;
  elsif v_payment = 'khqr' and v_shop.khqr_url is not null then null;
  else raise exception 'tamchet:errorPayment';
  end if;

  -- 1 to 20 lines
  if jsonb_typeof(v_lines) is distinct from 'array'
     or jsonb_array_length(v_lines) not between 1 and 20 then
    raise exception 'tamchet:errorCart';
  end if;

  -- Queue number and the order itself. The total is filled in after the lines.
  v_queue := public.next_queue_number(v_shop.id);
  insert into public.orders (shop_id, order_date, queue_number, order_type, table_id, pickup_at,
                             customer_name, customer_phone, payment_method, request_id, total, source, alert_sent_at)
  values (v_shop.id, v_today, v_queue, v_type, v_table_id, v_pickup_at,
          v_name, v_phone, v_payment, v_request::uuid, 0,
          case when v_staff then 'staff' else 'customer' end,
          -- The shop doesn't need a Telegram message about its own order
          case when v_staff then now() end)
  returning id into v_order_id;

  for v_line in select value from jsonb_array_elements(v_lines) loop
    -- The drink: this shop's, and available
    select * into v_item from public.menu_items
      where id = (v_line->>'menuItemId')::uuid and shop_id = v_shop.id and is_available;
    if not found then raise exception 'tamchet:errorCart'; end if;

    -- Quantity 1 to 20
    if jsonb_typeof(v_line->'quantity') is distinct from 'number' then raise exception 'tamchet:errorCart'; end if;
    v_qty := (v_line->>'quantity')::int;
    if v_qty not between 1 and 20 then raise exception 'tamchet:errorCart'; end if;

    -- Option ids: a list of at most 40, no repeats
    if jsonb_typeof(v_line->'optionIds') is distinct from 'array'
       or jsonb_array_length(v_line->'optionIds') > 40 then
      raise exception 'tamchet:errorCart';
    end if;
    select coalesce(array_agg(x::uuid), '{}') into v_option_ids
      from jsonb_array_elements_text(v_line->'optionIds') as x;
    if cardinality(v_option_ids) <> (select count(distinct o) from unnest(v_option_ids) as o) then
      raise exception 'tamchet:errorCart';
    end if;

    -- Every option must be an available option of this drink
    if exists (
      select 1 from unnest(v_option_ids) as picked(id)
      where not exists (
        select 1 from public.options o
        join public.option_groups g on g.id = o.option_group_id
        where o.id = picked.id and o.is_available
          and g.menu_item_id = v_item.id and g.shop_id = v_shop.id
      )
    ) then
      raise exception 'tamchet:errorCart';
    end if;

    -- Every group of this drink: number of picks between min_select and max_select
    if exists (
      select 1 from public.option_groups g
      where g.menu_item_id = v_item.id
        and (select count(*) from public.options o
             where o.option_group_id = g.id and o.id = any (v_option_ids))
            not between g.min_select and g.max_select
    ) then
      raise exception 'tamchet:errorCart';
    end if;

    -- Price from the database: (base + extras) x quantity
    select coalesce(sum(extra_price), 0) into v_extra from public.options where id = any (v_option_ids);
    v_line_total := (v_item.base_price + v_extra) * v_qty;
    v_total := v_total + v_line_total;

    -- Save the line with copies of the names and prices
    insert into public.order_items (shop_id, order_id, menu_item_id, item_name, base_price, quantity, line_total)
    values (v_shop.id, v_order_id, v_item.id, v_item.name, v_item.base_price, v_qty, v_line_total)
    returning id into v_order_item_id;

    insert into public.order_item_options (shop_id, order_item_id, option_id, group_name, option_name, extra_price)
    select v_shop.id, v_order_item_id, o.id, g.name, o.name, o.extra_price
    from public.options o
    join public.option_groups g on g.id = o.option_group_id
    where o.id = any (v_option_ids)
    order by g.sort_order, o.sort_order;
  end loop;

  update public.orders set total = v_total where id = v_order_id;

  -- Paid at the counter. Done last, so the wait guess counts this order's drinks.
  if v_paid_by is not null then
    update public.orders set payment_status = 'paid', paid_by = v_paid_by where id = v_order_id;
  end if;

  return jsonb_build_object('orderId', v_order_id, 'queueNumber', v_queue, 'total', v_total);
exception
  -- A broken id or number in what the phone sent
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'tamchet:errorCart';
end;
$$;

-- Customers (not signed in) may call it. It checks everything itself.
revoke execute on function public.place_order(jsonb) from public;
grant execute on function public.place_order(jsonb) to anon, authenticated;

commit;
