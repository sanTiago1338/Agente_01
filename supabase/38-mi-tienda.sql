-- ============================================================
-- TIAGO STORE · 38. Mi tienda: lo que antes estaba fijo en el código
-- ============================================================
-- El panel tiene una sección "Mi tienda" (admin/js/admin-tienda.js) para
-- cambiar sin tocar código:
--   · el WhatsApp de la tienda, el grupo, la comunidad y el correo;
--   · la foto del QR del banco;
--   · la barra de arriba y el cartel de "Se buscan agentes";
--   · los banners del inicio;
--   · el tema de temporada (por fechas, siempre Navidad o apagado);
--   · el descuento combo;
--   · los montos y los límites de "Recargar mi billetera".
--
-- Todo vive en UNA fila (config_tienda), cerrada para todos. La tienda la
-- lee con config_tienda() (solo lo público) y el panel la cambia con
-- guardar_config_tienda(), que revisa cada dato. Lo que no se guardó
-- todavía sale de config_tienda_defecto(): lo mismo que estaba escrito en
-- el código, así nada cambia hasta que lo cambies vos.
-- ============================================================

create table if not exists public.config_tienda (
  id              smallint primary key default 1 check (id = 1),
  datos           jsonb not null default '{}'::jsonb,
  actualizado_en  timestamptz not null default now(),
  actualizado_por text
);
alter table public.config_tienda enable row level security;
revoke all on public.config_tienda from anon, authenticated;
insert into public.config_tienda (id, datos) values (1, '{}'::jsonb) on conflict (id) do nothing;


-- Lo que estaba escrito en el código
create or replace function public.config_tienda_defecto()
returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object(
    'whatsapp',  '59157707335',
    'grupo',     'https://chat.whatsapp.com/IeIoTUORughHVdRPwDahYl',
    'comunidad', 'https://chat.whatsapp.com/CMFw2QKU8Pn4Tl2LFnG0uk',
    'correo',    'alfredomendita1011@gmail.com',
    'qr_bs',     null,
    'barra',     'TIAGO STORE · Entrega de 5 a 30 min · Precios en Bolivianos · Soporte 24/7',
    'promo',     jsonb_build_object(
                   'activo',  true,
                   'titulo',  'SE BUSCAN AGENTES DISTRIBUIDORES',
                   'texto',   'Gana dinero revendiendo nuestros servicios. ¡Contáctanos!',
                   'boton',   'Más info',
                   'mensaje', 'Hola! Me interesa ser agente distribuidor'),
    'tema',      'auto',
    'combo',     4,
    'billetera', jsonb_build_object('montos', jsonb_build_array(10, 20, 50, 100, 200),
                                    'minimo', 10, 'maximo', 2000),
    'banners',   null);
$$;


-- Lo que lee la tienda (todo es público: ya se ve en la página)
create or replace function public.config_tienda()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.config_tienda_defecto()
         || coalesce((select c.datos from public.config_tienda c where c.id = 1), '{}'::jsonb)
         -- Cuándo la guardaste por última vez (null: nunca, va de fábrica)
         || jsonb_build_object('actualizado_en',
              (select case when c.datos <> '{}'::jsonb then c.actualizado_en end
               from public.config_tienda c where c.id = 1));
$$;

revoke execute on function public.config_tienda() from public;
grant  execute on function public.config_tienda() to anon, authenticated;
revoke execute on function public.config_tienda_defecto() from public, anon, authenticated;


-- Un texto limpio: sin caracteres de control ni < >, recortado
create or replace function public.texto_limpio(p text, p_max integer)
returns text
language sql
immutable
set search_path = public
as $$
  select left(btrim(regexp_replace(regexp_replace(coalesce(p, ''), '[[:cntrl:]]', ' ', 'g'), '[<>]', '', 'g')), p_max);
$$;
revoke execute on function public.texto_limpio(text, integer) from public, anon, authenticated;


