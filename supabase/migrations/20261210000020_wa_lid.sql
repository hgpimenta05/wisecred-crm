-- =====================================================================
-- Wisecred CRM — WhatsApp por QR Code: contatos com número escondido (LID)
-- (10/12/2026). O WhatsApp passou a identificar a maioria das conversas por
-- um código interno ("123456789012345@lid") em vez do telefone. Antes essas
-- mensagens eram descartadas (por isso o histórico veio quase vazio).
--  1) A conversa pode ficar guardada pelo código (wa_id = '...@lid').
--  2) Quando o WhatsApp revelar o telefone desse código, a conversa passa a
--     usar o telefone (ou é juntada à conversa que já existia com ele).
--  3) wa_importar_historico aceita itens só com o código (campo lid).
-- Rodar DEPOIS de 20261209000019. Pode rodar mais de uma vez.
-- =====================================================================

alter table public.wa_conversas add column if not exists wa_lid text;
create index if not exists wa_conversas_lid_ix on public.wa_conversas (conta_id, wa_lid) where wa_lid is not null;

-- Código LID tem chave própria (nunca se confunde com um telefone)
create or replace function public.wa_chave_fone(f text) returns text
language sql immutable as $$
  select case
    when coalesce(f, '') like '%@lid'          then 'lid:' || d
    when length(d) >= 12 and left(d,2) = '55' then substr(d,3,2) || right(d,8)
    when length(d) in (10,11)                 then left(d,2) || right(d,8)
    else d end
  from (select regexp_replace(coalesce(f,''), '\D', '', 'g') as d) x
$$;
reindex index public.wa_conversas_chave_uk;

-- Junta a conversa "sai" na conversa "fica" (mensagens, notas, tarefas... tudo que aponta para ela)
create or replace function public.wa_juntar_conversas(p_fica uuid, p_sai uuid) returns void
language plpgsql security definer set search_path = public as $$
declare fk record;
begin
  if p_fica is null or p_sai is null or p_fica = p_sai then return; end if;
  for fk in
    select c.conrelid::regclass as tabela, a.attname as coluna
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and c.confrelid = 'public.wa_conversas'::regclass and array_length(c.conkey, 1) = 1
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', fk.tabela, fk.coluna, fk.coluna) using p_fica, p_sai;
    exception when unique_violation then
      execute format('delete from %s where %I = $1', fk.tabela, fk.coluna) using p_sai;
    end;
  end loop;
  update public.wa_conversas f set
    cliente_id        = coalesce(f.cliente_id, o.cliente_id),
    atendente         = coalesce(f.atendente, o.atendente),
    etiquetas         = (select coalesce(array_agg(distinct e), '{}') from unnest(f.etiquetas || o.etiquetas) e),
    nome_contato      = coalesce(f.nome_contato, o.nome_contato),
    status            = case when f.status = 'encerrada' and o.status <> 'encerrada' then o.status else f.status end,
    nao_lidas         = coalesce(f.nao_lidas, 0) + coalesce(o.nao_lidas, 0),
    ultima_msg_texto  = case when o.ultima_msg_em > coalesce(f.ultima_msg_em, '-infinity') then o.ultima_msg_texto else f.ultima_msg_texto end,
    ultima_msg_em     = greatest(f.ultima_msg_em, o.ultima_msg_em),
    ultima_entrada_em = greatest(f.ultima_entrada_em, o.ultima_entrada_em),
    criado_em         = least(f.criado_em, o.criado_em),
    wa_lid            = coalesce(f.wa_lid, o.wa_lid, case when o.wa_id like '%@lid' then o.wa_id end)
  from public.wa_conversas o where f.id = p_fica and o.id = p_sai;
  delete from public.wa_conversas where id = p_sai;
end $$;
revoke all on function public.wa_juntar_conversas(uuid, uuid) from public, anon, authenticated;
grant execute on function public.wa_juntar_conversas(uuid, uuid) to service_role;

-- Diz qual wa_id usar para uma mensagem com código LID (com ou sem o telefone junto)
create or replace function public.wa_qr_lid(p_pn text, p_lid text, p_fone text) returns text
language plpgsql security definer set search_path = public as $$
declare conta public.wa_contas%rowtype; c_lid uuid; c_fone uuid; w text;
begin
  select * into conta from public.wa_contas where phone_number_id = p_pn and ativa;
  if conta.id is null or coalesce(p_lid, '') = '' then return nullif(p_fone, ''); end if;

  if coalesce(p_fone, '') = '' then
    -- Só o código: usa a conversa que já sabe o telefone dele, se houver
    select wa_id into w from public.wa_conversas where conta_id = conta.id and wa_lid = p_lid
     order by ultima_msg_em desc nulls last limit 1;
    return coalesce(w, p_lid);
  end if;

  -- Código + telefone: a conversa passa a ser do telefone
  select id into c_lid from public.wa_conversas where conta_id = conta.id and wa_id = p_lid;
  select id, wa_id into c_fone, w from public.wa_conversas
   where conta_id = conta.id and public.wa_chave_fone(wa_id) = public.wa_chave_fone(p_fone)
   order by (wa_id = p_fone) desc, ultima_msg_em desc nulls last limit 1;
  if c_lid is not null and c_fone is null then
    update public.wa_conversas set wa_id = p_fone, wa_lid = p_lid,
           cliente_id = coalesce(cliente_id, public.wa_achar_cliente(empresa_id, p_fone))
     where id = c_lid;
    return p_fone;
  end if;
  if c_lid is not null then perform public.wa_juntar_conversas(c_fone, c_lid); end if;
  if c_fone is not null then
    update public.wa_conversas set wa_lid = p_lid where id = c_fone and wa_lid is distinct from p_lid;
    return w;
  end if;
  return p_fone;
