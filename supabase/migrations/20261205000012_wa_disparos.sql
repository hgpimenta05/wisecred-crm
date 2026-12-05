-- =====================================================================
-- Wisecred CRM — Conversas: disparo de modelo para uma lista (05/12/2026)
-- Rodar DEPOIS de 20261205000011. Pode rodar mais de uma vez.
--  * wa_disparos: um disparo (modelo aprovado + lista de contatos).
--  * wa_disparo_itens: um contato do disparo (fila, enviado, falhou, pulado).
--  * Quem edita o atendimento (ou o master) cria, pausa, retoma e cancela.
--  * O agendador chama a Edge Function whatsapp-disparos a cada minuto; ela
--    manda aos poucos (limite por minuto), só no horário escolhido, pulando
--    quem pediu para não receber (opt-out) e números repetidos.
--  * Conversa nova criada pelo disparo fica em "Encerradas" até o cliente
--    responder (aí volta sozinha para a lista), para não lotar a fila.
-- =====================================================================

create table if not exists public.wa_disparos (
  id            uuid primary key default gen_random_uuid(),
  empresa_id    uuid not null default public.minha_empresa() references public.empresas(id) on delete cascade,
  conta_id      uuid not null references public.wa_contas(id) on delete cascade,
  nome          text not null check (length(trim(nome)) between 1 and 80),
  template      jsonb not null,                 -- {nome, idioma, corpo}
  por_minuto    int not null default 20 check (por_minuto between 1 and 60),
  hora_ini      int not null default 8  check (hora_ini between 0 and 23),
  hora_fim      int not null default 20 check (hora_fim between 1 and 24),
  inicio        timestamptz not null default now(),
  status        text not null default 'enviando' check (status in ('enviando','pausado','concluido','cancelado')),
  motivo_pausa  text,
  total         int not null default 0,
  enviados      int not null default 0,
  falhas        int not null default 0,
  pulados       int not null default 0,
  criado_por    text not null default (public.meu_usuario()->>'login'),
  criado_em     timestamptz not null default now(),
  concluido_em  timestamptz
);
create index if not exists wa_disparos_emp_idx on public.wa_disparos (empresa_id, criado_em desc);

create table if not exists public.wa_disparo_itens (
  id           uuid primary key default gen_random_uuid(),
  disparo_id   uuid not null references public.wa_disparos(id) on delete cascade,
  empresa_id   uuid not null references public.empresas(id) on delete cascade,
  telefone     text not null,
  cliente_id   text,
  nome         text,
  variaveis    text[] not null default '{}',
  status       text not null default 'fila' check (status in ('fila','enviando','enviado','falhou','pulado')),
  erro         text,
  conversa_id  uuid references public.wa_conversas(id) on delete set null,
  mensagem_id  uuid references public.wa_mensagens(id) on delete set null,
  enviado_em   timestamptz
);
create index if not exists wa_disparo_itens_fila_idx on public.wa_disparo_itens (disparo_id, status);
create index if not exists wa_disparo_itens_env_idx on public.wa_disparo_itens (disparo_id, enviado_em) where enviado_em is not null;

alter table public.wa_disparos enable row level security;
alter table public.wa_disparo_itens enable row level security;
drop policy if exists ver on public.wa_disparos;
create policy ver on public.wa_disparos for select to authenticated using (
  empresa_id = public.minha_empresa() and (public.pode('atendimento','editar') or public.sou_master()));
drop policy if exists ver on public.wa_disparo_itens;
create policy ver on public.wa_disparo_itens for select to authenticated using (
  empresa_id = public.minha_empresa() and (public.pode('atendimento','editar') or public.sou_master()));
revoke all on public.wa_disparos, public.wa_disparo_itens from authenticated;
grant select on public.wa_disparos, public.wa_disparo_itens to authenticated;

-- Telefone no formato da Meta (55 + DDD + número) ou null se não der
create or replace function public.wa_fone_meta(f text) returns text
language sql immutable as $$
  select case when length(d) in (10,11) then '55' || d when length(d) in (12,13) and left(d,2) = '55' then d end
    from (select regexp_replace(coalesce(f,''), '\D', '', 'g') as d) x
$$;

