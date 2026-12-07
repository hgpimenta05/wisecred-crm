-- Ligar conversa do WhatsApp a um cliente do CRM + configuração inicial do atendimento.
-- Pode rodar mais de uma vez.

-- 1) Ligar / trocar / desligar o cliente de uma conversa (e das outras conversas do mesmo telefone ainda sem cliente)
create or replace function public.wa_ligar_cliente(p_conversa uuid, p_cliente text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; eu text := public.meu_usuario()->>'login'; nome text;
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if c.id is null or not public.wa_ve_conversa(c) then raise exception 'Conversa não encontrada.'; end if;
  if p_cliente is not null then
    if not exists (select 1 from public.clientes where empresa_id = c.empresa_id and id = p_cliente) then raise exception 'Cliente não encontrado.'; end if;
    if not public.ve_cliente(p_cliente) then raise exception 'Você não tem acesso a este cliente.'; end if;
    select data->>'nome' into nome from public.clientes where empresa_id = c.empresa_id and id = p_cliente;
  end if;
  if c.cliente_id is not distinct from p_cliente then return; end if;
  update public.wa_conversas set cliente_id = p_cliente where id = p_conversa;
  if p_cliente is not null then
    update public.wa_conversas set cliente_id = p_cliente
     where empresa_id = c.empresa_id and cliente_id is null and id <> p_conversa
       and public.wa_chave_fone(wa_id) = public.wa_chave_fone(c.wa_id);
  end if;
  insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor)
  values (c.empresa_id, c.id, 'evento', case when p_cliente is null then 'Conversa desligada do cliente' else 'Conversa ligada ao cliente ' || coalesce(nome, p_cliente) end, eu);
end $$;
revoke all on function public.wa_ligar_cliente(uuid, text) from public, anon;
grant execute on function public.wa_ligar_cliente(uuid, text) to authenticated;

-- 2) Achar o cliente de um telefone: cadastro do CRM; se não achar, uma conversa já ligada a esse número
create or replace function public.wa_achar_cliente(emp uuid, fone text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select c.id from public.clientes c
      cross join lateral (
        select x->>'numero' as numero, coalesce(x->>'tipo','') as tipo
          from jsonb_array_elements(case when jsonb_typeof(c.data->'contatos') = 'array' then c.data->'contatos' else '[]'::jsonb end) x
        union all
        select t #>> '{}', ''
          from jsonb_array_elements(case when jsonb_typeof(c.data->'telefones') = 'array' then c.data->'telefones' else '[]'::jsonb end) t
      ) n
      where c.empresa_id = emp and public.wa_chave_fone(n.numero) = public.wa_chave_fone(fone)
      order by (n.tipo ilike '%whatsapp%') desc, c.atualizado_em desc
      limit 1),
    (select w.cliente_id from public.wa_conversas w
      where w.empresa_id = emp and w.cliente_id is not null and public.wa_chave_fone(w.wa_id) = public.wa_chave_fone(fone)
      order by w.ultima_msg_em desc nulls last limit 1))
$$;

-- 3) Configuração inicial do atendimento (só se ainda não existir; depois muda em "Ajustes do atendimento")
insert into public.wa_config (empresa_id, horario, fora_ativo, fora_msg, fora_intervalo_h)
select e.id,
  '{"1":[["08:00","18:00"]],"2":[["08:00","18:00"]],"3":[["08:00","18:00"]],"4":[["08:00","18:00"]],"5":[["08:00","18:00"]]}'::jsonb,
  true,
  'Olá {nome}! Recebemos sua mensagem. Nosso horário de atendimento é de segunda a sexta, das 8h às 18h. Assim que voltarmos, um consultor da Wisecred continua com você. Protocolo: {protocolo}',
  12
from public.empresas e
on conflict (empresa_id) do nothing;