end $$;
revoke all on function public.wa_qr_lid(text, text, text) from public, anon, authenticated;
grant execute on function public.wa_qr_lid(text, text, text) to service_role;

-- Histórico: itens podem vir só com o código (lid) ou com código + telefone
create or replace function public.wa_importar_historico(p_pn text, p_itens jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  conta public.wa_contas%rowtype; it jsonb; conv uuid; fone_conv text; quando timestamptz; txt text;
  novas integer := 0; dir text; msg uuid; fone text;
begin
  select * into conta from public.wa_contas where phone_number_id = p_pn and ativa;
  if conta.id is null then return 0; end if;

  for it in select * from jsonb_array_elements(coalesce(p_itens, '[]')) loop
    continue when coalesce(it->>'id', '') = '';
    fone := nullif(it->>'fone', '');
    if coalesce(it->>'lid', '') <> '' then fone := public.wa_qr_lid(p_pn, it->>'lid', fone); end if;
    continue when coalesce(fone, '') = '';
    continue when exists (select 1 from public.wa_mensagens where wamid = it->>'id');
    dir := case when it->>'dir' = 'saida' then 'saida' else 'entrada' end;
    txt := coalesce(it->>'texto', '');
    quando := to_timestamp(coalesce(nullif(it->>'ts', '')::bigint, extract(epoch from now())::bigint));

    conv := null; fone_conv := null;
    select c2.wa_id into fone_conv from public.wa_conversas c2
     where c2.conta_id = conta.id and public.wa_chave_fone(c2.wa_id) = public.wa_chave_fone(fone)
     order by (c2.wa_id = fone) desc, c2.ultima_msg_em desc nulls last limit 1;

    if fone_conv is null then
      insert into public.wa_conversas (empresa_id, conta_id, wa_id, wa_lid, nome_contato, cliente_id, status, ultima_msg_em, ultima_msg_texto,
                                       ultima_entrada_em, nao_lidas, optin_em, optin_origem, encerrada_em, encerrada_por, motivo_encerramento, criado_em)
      values (conta.empresa_id, conta.id, fone, nullif(it->>'lid', ''), case when dir = 'entrada' then nullif(it->>'nome', '') end,
              case when fone like '%@lid' then null else public.wa_achar_cliente(conta.empresa_id, fone) end, 'encerrada', quando, left(txt, 200),
              case when dir = 'entrada' then quando end, 0, quando, 'histórico do celular', now(), 'sistema', 'Histórico importado do celular', quando)
      on conflict do nothing
      returning id into conv;
      if conv is null then
        select id into conv from public.wa_conversas where conta_id = conta.id and public.wa_chave_fone(wa_id) = public.wa_chave_fone(fone) limit 1;
      end if;
    else
      select id into conv from public.wa_conversas where conta_id = conta.id and wa_id = fone_conv;
    end if;
    continue when conv is null;

    insert into public.wa_mensagens (empresa_id, conversa_id, wamid, direcao, tipo, texto, status, enviado_por, criado_em)
    values (conta.empresa_id, conv, it->>'id', dir, 'text', txt,
            case when dir = 'entrada' then 'recebida' else 'read' end, case when dir = 'saida' then 'celular' end, quando)
    on conflict (wamid) do nothing
    returning id into msg;
    continue when msg is null;
    novas := novas + 1;

    -- Atualiza o resumo da conversa só se esta mensagem for a mais nova (não mexe em status nem em não lidas)
    update public.wa_conversas set
      ultima_msg_texto  = case when ultima_msg_em is null or quando >= ultima_msg_em then left(txt, 200) else ultima_msg_texto end,
      ultima_msg_em     = greatest(coalesce(ultima_msg_em, quando), quando),
      ultima_entrada_em = case when dir = 'entrada' then greatest(coalesce(ultima_entrada_em, quando), quando) else ultima_entrada_em end,
      nome_contato      = coalesce(nome_contato, case when dir = 'entrada' then nullif(it->>'nome', '') end),
      criado_em         = case when status = 'encerrada' and motivo_encerramento = 'Histórico importado do celular' then least(criado_em, quando) else criado_em end
    where id = conv;
  end loop;
  return novas;
end $$;
revoke all on function public.wa_importar_historico(text, jsonb) from public, anon, authenticated;
grant execute on function public.wa_importar_historico(text, jsonb) to service_role;