-- Cria o disparo. p_itens: [{telefone, cliente_id, nome, variaveis:[...]}]
-- (a tela já preenche as variáveis de cada contato, ex.: o primeiro nome)
create or replace function public.wa_criar_disparo(p_conta uuid, p_nome text, p_template uuid, p_itens jsonb,
  p_por_minuto int default 20, p_hora_ini int default 8, p_hora_fim int default 20, p_inicio timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u jsonb := public.meu_usuario(); ct public.wa_contas%rowtype; t public.wa_templates%rowtype; d uuid;
        it jsonb; para text; chave text; vistos text[] := '{}'; n_ok int := 0; n_pul int := 0; n_opt int := 0; n_rep int := 0; n_inv int := 0; nv int;
begin
  if u is null then raise exception 'Faça login novamente.'; end if;
  if not (public.pode('atendimento','editar') or public.sou_master()) then
    raise exception 'Seu grupo de acesso não permite fazer disparos. Peça a quem edita o atendimento.'; end if;
  select * into ct from public.wa_contas where id = p_conta and empresa_id = (u->>'_empresa')::uuid;
  if ct.id is null or not ct.ativa then raise exception 'Número de WhatsApp da empresa não encontrado ou desativado.'; end if;
  select * into t from public.wa_templates where id = p_template and empresa_id = ct.empresa_id and (conta_id is null or conta_id = ct.id);
  if t.id is null then raise exception 'Modelo não encontrado.'; end if;
  if coalesce(t.status,'') <> 'APPROVED' then raise exception 'Este modelo ainda não foi aprovado pela Meta.'; end if;
  if jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then raise exception 'A lista está vazia.'; end if;
  if jsonb_array_length(p_itens) > 5000 then raise exception 'No máximo 5.000 contatos por disparo.'; end if;
  if coalesce(p_hora_ini,8) >= coalesce(p_hora_fim,20) then raise exception 'O horário de início precisa ser antes do fim.'; end if;
  nv := (select count(distinct x[1]) from regexp_matches(coalesce(t.corpo,''), '\{\{(\d+)\}\}', 'g') x);

  insert into public.wa_disparos (empresa_id, conta_id, nome, template, por_minuto, hora_ini, hora_fim, inicio, criado_por)
  values (ct.empresa_id, ct.id, trim(p_nome), jsonb_build_object('nome', t.nome, 'idioma', t.idioma, 'corpo', t.corpo),
          least(greatest(coalesce(p_por_minuto,20),1),60), coalesce(p_hora_ini,8), coalesce(p_hora_fim,20), coalesce(p_inicio, now()), u->>'login')
  returning id into d;

  for it in select * from jsonb_array_elements(p_itens) loop
    para := public.wa_fone_meta(it->>'telefone');
    chave := public.wa_chave_fone(para);
    if para is null then
      n_inv := n_inv + 1; n_pul := n_pul + 1;
      insert into public.wa_disparo_itens (disparo_id, empresa_id, telefone, cliente_id, nome, status, erro)
      values (d, ct.empresa_id, left(coalesce(it->>'telefone',''),40), nullif(it->>'cliente_id',''), left(it->>'nome',120), 'pulado', 'Telefone inválido');
      continue;
    end if;
    if chave = any(vistos) then n_rep := n_rep + 1; continue; end if;   -- repetido na lista: nem entra
    vistos := vistos || chave;
    if exists (select 1 from public.wa_conversas c where c.conta_id = ct.id and public.wa_chave_fone(c.wa_id) = chave and c.optout_em is not null) then
      n_opt := n_opt + 1; n_pul := n_pul + 1;
      insert into public.wa_disparo_itens (disparo_id, empresa_id, telefone, cliente_id, nome, status, erro)
      values (d, ct.empresa_id, para, nullif(it->>'cliente_id',''), left(it->>'nome',120), 'pulado', 'Pediu para não receber mensagens (opt-out)');
      continue;
    end if;
    if (select count(*) from jsonb_array_elements_text(coalesce(it->'variaveis','[]'::jsonb)) v where trim(v) <> '') < nv then
      n_pul := n_pul + 1;
      insert into public.wa_disparo_itens (disparo_id, empresa_id, telefone, cliente_id, nome, status, erro)
      values (d, ct.empresa_id, para, nullif(it->>'cliente_id',''), left(it->>'nome',120), 'pulado', 'Variável do modelo em branco');
      continue;
    end if;
    insert into public.wa_disparo_itens (disparo_id, empresa_id, telefone, cliente_id, nome, variaveis)
    values (d, ct.empresa_id, para, nullif(it->>'cliente_id',''), left(it->>'nome',120),
            array(select left(v, 200) from jsonb_array_elements_text(coalesce(it->'variaveis','[]'::jsonb)) v));
    n_ok := n_ok + 1;
  end loop;

  if n_ok = 0 then raise exception 'Nenhum contato da lista pode receber (telefone inválido, opt-out ou repetido).'; end if;
  update public.wa_disparos set total = n_ok + n_pul, pulados = n_pul where id = d;
  return jsonb_build_object('id', d, 'na_fila', n_ok, 'optout', n_opt, 'repetidos', n_rep, 'invalidos', n_inv, 'pulados', n_pul);
end $$;

-- Pausar, retomar ou cancelar
create or replace function public.wa_disparo_acao(p_disparo uuid, p_acao text) returns void
language plpgsql security definer set search_path = public as $$
declare d public.wa_disparos%rowtype; n int;
begin
  select * into d from public.wa_disparos where id = p_disparo and empresa_id = public.minha_empresa();
  if d.id is null then raise exception 'Disparo não encontrado.'; end if;
  if not (public.pode('atendimento','editar') or public.sou_master()) then raise exception 'Seu grupo de acesso não permite mudar disparos.'; end if;
  if d.status in ('concluido','cancelado') then raise exception 'Este disparo já terminou.'; end if;
  if p_acao = 'pausar' then
    update public.wa_disparos set status = 'pausado', motivo_pausa = 'Pausado por ' || split_part(coalesce(public.meu_usuario()->>'login',''),'@',1) where id = d.id;
  elsif p_acao = 'retomar' then
    update public.wa_disparos set status = 'enviando', motivo_pausa = null where id = d.id;
  elsif p_acao = 'cancelar' then
    update public.wa_disparo_itens set status = 'pulado', erro = 'Disparo cancelado' where disparo_id = d.id and status = 'fila';
    get diagnostics n = row_count;
    update public.wa_disparos set status = 'cancelado', pulados = pulados + n, concluido_em = now(), motivo_pausa = null where id = d.id;
  else raise exception 'Ação inválida.'; end if;
end $$;

-- Servidor: pega o próximo lote de cada disparo (respeita limite por minuto e horário)
create or replace function public.wa_pegar_disparos(p_limite int default 60) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.wa_disparos%rowtype; ct public.wa_contas%rowtype; itm public.wa_disparo_itens%rowtype; c public.wa_conversas%rowtype;
        livre int; usados int := 0; hora int; msg uuid; txt text; tpl jsonb; saida jsonb := '[]'::jsonb;
begin
  -- envio que travou no meio vira falha
  with t as (update public.wa_disparo_itens set status = 'falhou', erro = 'O envio não foi confirmado.'
               where status = 'enviando' and enviado_em < now() - interval '10 minutes' returning disparo_id)
  update public.wa_disparos x set falhas = falhas + z.n from (select disparo_id, count(*) n from t group by 1) z where x.id = z.disparo_id;

  -- terminou: nada na fila nem enviando
  update public.wa_disparos x set status = 'concluido', concluido_em = now()
   where status = 'enviando' and not exists (select 1 from public.wa_disparo_itens q where q.disparo_id = x.id and q.status in ('fila','enviando'));

  hora := extract(hour from now() at time zone 'America/Sao_Paulo');
  for d in select * from public.wa_disparos where status = 'enviando' and inicio <= now() and hora >= hora_ini and hora < hora_fim
            order by criado_em for update skip locked loop
    exit when usados >= p_limite;
    select * into ct from public.wa_contas where id = d.conta_id;
    if ct.id is null or not ct.ativa then
      update public.wa_disparos set status = 'pausado', motivo_pausa = 'O número de WhatsApp da empresa está desativado.' where id = d.id;
      continue;
    end if;
    livre := d.por_minuto - (select count(*) from public.wa_disparo_itens where disparo_id = d.id and enviado_em > now() - interval '55 seconds');
    livre := least(livre, p_limite - usados);
    continue when livre <= 0;

    for itm in select * from public.wa_disparo_itens where disparo_id = d.id and status = 'fila' order by id limit livre for update skip locked loop
      -- conversa do número (com ou sem o 9); se não existir, cria encerrada (volta para a lista quando o cliente responder)
      select * into c from public.wa_conversas where conta_id = ct.id and public.wa_chave_fone(wa_id) = public.wa_chave_fone(itm.telefone)
        order by ultima_msg_em desc nulls last limit 1;
      if c.id is not null and c.optout_em is not null then
        update public.wa_disparo_itens set status = 'pulado', erro = 'Pediu para não receber mensagens (opt-out)', conversa_id = c.id where id = itm.id;
        update public.wa_disparos set pulados = pulados + 1 where id = d.id;
        continue;
      end if;
      if c.id is null then
        insert into public.wa_conversas (empresa_id, conta_id, wa_id, cliente_id, status, nome_contato)
        values (d.empresa_id, ct.id, itm.telefone, coalesce(itm.cliente_id, public.wa_achar_cliente(d.empresa_id, itm.telefone)), 'encerrada', itm.nome)
        returning * into c;
      elsif c.cliente_id is null and itm.cliente_id is not null then
        update public.wa_conversas set cliente_id = itm.cliente_id where id = c.id;
      end if;

      tpl := jsonb_build_object('nome', d.template->>'nome', 'idioma', d.template->>'idioma', 'variaveis', to_jsonb(itm.variaveis), 'disparo', d.id);
      txt := coalesce(d.template->>'corpo', '[modelo] ' || (d.template->>'nome'));
      for k in 1 .. coalesce(array_length(itm.variaveis,1),0) loop
        txt := replace(txt, '{{' || k || '}}', itm.variaveis[k]);
      end loop;
      insert into public.wa_mensagens (empresa_id, conversa_id, direcao, tipo, texto, template, status, enviado_por)
      values (d.empresa_id, c.id, 'saida', 'template', txt, tpl, 'enviando', d.criado_por)
      returning id into msg;
      update public.wa_conversas set ultima_msg_em = now(), ultima_msg_texto = left(txt, 200) where id = c.id;
      update public.wa_disparo_itens set status = 'enviando', enviado_em = now(), conversa_id = c.id, mensagem_id = msg where id = itm.id;

      saida := saida || jsonb_build_object('item_id', itm.id, 'disparo_id', d.id, 'mensagem_id', msg, 'phone_number_id', ct.phone_number_id,
                                           'para', c.wa_id, 'template', tpl);
      usados := usados + 1;
    end loop;
  end loop;
  return saida;
end $$;

-- Resultado de um envio. p_pausar: erro que vale para o disparo todo (token, limite da Meta...)
create or replace function public.wa_disparo_resultado(p_item uuid, p_erro text default null, p_pausar boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare i public.wa_disparo_itens%rowtype;
begin
  update public.wa_disparo_itens set status = case when p_erro is null then 'enviado' else 'falhou' end, erro = p_erro
   where id = p_item and status = 'enviando' returning * into i;
  if i.id is null then return; end if;
  update public.wa_disparos set enviados = enviados + (p_erro is null)::int, falhas = falhas + (p_erro is not null)::int,
         status = case when p_pausar and status = 'enviando' then 'pausado' else status end,
         motivo_pausa = case when p_pausar and status = 'enviando' then p_erro else motivo_pausa end
   where id = i.disparo_id;
end $$;

-- Resumo para a tela: entregues, lidas e quantos responderam
create or replace function public.wa_disparos_resumo(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(z.disparo_id, jsonb_build_object('entregues', z.entregues, 'lidas', z.lidas, 'responderam', z.responderam)), '{}'::jsonb)
  from (
    select i.disparo_id,
           count(*) filter (where m.status in ('delivered','read')) entregues,
           count(*) filter (where m.status = 'read') lidas,
           count(*) filter (where exists (select 1 from public.wa_mensagens e where e.conversa_id = i.conversa_id and e.direcao = 'entrada' and e.criado_em > i.enviado_em)) responderam
      from public.wa_disparo_itens i join public.wa_mensagens m on m.id = i.mensagem_id
     where i.disparo_id = any(p_ids) and i.empresa_id = public.minha_empresa()
       and (public.pode('atendimento','editar') or public.sou_master())
     group by i.disparo_id) z
$$;

revoke all on function public.wa_criar_disparo(uuid,text,uuid,jsonb,int,int,int,timestamptz), public.wa_disparo_acao(uuid,text),
                       public.wa_disparos_resumo(uuid[]) from public, anon;
grant execute on function public.wa_criar_disparo(uuid,text,uuid,jsonb,int,int,int,timestamptz), public.wa_disparo_acao(uuid,text),
                          public.wa_disparos_resumo(uuid[]) to authenticated;
revoke all on function public.wa_pegar_disparos(int), public.wa_disparo_resultado(uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.wa_pegar_disparos(int), public.wa_disparo_resultado(uuid,text,boolean) to service_role;

do $$ begin
  begin alter publication supabase_realtime add table public.wa_disparos; exception when others then null; end;
end $$;

-- Agendador: a cada minuto, só chama se houver disparo em andamento
do $$ begin
  perform cron.unschedule('wa-disparos') where exists (select 1 from cron.job where jobname = 'wa-disparos');
end $$;
select cron.schedule('wa-disparos', '* * * * *', $job$
  select net.http_post(
    url := 'https://ctnlovvqwnuyntavspux.supabase.co/functions/v1/whatsapp-disparos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', public.wa_cron_chave()),
    body := '{}'::jsonb)
  where exists (select 1 from public.wa_disparos where status = 'enviando' and inicio <= now())
$job$);
