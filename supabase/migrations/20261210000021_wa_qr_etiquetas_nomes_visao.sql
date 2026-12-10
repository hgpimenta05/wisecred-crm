-- =====================================================================
-- Wisecred CRM — WhatsApp (10/12/2026)
--  1) Etiquetas do WhatsApp Business (número por QR Code) entram no CRM.
--  2) Nomes salvos na agenda do celular entram como nome da conversa.
--  3) Cada vendedora vê só as conversas dos clientes dela.
-- Rodar DEPOIS de 20261210000020. Pode rodar mais de uma vez.
-- =====================================================================

-- 1) Etiqueta: cria/atualiza pelo nome (mesmo nome = mesma etiqueta do CRM)
create or replace function public.wa_qr_etiqueta(p_pn text, p_nome text, p_cor text default null) returns void
language plpgsql security definer set search_path = public as $$
declare emp uuid; v_nome text := left(trim(coalesce(p_nome, '')), 40);
begin
  select empresa_id into emp from public.wa_contas where phone_number_id = p_pn and ativa;
  if emp is null or v_nome = '' then return; end if;
  insert into public.wa_etiquetas (empresa_id, nome, cor, criado_por)
  values (emp, v_nome, case when p_cor ~ '^#[0-9a-fA-F]{6}$' then p_cor else '#64748b' end, 'whatsapp')
  on conflict (empresa_id, lower(nome)) do nothing;
end $$;

-- Conversa do número QR pelo contato do WhatsApp ("...@lid" ou "55...@s.whatsapp.net")
create or replace function public.wa_qr_conversa(p_pn text, p_chat text) returns uuid
language sql stable security definer set search_path = public as $$
  select c.id from public.wa_conversas c join public.wa_contas k on k.id = c.conta_id and k.phone_number_id = p_pn
   where (p_chat like '%@lid' and (c.wa_id = p_chat or c.wa_lid = p_chat))
      or (p_chat not like '%@lid' and public.wa_chave_fone(c.wa_id) = public.wa_chave_fone(regexp_replace(p_chat, '@.*$', '')))
   order by c.ultima_msg_em desc nulls last limit 1
$$;

-- Põe (p_add true) ou tira uma etiqueta da conversa
create or replace function public.wa_qr_etiquetar(p_pn text, p_chat text, p_nome text, p_add boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare conv uuid := public.wa_qr_conversa(p_pn, p_chat); v_nome text := left(trim(coalesce(p_nome, '')), 40);
begin
  if conv is null or v_nome = '' then return; end if;
  if p_add then
    perform public.wa_qr_etiqueta(p_pn, v_nome);
    update public.wa_conversas set etiquetas = array_append(etiquetas, v_nome) where id = conv and not (v_nome = any(etiquetas));
  else
    update public.wa_conversas set etiquetas = array_remove(etiquetas, v_nome) where id = conv;
  end if;
end $$;

-- 2) Nomes da agenda: p_itens [{chat, nome}]; o nome salvo no celular vale mais que o nome de perfil
create or replace function public.wa_qr_nomes(p_pn text, p_itens jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare it jsonb; conv uuid; n integer := 0; v_nome text;
begin
  for it in select * from jsonb_array_elements(coalesce(p_itens, '[]')) loop
    v_nome := left(trim(coalesce(it->>'nome', '')), 120);
    continue when v_nome = '' or v_nome ~ '^[0-9+() -]+$';
    conv := public.wa_qr_conversa(p_pn, it->>'chat');
    continue when conv is null;
    update public.wa_conversas set nome_contato = v_nome where id = conv and nome_contato is distinct from v_nome;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;

revoke all on function public.wa_qr_etiqueta(text, text, text), public.wa_qr_conversa(text, text),
  public.wa_qr_etiquetar(text, text, text, boolean), public.wa_qr_nomes(text, jsonb) from public, anon, authenticated;
grant execute on function public.wa_qr_etiqueta(text, text, text), public.wa_qr_conversa(text, text),
  public.wa_qr_etiquetar(text, text, text, boolean), public.wa_qr_nomes(text, jsonb) to service_role;

-- 3) Quem vê cada conversa
--  master / gestor (todas as lojas ou todos os clientes): tudo
--  vendedora: conversas em que é atendente ou participante, e conversas de clientes dela
--  conversa nova sem cliente e sem atendente (fila): todos veem, para alguém atender
--  conversa encerrada sem cliente e sem atendente (ex.: histórico importado): só o gestor
create or replace function public.wa_ve_conversa(c public.wa_conversas) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare u jsonb := public.meu_usuario();
begin
  if u is null or c.empresa_id <> (u->>'_empresa')::uuid then return false; end if;
  if not public.pode('atendimento','ver') then return false; end if;
  if coalesce((u->>'master')::boolean,false) or coalesce((u->>'todasLojas')::boolean,false)
     or coalesce((u->>'todosClientes')::boolean,false) then return true; end if;
  return c.atendente = u->>'login'
      or (u->>'login') = any(coalesce(c.participantes, '{}'))
      or (c.cliente_id is not null and public.ve_cliente(c.cliente_id))
      or (c.atendente is null and c.cliente_id is null and c.status <> 'encerrada');
end $$;
