-- =====================================================================
-- Wisecred CRM — Conversas: relatórios de atendimento e avaliação 0 a 10
-- (05/12/2026). Rodar DEPOIS de 20261204000010. Pode rodar mais de uma vez.
--  * Ao encerrar, o atendente pode pedir uma nota de 0 a 10 ao cliente.
--    Se o cliente responder só com o número em até 24h, a nota é gravada
--    em wa_avaliacoes e a conversa continua encerrada.
--  * wa_relatorio(de, ate): números do período por atendente. Quem edita o
--    atendimento (gestor) vê a equipe toda; os outros veem só os próprios.
-- =====================================================================

alter table public.wa_conversas add column if not exists avaliacao_pedida_em timestamptz;
alter table public.wa_conversas add column if not exists avaliacao_pedida_por text;

create table if not exists public.wa_avaliacoes (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null references public.empresas(id) on delete cascade,
  conversa_id  uuid not null references public.wa_conversas(id) on delete cascade,
  nota         int not null check (nota between 0 and 10),
  atendente    text,
  mensagem_id  uuid references public.wa_mensagens(id) on delete set null,
  criado_em    timestamptz not null default now()
);
create index if not exists wa_avaliacoes_emp_idx on public.wa_avaliacoes (empresa_id, criado_em);
alter table public.wa_avaliacoes enable row level security;
drop policy if exists ver on public.wa_avaliacoes;
create policy ver on public.wa_avaliacoes for select to authenticated using (
  empresa_id = public.minha_empresa()
  and (public.pode('atendimento','editar') or public.sou_master() or atendente = public.meu_usuario()->>'login'));
revoke all on public.wa_avaliacoes from authenticated;
grant select on public.wa_avaliacoes to authenticated;

create index if not exists wa_mensagens_rel_idx on public.wa_mensagens (empresa_id, criado_em);