-- ------------------------------------------------------------
-- guardar_config_tienda: solo el panel, y revisando cada dato
-- ------------------------------------------------------------
-- Recibe la configuración entera (la que muestra el panel) y guarda lo
-- que está bien escrito. Lo que no, devuelve un error que dice qué.
create or replace function public.guardar_config_tienda(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  d        jsonb := public.config_tienda_defecto();
  v        jsonb := '{}'::jsonb;
  v_wa     text;
  v_url    text;
  v_txt    text;
  v_num    numeric;
  v_min    numeric;
  v_max    numeric;
  v_montos jsonb := '[]'::jsonb;
  v_ban    jsonb := '[]'::jsonb;
  b        jsonb;
  x        jsonb;
  c_prefijo_qr constant text := 'https://doydkjztynjqecwdvoto.supabase.co/storage/v1/object/public/imagenes/';
begin
  if not public.es_admin() then
    raise exception 'Solo para el panel' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'No llegó nada para guardar' using errcode = '22023';
  end if;

  -- Contacto
  v_wa := public.wa_normal(p->>'whatsapp');
  if v_wa is null or v_wa !~ '^[0-9]{10,15}$' then
    raise exception 'El WhatsApp de la tienda no es un número válido' using errcode = '22023';
  end if;
  v := v || jsonb_build_object('whatsapp', v_wa);

  foreach v_txt in array array['grupo', 'comunidad'] loop
    v_url := btrim(coalesce(p->>v_txt, ''));
    if v_url <> '' and v_url !~ '^https://(chat\.whatsapp\.com|whatsapp\.com/channel)/[A-Za-z0-9]{6,60}$' then
      raise exception 'El enlace del % tiene que ser de WhatsApp (https://chat.whatsapp.com/…)',
        case when v_txt = 'grupo' then 'grupo' else 'canal o comunidad' end using errcode = '22023';
    end if;
    v := v || jsonb_build_object(v_txt, v_url);
  end loop;

  v_txt := lower(btrim(coalesce(p->>'correo', '')));
  if v_txt <> '' and (length(v_txt) > 120 or v_txt !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$') then
    raise exception 'El correo de contacto no está bien escrito' using errcode = '22023';
  end if;
  v := v || jsonb_build_object('correo', v_txt);

  -- El QR del banco: una foto subida desde el panel, o el de siempre
  v_url := nullif(btrim(coalesce(p->>'qr_bs', '')), '');
  if v_url is not null and (left(v_url, length(c_prefijo_qr)) <> c_prefijo_qr or v_url ~ '[[:space:]<>"]') then
    raise exception 'El QR tiene que ser una foto subida desde el panel' using errcode = '22023';
  end if;
  v := v || jsonb_build_object('qr_bs', v_url);

  -- Avisos
  v := v || jsonb_build_object('barra', public.texto_limpio(p->>'barra', 160));
  x := coalesce(p->'promo', '{}'::jsonb);
  v := v || jsonb_build_object('promo', jsonb_build_object(
    'activo',  coalesce((x->>'activo')::boolean, false),
    'titulo',  public.texto_limpio(x->>'titulo', 60),
    'texto',   public.texto_limpio(x->>'texto', 140),
    'boton',   coalesce(nullif(public.texto_limpio(x->>'boton', 20), ''), 'Más info'),
    'mensaje', public.texto_limpio(x->>'mensaje', 200)));

  -- Tema
  v_txt := coalesce(p->>'tema', 'auto');
  if v_txt not in ('auto', 'navidad', 'normal') then v_txt := 'auto'; end if;
  v := v || jsonb_build_object('tema', v_txt);

  -- Descuento combo (0 = sin descuento)
  v_num := round(coalesce(nullif(p->>'combo', '')::numeric, 0), 2);
  if v_num < 0 or v_num > 50 then
    raise exception 'El descuento combo va de 0 a 50 Bs' using errcode = '22023';
  end if;
  v := v || jsonb_build_object('combo', v_num);

  -- Billetera
  x := coalesce(p->'billetera', '{}'::jsonb);
  v_min := round(coalesce(nullif(x->>'minimo', '')::numeric, 10), 2);
  v_max := round(coalesce(nullif(x->>'maximo', '')::numeric, 2000), 2);
  if v_min < 1 or v_min > 1000 then
    raise exception 'La recarga mínima va de 1 a 1000 Bs' using errcode = '22023';
  end if;
  if v_max < v_min or v_max > 20000 then
    raise exception 'La recarga máxima tiene que ser mayor que la mínima y de hasta 20000 Bs' using errcode = '22023';
  end if;
  if jsonb_typeof(x->'montos') = 'array' then
    select coalesce(jsonb_agg(m order by m), '[]'::jsonb) into v_montos
    from (select distinct round(e::numeric, 0) as m
          from jsonb_array_elements_text(x->'montos') e
          where e ~ '^[0-9]+(\.[0-9]+)?$') t
    where m between v_min and v_max;
  end if;
  if jsonb_array_length(v_montos) = 0 or jsonb_array_length(v_montos) > 8 then
    raise exception 'Poné de 1 a 8 montos sugeridos, entre la mínima y la máxima' using errcode = '22023';
  end if;
  v := v || jsonb_build_object('billetera',
         jsonb_build_object('montos', v_montos, 'minimo', v_min, 'maximo', v_max));

  -- Banners del inicio (null = los que vienen escritos en la página)
  if p->'banners' is null or jsonb_typeof(p->'banners') = 'null' then
    v := v || jsonb_build_object('banners', null);
  elsif jsonb_typeof(p->'banners') <> 'array' or jsonb_array_length(p->'banners') > 12 then
    raise exception 'Los banners van en una lista de hasta 12' using errcode = '22023';
  else
    for b in select * from jsonb_array_elements(p->'banners') loop
      if public.texto_limpio(b->>'nombre', 60) = '' then
        raise exception 'Cada banner necesita el nombre de su plataforma o juego' using errcode = '22023';
      end if;
      v_txt := coalesce(b->>'color', '');
      if v_txt !~ '^#[0-9a-fA-F]{6}$' then v_txt := '#4a0080'; end if;
      v_ban := v_ban || jsonb_build_array(jsonb_build_object(
        'activo',    coalesce((b->>'activo')::boolean, true),
        'tipo',      case when b->>'tipo' = 'juego' then 'juego' else 'plataforma' end,
        'nombre',    public.texto_limpio(b->>'nombre', 60),
        'etiqueta',  public.texto_limpio(b->>'etiqueta', 24),
        'destacada', coalesce((b->>'destacada')::boolean, false),
        'titulo',    public.texto_limpio(b->>'titulo', 30),
        'titulo2',   public.texto_limpio(b->>'titulo2', 30),
        'texto',     public.texto_limpio(b->>'texto', 120),
        'boton',     coalesce(nullif(public.texto_limpio(b->>'boton', 24), ''), 'Ver más'),
        'buscar',    public.texto_limpio(b->>'buscar', 60),
        'color',     lower(v_txt)));
    end loop;
    v := v || jsonb_build_object('banners', v_ban);
  end if;

  update public.config_tienda
  set datos = v, actualizado_en = now(),
      actualizado_por = coalesce((select a.email from public.admins a where a.id = auth.uid()), 'panel')
  where id = 1;

  return public.config_tienda();
end;
$$;

revoke execute on function public.guardar_config_tienda(jsonb) from public, anon;
grant  execute on function public.guardar_config_tienda(jsonb) to authenticated;


-- ------------------------------------------------------------
-- La billetera usa los límites de Mi tienda
-- ------------------------------------------------------------
alter table public.recargas drop constraint if exists recargas_monto_check;
alter table public.recargas add constraint recargas_monto_check check (monto >= 1 and monto <= 20000);

create or replace function public.crear_recarga(p_sesion text, p_monto numeric, p_metodo text, p_referencia text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_perfil public.perfiles%rowtype;
  v_monto  numeric(10,2) := round(coalesce(p_monto, 0), 2);
  v_tasa   numeric;
  v_usdt   numeric(10,2);
  v_rec    public.recargas%rowtype;
  v_conf   jsonb := public.config_tienda()->'billetera';
  v_min    numeric := coalesce((v_conf->>'minimo')::numeric, 10);
  v_max    numeric := coalesce((v_conf->>'maximo')::numeric, 2000);
begin
  v_perfil := public.perfil_de_sesion(p_sesion);
  if v_perfil.id is null then
    return jsonb_build_object('ok', false, 'error', 'sesion');
  end if;
  if v_monto < v_min or v_monto > v_max then
    return jsonb_build_object('ok', false, 'error',
      'La recarga va de ' || trim(to_char(v_min, 'FM999990.##')) || ' a ' ||
      trim(to_char(v_max, 'FM999990.##')) || ' Bs');
  end if;
  if coalesce(p_metodo, '') not in ('qr', 'binance') then
    return jsonb_build_object('ok', false, 'error', 'Elegí cómo vas a pagar');
  end if;
  if (select count(*) from public.recargas
      where perfil_id = v_perfil.id and estado = 'revisando') >= 3 then
    return jsonb_build_object('ok', false, 'error',
      'Ya tenés 3 recargas esperando revisión: esperá a que se aprueben');
  end if;
  if (select count(*) from public.recargas where creada_en > now() - interval '1 minute') >= 30 then
    return jsonb_build_object('ok', false, 'error', 'Hay muchas recargas en este momento: probá en un minuto');
  end if;

  if p_metodo = 'binance' then
    select nullif(valor, '')::numeric into v_tasa from public.ajustes where clave = 'usdt_bs';
    if coalesce(v_tasa, 0) > 0 then
      v_usdt := ceil(v_monto / v_tasa * 100) / 100;
    end if;
  end if;

  insert into public.recargas (perfil_id, monto, metodo, usdt, referencia)
  values (v_perfil.id, v_monto, p_metodo, v_usdt, left(btrim(coalesce(p_referencia, '')), 80))
  returning * into v_rec;

  return jsonb_build_object('ok', true, 'id', v_rec.id, 'numero', v_rec.numero,
                            'monto', v_rec.monto, 'usdt', v_rec.usdt);
end;
$$;


-- ------------------------------------------------------------
-- El descuento combo sale de Mi tienda (0 = sin descuento)
-- ------------------------------------------------------------
create or replace function public.crear_compra(
  p_items jsonb, p_nombre text default '', p_whatsapp text default '', p_email text default '',
  p_renovar boolean default false, p_prueba text default null)
returns table(token text, grupo uuid, total numeric, cuantos integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item     jsonb;
  v_producto public.productos%rowtype;
  v_precio   numeric(10,2);
  v_cant     integer;
  v_dias     integer;
  v_grupo    uuid := gen_random_uuid();
  v_token    text;
  v_primero  text := null;
  v_total    numeric(10,2) := 0;
  v_cuantos  integer := 0;
  i          integer;
  -- Descuento combo: los Bs fijos que pusiste en Mi tienda, con 2
  -- productos o más. js/tienda.js lee el mismo número (config_tienda) para
  -- mostrar el total del carrito.
  c_descuento_combo numeric(10,2) := greatest(0, coalesce(nullif(public.config_tienda()->>'combo', '')::numeric, 4));
  v_mas_caro uuid;
  v_desc     numeric(10,2);
  v_prueba   boolean := false;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No hay nada que comprar';
  end if;

  if jsonb_array_length(p_items) > 20 then
    raise exception 'Demasiados productos en un solo pedido';
  end if;

  if coalesce(p_prueba, '') <> '' then
    if not public.es_clave_de_prueba(p_prueba) then
      raise exception 'El modo prueba ya no vale: volvé a entrar desde el panel';
    end if;
    v_prueba := true;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_producto
    from public.productos
    where id = (v_item->>'producto_id')::uuid;

    if not found then
      raise exception 'Uno de los productos no existe';
    end if;

    if v_producto.activo = false then
      raise exception 'El producto "%" esta agotado', v_producto.nombre;
    end if;

    v_cant := greatest(1, least(10, coalesce((v_item->>'cantidad')::integer, 1)));
    v_precio := public.precio_de_venta(v_producto);
    v_dias := public.dias_del_plan(v_producto.nombre, v_producto.suscripcion);

    if public.rebaja_de_stock(v_producto) > 0 then
      v_dias := least(v_dias, coalesce(public.dias_de_la_proxima_cuenta(v_producto), v_dias));
    end if;

    for i in 1..v_cant loop
      v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
      if v_primero is null then v_primero := v_token; end if;

      insert into public.pedidos (
        producto_id, producto_nombre, precio,
        cliente_nombre, cliente_whatsapp, cliente_email, token, grupo,
        renovar, plan_dias, prueba
      ) values (
        v_producto.id, v_producto.nombre, v_precio,
        coalesce(p_nombre,''), coalesce(p_whatsapp,''), coalesce(p_email,''),
        v_token, v_grupo,
        coalesce(p_renovar, false) and coalesce(p_whatsapp, '') <> '',
        v_dias,
        v_prueba
      );

      v_total   := v_total + v_precio;
      v_cuantos := v_cuantos + 1;
    end loop;
  end loop;

  if v_cuantos >= 2 and c_descuento_combo > 0 then
    select p.id, least(c_descuento_combo, p.precio)
      into v_mas_caro, v_desc
    from public.pedidos p
    where p.grupo = v_grupo
    order by p.precio desc, p.numero
    limit 1;

    update public.pedidos
    set precio = precio - v_desc, descuento = v_desc
    where id = v_mas_caro;

    v_total := v_total - v_desc;
  end if;

  return query select v_primero, v_grupo, v_total, v_cuantos;
end;
$$;


-- El índice que le faltaba a pedidos.juego_id (37)
drop index if exists public.pedidos_juego_idx;
create index if not exists pedidos_juego_id_idx on public.pedidos (juego_id) where juego_id is not null;
