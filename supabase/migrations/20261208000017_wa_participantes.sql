-- Participantes da conversa (como "adicionar participante" do Megazap): além do atendente dono,
-- colegas adicionados também veem e respondem a conversa. Pode rodar mais de uma vez.
alter table public.wa_conversas add column if not exists participantes text[] not null default '{}';

create or replace function public.wa_ve_conversa(c public.wa_conversas) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare u jsonb := public.meu_usuario();
begin
  if u is null or c.empresa_id <> (u->>'_empresa')::uuid then return false; end if;
  if not public.pode('atendimento','ver') then return false; end if;
  if coalesce((u->>'master')::boolean,false) or coalesce((u->>'todasLojas')::boolean,false)
     or coalesce((u->>'todosClientes')::boolean,false) then return true; end if;
  return c.atendente is null or c.atendente = u->>'login'
      or (u->>'login') = any(coalesce(c.participantes, '{}'))
      or (c.cliente_id is not null and public.ve_cliente(c.cliente_id));
end $$;

-- Adiciona (p_incluir true) ou tira um colega da conversa, com registro na conversa
create or replace function public.wa_participante(p_conversa uuid, p_login text, p_incluir boolean default true) returns text[]
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; u jsonb := public.meu_usuario(); quem text := lower(trim(coalesce(p_login,''))); nome text; r text[];
begin
  c := public.wa_conversa_editavel(p_conversa);
  select coalesce(nullif(x.data->>'nome',''), split_part(x.login,'@',1)) into nome from public.usuarios x
   where x.empresa_id = c.empresa_id and x.login = quem and coalesce((x.data->>'bloqueado')::boolean,false) = false;
  if nome is null then raise exception 'Colega não encontrado nesta empresa.'; end if;
  if p_incluir then
    if quem = c.atendente then raise exception 'Essa pessoa já é a atendente da conversa.'; end if;
    if quem = any(c.participantes) then return c.participantes; end if;
    update public.wa_conversas set participantes = array_append(participantes, quem) where id = c.id returning participantes into r;
  else
    if not quem = any(c.participantes) then return c.participantes; end if;
    update public.wa_conversas set participantes = array_remove(participantes, quem) where id = c.id returning participantes into r;
  end if;
  insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor)
  values (c.empresa_id, c.id, 'evento', case when p_incluir then nome || ' entrou como participante' else nome || ' saiu da conversa' end, u->>'login');
  return r;
end $$;
revoke all on function public.wa_participante(uuid,text,boolean) from public, anon;
grant execute on function public.wa_participante(uuid,text,boolean) to authenticated;