-- Marca que a nota foi pedida (a tela manda a pergunta logo antes de encerrar)
create or replace function public.wa_pedir_avaliacao(p_conversa uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype;
begin
  c := public.wa_conversa_editavel(p_conversa);
  update public.wa_conversas set avaliacao_pedida_em = now(), avaliacao_pedida_por = coalesce(c.atendente, public.meu_usuario()->>'login')
   where id = c.id;
end $$;

-- Resposta do cliente com a nota: grava e mantém a conversa encerrada
create or replace function public.wa_capturar_avaliacao() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; n int;
begin
  if new.direcao <> 'entrada' or new.tipo <> 'text' then return new; end if;
  if trim(coalesce(new.texto,'')) !~ '^(10|[0-9])\.?$' then return new; end if;
  select * into c from public.wa_conversas where id = new.conversa_id;
  if c.avaliacao_pedida_em is null or c.avaliacao_pedida_em < now() - interval '24 hours' then return new; end if;
  n := regexp_replace(trim(new.texto), '\D', '', 'g')::int;
  insert into public.wa_avaliacoes (empresa_id, conversa_id, nota, atendente, mensagem_id)
  values (c.empresa_id, c.id, n, c.avaliacao_pedida_por, new.id);
  update public.wa_conversas set avaliacao_pedida_em = null,
         status = case when encerrada_em is not null and encerrada_em >= c.avaliacao_pedida_em - interval '5 minutes' then 'encerrada' else status end,
         nao_lidas = case when encerrada_em is not null and encerrada_em >= c.avaliacao_pedida_em - interval '5 minutes' then greatest(nao_lidas - 1, 0) else nao_lidas end
   where id = c.id;
  insert into public.wa_notas (empresa_id, conversa_id, tipo, texto, autor)
  values (c.empresa_id, c.id, 'evento', 'Cliente avaliou o atendimento com nota ' || n, null);
  return new;
end $$;
drop trigger if exists wa_capturar_avaliacao on public.wa_mensagens;
create trigger wa_capturar_avaliacao after insert on public.wa_mensagens
  for each row execute function public.wa_capturar_avaliacao();

-- Relatório do período
create or replace function public.wa_relatorio(p_de timestamptz, p_ate timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare emp uuid := public.minha_empresa(); eu text := public.meu_usuario()->>'login';
        todos boolean := public.pode('atendimento','editar') or public.sou_master(); r jsonb;
begin
  if not public.pode('atendimento','ver') then raise exception 'Seu grupo de acesso não permite ver o atendimento.'; end if;
  with
  msgs as (
    select m.id, m.conversa_id, m.direcao, m.enviado_por, m.criado_em,
           lag(m.direcao) over (partition by m.conversa_id order by m.criado_em) as antes
      from public.wa_mensagens m
     where m.empresa_id = emp and m.criado_em >= p_de - interval '2 days' and m.criado_em < p_ate),
  -- cliente começou a falar (mensagem dele depois de uma nossa, ou a primeira)
  turnos as (
    select t.conversa_id, t.criado_em as pergunta,
           (select min(s.criado_em) from msgs s where s.conversa_id = t.conversa_id and s.direcao = 'saida' and s.criado_em > t.criado_em) as resposta,
           (select s.enviado_por from msgs s where s.conversa_id = t.conversa_id and s.direcao = 'saida' and s.criado_em > t.criado_em order by s.criado_em limit 1) as quem
      from msgs t where t.direcao = 'entrada' and coalesce(t.antes,'saida') = 'saida' and t.criado_em >= p_de
       and not exists (select 1 from public.wa_avaliacoes a where a.mensagem_id = t.id)),
  resp as (
    select quem as login, count(*) as respondidas,
           percentile_cont(0.5) within group (order by extract(epoch from resposta - pergunta)) as mediana_seg,
           avg(extract(epoch from resposta - pergunta)) as media_seg
      from turnos where resposta is not null and quem is not null group by quem),
  env as (
    select enviado_por as login, count(*) as enviadas, count(distinct conversa_id) as conversas
      from msgs where direcao = 'saida' and criado_em >= p_de and enviado_por is not null group by enviado_por),
  enc as (
    select encerrada_por as login, count(*) as encerradas
      from public.wa_conversas where empresa_id = emp and encerrada_em >= p_de and encerrada_em < p_ate and encerrada_por is not null group by encerrada_por),
  av as (
    select atendente as login, count(*) as notas, avg(nota)::numeric(4,1) as media
      from public.wa_avaliacoes where empresa_id = emp and criado_em >= p_de and criado_em < p_ate group by atendente),
  logins as (select login from env union select login from enc union select login from resp union select login from av where login is not null),
  linhas as (
    select l.login, coalesce(env.conversas,0) conversas, coalesce(env.enviadas,0) enviadas, coalesce(enc.encerradas,0) encerradas,
           coalesce(resp.respondidas,0) respondidas, round(resp.mediana_seg) mediana_seg, round(resp.media_seg) media_seg,
           coalesce(av.notas,0) notas, av.media nota_media
      from logins l left join env using (login) left join enc using (login) left join resp using (login) left join av using (login)
     where todos or l.login = eu)
  select jsonb_build_object(
    'todos', todos,
    'atendentes', coalesce((select jsonb_agg(to_jsonb(x) order by x.enviadas desc) from linhas x), '[]'::jsonb),
    'novas', (select count(*) from public.wa_conversas where empresa_id = emp and criado_em >= p_de and criado_em < p_ate),
    'recebidas', (select count(*) from msgs where direcao = 'entrada' and criado_em >= p_de),
    'enviadas', (select count(*) from msgs where direcao = 'saida' and criado_em >= p_de and (todos or enviado_por = eu)),
    'sem_resposta', (select count(*) from turnos where resposta is null),
    'mediana_seg', (select round(percentile_cont(0.5) within group (order by extract(epoch from resposta - pergunta)))
                      from turnos where resposta is not null and (todos or quem = eu)),
    'motivos', coalesce((select jsonb_agg(jsonb_build_object('motivo', motivo, 'qtd', qtd) order by qtd desc)
                  from (select motivo_encerramento motivo, count(*) qtd from public.wa_conversas
                         where empresa_id = emp and encerrada_em >= p_de and encerrada_em < p_ate and motivo_encerramento is not null
                           and (todos or encerrada_por = eu) group by 1) z), '[]'::jsonb),
    'etapas', coalesce((select jsonb_agg(jsonb_build_object('etapa', e.nome, 'cor', e.cor, 'tipo', e.tipo, 'qtd', z.qtd) order by e.ordem)
                  from public.wa_funil_etapas e join (select etapa_id, count(*) qtd from public.wa_conversas
                         where empresa_id = emp and etapa_desde >= p_de and etapa_desde < p_ate and (todos or atendente = eu) group by 1) z on z.etapa_id = e.id), '[]'::jsonb),
    'notas', coalesce((select jsonb_agg(jsonb_build_object('nota', nota, 'qtd', qtd) order by nota)
                  from (select nota, count(*) qtd from public.wa_avaliacoes where empresa_id = emp and criado_em >= p_de and criado_em < p_ate
                          and (todos or atendente = eu) group by nota) z), '[]'::jsonb)
  ) into r;
  return r;
end $$;

revoke all on function public.wa_pedir_avaliacao(uuid), public.wa_relatorio(timestamptz,timestamptz) from public, anon;
grant execute on function public.wa_pedir_avaliacao(uuid), public.wa_relatorio(timestamptz,timestamptz) to authenticated;
revoke all on function public.wa_capturar_avaliacao() from public, anon, authenticated;
