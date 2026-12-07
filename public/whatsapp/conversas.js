/* =====================================================================
   Wisecred CRM — tela "Conversas" (WhatsApp oficial)
   Encaixe no CRM: rota 'conversas' -> vConversas(); cliques data-act -> WA_ACTS.
   Usa do CRM: h(), render(), toast(), S.clientes, S.propostas, S.meLogin.
   Usa do adaptador: window.sb (supabase-js já logado).
   ===================================================================== */
(function(){
const WA = window.WA = { contas:[], conversas:[], msgs:{}, templates:[], sel:null, filtro:'todas', q:'', carregado:false,
  carregando:false, canal:null, rascunho:{}, tpl:{}, nova:null, enviando:false,
  etiquetas:[], respostas:[], fTag:'', cad:false, sug:null, etapas:[], modo:'lista', arrasta:null,
  notas:{}, equipe:[], motivos:[], acao:null, form:{}, notaTxt:{}, retornos:[], avisados:{}, programadas:[], arquivos:[], anexo:{}, urls:{}, subindo:false, grav:null, rel:{ per:'7', de:'', ate:'', dados:null, carregando:false },
  ia:{ sugerindo:false, resumo:{}, transcrevendo:{} },
  disp:{ lista:null, resumo:{}, itens:{}, novo:null, modelos:null, criar:null, carregando:false, erro:'' } };

const esc = v => (window.h ? window.h(v) : String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
const aviso = (m, erro) => (window.toast ? window.toast(m, erro) : alert(m));
const redesenha = () => window.render && window.render();
const st = () => window.S || {};
const eu = () => (st().meLogin || '').toLowerCase();
const fone = w => { const d = String(w||'').replace(/\D/g,''); let n = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
  if(n.length === 10 && /[6-9]/.test(n[2])) n = n.slice(0,2) + '9' + n.slice(2); // a Meta às vezes omite o 9 do celular
  return n.length === 11 ? `(${n.slice(0,2)}) ${n.slice(2,7)}-${n.slice(7)}` : n.length === 10 ? `(${n.slice(0,2)}) ${n.slice(2,6)}-${n.slice(6)}` : d; };
const hora = iso => { if(!iso) return ''; const d = new Date(iso), hoje = new Date();
  return d.toDateString() === hoje.toDateString() ? d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}) : d.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'}); };
const janelaAberta = c => c.ultima_entrada_em && (Date.now() - new Date(c.ultima_entrada_em).getTime()) < 24*3600e3;
const restaJanela = c => { const ms = new Date(c.ultima_entrada_em).getTime() + 24*3600e3 - Date.now(); const hh = Math.floor(ms/3600e3), mm = Math.floor(ms%3600e3/60e3); return hh ? `${hh}h${String(mm).padStart(2,'0')}` : `${mm} min`; };
const nomeConv = c => { const cli = c.cliente_id && st().clientes && st().clientes[c.cliente_id]; return (cli && cli.nome) || c.nome_contato || fone(c.wa_id); };
const ICONE_ST = { enviando:'🕓', sent:'✓', delivered:'✓✓', read:'<b style="color:#2b8be6">✓✓</b>', failed:'<b style="color:var(--bad,#b8322b)">!</b>' };

/* ---------- carregar e tempo real ---------- */
async function carregar(){
  if(WA.carregando || !window.sb) return; WA.carregando = true;
  try {
    const [ct, cv, tp] = await Promise.all([
      sb.from('wa_contas').select('id,empresa_id,nome,phone_number_id,numero_exibicao,ativa').eq('ativa', true).order('nome'),
      sb.from('wa_conversas').select('*').order('ultima_msg_em', {ascending:false, nullsFirst:false}).limit(300),
      sb.from('wa_templates').select('id,conta_id,nome,idioma,categoria,status,corpo').eq('status','APPROVED').order('nome'),
    ]);
    for(const r of [ct,cv,tp]) if(r.error) throw r.error;
    WA.contas = ct.data; WA.conversas = cv.data; WA.templates = tp.data; WA.carregado = true;
    await carregarListas();
    assinar();
  } catch(e){ aviso('Não foi possível carregar as conversas: ' + (e.message||e), true); }
  WA.carregando = false; redesenha();
}
// Etiquetas e mensagens rápidas (se a tabela ainda não existir, a tela segue sem elas)
async function carregarListas(){
  const [et, rp, fe, mo, eq, rt, pg, aq] = await Promise.all([
    sb.from('wa_etiquetas').select('id,nome,cor,ordem').order('ordem').order('nome'),
    sb.from('wa_respostas').select('*').order('atalho'),
    sb.from('wa_funil_etapas').select('id,nome,cor,ordem,tipo').order('ordem').order('nome'),
    sb.from('wa_motivos').select('id,nome,ordem').order('ordem').order('nome'),
    sb.rpc('wa_equipe'),
    sb.from('wa_retornos').select('*').is('feito_em', null).order('quando').limit(500),
    sb.from('wa_programadas').select('*').in('status', ['pendente','enviando','falhou']).order('quando').limit(500),
    sb.from('wa_arquivos').select('*').order('nome'),
  ]);
  if(!mo.error) WA.motivos = mo.data; WA.temArq = !aq.error; if(!aq.error) WA.arquivos = aq.data || []; WA.temProg = !pg.error; if(!pg.error) WA.programadas = pg.data || []; WA.temFila = !rt.error; if(!rt.error) WA.retornos = rt.data || []; if(!eq.error) WA.equipe = eq.data || [];
  if(!et.error) WA.etiquetas = et.data; if(!rp.error) WA.respostas = rp.data; if(!fe.error) WA.etapas = fe.data;
}
function assinar(){
  if(WA.canal || !sb.channel) return;
  WA.canal = sb.channel('wa-tela')
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_conversas'}, ({new:n, eventType}) => {
      if(eventType === 'DELETE') return;
      const i = WA.conversas.findIndex(c => c.id === n.id); if(i >= 0) WA.conversas[i] = n; else WA.conversas.unshift(n);
      WA.conversas.sort((a,b) => (b.ultima_msg_em||'').localeCompare(a.ultima_msg_em||''));
      if(n.id === WA.sel && n.nao_lidas > 0 && document.hasFocus()) sb.rpc('wa_marcar_lida', {p_conversa:n.id}).then(() => {});
      redesenha();
    })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_mensagens'}, ({new:m}) => {
      const lista = WA.msgs[m.conversa_id]; if(!lista) return;
      const i = lista.findIndex(x => x.id === m.id); if(i >= 0) lista[i] = m; else lista.push(m);
      redesenha(); rolarFim();
    })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_etiquetas'}, () => { clearTimeout(WA._tl); WA._tl = setTimeout(() => carregarListas().then(redesenha), 300); })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_respostas'}, () => { clearTimeout(WA._tl); WA._tl = setTimeout(() => carregarListas().then(redesenha), 300); })
    .on('postgres_changes', {event:'INSERT', schema:'public', table:'wa_notas'}, ({new:n}) => {
      const l = WA.notas[n.conversa_id]; if(!l || l.some(x => x.id === n.id)) return; l.push(n); if(n.conversa_id === WA.sel){ redesenha(); rolarFim(); } })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_motivos'}, () => { clearTimeout(WA._tl); WA._tl = setTimeout(() => carregarListas().then(redesenha), 300); })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_funil_etapas'}, () => { clearTimeout(WA._tl); WA._tl = setTimeout(() => carregarListas().then(redesenha), 300); })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_retornos'}, () => { clearTimeout(WA._tr); WA._tr = setTimeout(recarregarRetornos, 300); })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_arquivos'}, () => { clearTimeout(WA._tl); WA._tl = setTimeout(() => carregarListas().then(redesenha), 300); })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_programadas'}, () => { clearTimeout(WA._tp); WA._tp = setTimeout(recarregarProgramadas, 300); })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_disparos'}, () => { if(WA.modo !== 'disp' || WA.disp.novo || WA.disp.criar) return; clearTimeout(WA._td); WA._td = setTimeout(carregarDisp, 800); })
    .subscribe();
  if(!WA._relogio) WA._relogio = setInterval(avisarRetornos, 60e3);
  setTimeout(avisarRetornos, 3000);
}
async function abrir(id){
  WA.sel = id; WA.nova = null; WA.acao = null; redesenha();
  const [r, n] = await Promise.all([
    sb.from('wa_mensagens').select('*').eq('conversa_id', id).order('criado_em').limit(500),
    sb.from('wa_notas').select('*').eq('conversa_id', id).order('criado_em').limit(300),
  ]);
  if(r.error) return aviso(r.error.message, true);
  WA.notas[id] = n.error ? [] : n.data;
  WA.msgs[id] = r.data; redesenha(); rolarFim();
  const c = WA.conversas.find(x => x.id === id); if(c && c.nao_lidas){ c.nao_lidas = 0; sb.rpc('wa_marcar_lida', {p_conversa:id}).then(r => { if(r.error) console.warn('marcar lida', r.error.message); }); }
}
const rolarFim = () => requestAnimationFrame(() => { const el = document.querySelector('.wa-msgs'); if(el) el.scrollTop = el.scrollHeight; });

/* ---------- envio ---------- */
async function enviar(corpo){
  if(WA.enviando) return; WA.enviando = true; redesenha();
  try {
    const { data, error } = await sb.functions.invoke('whatsapp-enviar', { body: corpo });
    let msg = data && data.erro;
    if(error){ try { msg = (await error.context.json()).erro; } catch(_){ msg = error.message; } }
    if(msg) aviso(msg, true);
    return data && data.ok ? data : null;
  } finally { WA.enviando = false; redesenha(); }
}
async function atualizar(id, campos){
  const r = await sb.from('wa_conversas').update(campos).eq('id', id).select().single();
  if(r.error) return aviso(r.error.message, true);
  const i = WA.conversas.findIndex(c => c.id === id); if(i >= 0) WA.conversas[i] = r.data; redesenha();
}

/* ---------- tela ---------- */
const filtros = [['todas','Todas'],['minhas','Minhas'],['fila','Sem atendente'],['naolidas','Não lidas'],['esperando','Cliente esperando'],['fixadas','Fixadas'],['retornos','Retornos'],['encerradas','Encerradas']];
// Cliente esperando = a última mensagem da conversa foi dele (ninguém respondeu ainda)
const esperando = c => c.status !== 'encerrada' && !!c.ultima_entrada_em && (!c.ultima_msg_em || new Date(c.ultima_entrada_em).getTime() >= new Date(c.ultima_msg_em).getTime() - 1000);
const fixada = c => (c.fixada_por||[]).includes(eu());
const retornosDe = id => WA.retornos.filter(r => r.conversa_id === id);
const vencido = r => new Date(r.quando).getTime() <= Date.now();
function listaFiltrada(funil){
  const q = WA.q.trim().toLowerCase(), qd = q.replace(/\D/g,'');
  return WA.conversas.filter(c => {
    if(funil){ if(c.status === 'encerrada' && (etapaDe(c)||{}).tipo === 'aberto') return false; }
    else if(WA.filtro === 'encerradas' ? c.status !== 'encerrada' : c.status === 'encerrada') return false;
    if(WA.filtro === 'minhas' && c.atendente !== eu()) return false;
    if(WA.filtro === 'fila' && c.atendente) return false;
    if(WA.filtro === 'naolidas' && !c.nao_lidas) return false;
    if(WA.filtro === 'esperando' && !esperando(c)) return false;
    if(WA.filtro === 'fixadas' && !fixada(c)) return false;
    if(WA.filtro === 'retornos' && !retornosDe(c.id).length) return false;
    if(WA.fTag && !(c.etiquetas||[]).includes(WA.fTag)) return false;
    if(q && !nomeConv(c).toLowerCase().includes(q) && !(qd && c.wa_id.includes(qd))) return false;
    return true;
  }).sort((a,b) => (fixada(b) - fixada(a)) || (WA.filtro === 'retornos' ? proxRetorno(a).localeCompare(proxRetorno(b)) : 0));
}
const proxRetorno = c => (retornosDe(c.id)[0] || {}).quando || '9';

window.vConversas = function(){
  if(!window.sb) return `<div class="head"><div><h1>Conversas</h1><p>O WhatsApp aparece aqui quando o sistema estiver no servidor próprio, com login.</p></div></div>`;
  if(!WA.carregado){ carregar(); return `<div class="head"><div><h1>Conversas</h1><p>Carregando…</p></div></div>`; }
  if(!WA.contas.length) return souMaster()
    ? `${CSS}<div class="head"><div><h1>Conversas</h1><p>Cadastre o número de WhatsApp da empresa para começar.</p></div></div><div class="wa wa-so"><section class="wa-chat">${telaConfig()}</section></div>`
    : `<div class="head"><div><h1>Conversas</h1><p>Nenhum número de WhatsApp ligado a esta empresa ainda. Peça ao master para configurar.</p></div></div>`;
  if(WA.sug) requestAnimationFrame(desenharSug);
  requestAnimationFrame(carregarImgs);
  const lista = listaFiltrada(); const naoLidas = WA.conversas.reduce((s,c) => s + (c.status!=='encerrada' ? c.nao_lidas : 0), 0);
  return `${CSS}<div class="head"><div><h1>Conversas</h1><p>${naoLidas ? `${naoLidas} ${naoLidas===1?'mensagem não lida':'mensagens não lidas'}` : 'Tudo lido'} · ${WA.contas.map(c => esc(c.numero_exibicao || c.nome)).join(', ')}</p></div>
    <div class="actions">${WA.modo !== 'lista' ? `<button class="btn" data-act="wa-ver" data-v="lista">Ver conversas</button>` : ''}${WA.etapas.length && WA.modo !== 'funil' ? `<button class="btn" data-act="wa-ver" data-v="funil">Ver funil</button>` : ''}${WA.modo !== 'rel' ? `<button class="btn" data-act="wa-ver" data-v="rel">Relatórios</button>` : ''}${WA.modo !== 'disp' && podeDisp() ? `<button class="btn" data-act="wa-ver" data-v="disp">Disparos</button>` : ''}<button class="btn" data-act="wa-cad">Ajustes do atendimento</button>${souMaster() ? `<button class="btn" data-act="wa-config">Configurar WhatsApp</button>` : ''}<button class="btn pri" data-act="wa-nova">Nova conversa</button></div></div>
  ${WA.modo === 'disp' && !WA.cad && !WA.config ? telaDisp() : WA.modo === 'rel' && !WA.cad && !WA.config ? telaRel() : WA.modo === 'funil' && WA.etapas.length && !WA.cad && !WA.config ? telaFunil() : `<div class="wa">
    <aside class="wa-lista">
      <input type="search" placeholder="Buscar nome ou telefone" value="${esc(WA.q)}" data-wa-q aria-label="Buscar conversa">
      <div class="wa-filtros">${filtros.map(([k,t]) => `<button class="${WA.filtro===k?'on':''}" data-act="wa-filtro" data-v="${k}">${t}</button>`).join('')}</div>
      ${WA.etiquetas.length ? `<select class="wa-ftag" data-wa-ftag aria-label="Filtrar por etiqueta"><option value="">Todas as etiquetas</option>${WA.etiquetas.map(e => `<option${e.nome===WA.fTag?' selected':''}>${esc(e.nome)}</option>`).join('')}</select>` : ''}
      <div class="wa-itens">${lista.length ? lista.map(itemLista).join('') : `<p class="wa-vazio">Nenhuma conversa aqui.</p>`}</div>
    </aside>
    <section class="wa-chat">${WA.config ? telaConfig() : WA.cad ? telaCad() : WA.nova ? telaNova() : WA.sel ? telaChat() : telaPainel()}</section>
  </div>`}`;
};

/* ---------- funil (Kanban) ---------- */
const dinheiro = v => v == null || v === '' ? '' : Number(v).toLocaleString('pt-BR', {style:'currency', currency:'BRL', maximumFractionDigits:0});
const etapaDe = c => WA.etapas.find(e => e.id === c.etapa_id) || WA.etapas[0];
const diasNa = c => { const d = Math.floor((Date.now() - new Date(c.etapa_desde || c.criado_em).getTime()) / 864e5); return !isFinite(d) ? '—' : d < 1 ? 'hoje' : d + 'd'; };
function telaFunil(){
  const tipoEt = Object.fromEntries(WA.etapas.map(e => [e.id, e.tipo]));
  const cards = listaFiltrada(true);
  const porEtapa = Object.fromEntries(WA.etapas.map(e => [e.id, []]));
  cards.forEach(c => { const e = etapaDe(c); if(e) porEtapa[e.id].push(c); });
  return `<div class="wa-funil-filtros">
      <input type="search" placeholder="Buscar nome ou telefone" value="${esc(WA.q)}" data-wa-q aria-label="Buscar conversa">
      <div class="wa-filtros">${filtros.filter(f => f[0] !== 'encerradas').map(([k,t]) => `<button class="${WA.filtro===k?'on':''}" data-act="wa-filtro" data-v="${k}">${t}</button>`).join('')}</div>
      ${WA.etiquetas.length ? `<select class="wa-ftag" data-wa-ftag aria-label="Filtrar por etiqueta"><option value="">Todas as etiquetas</option>${WA.etiquetas.map(e => `<option${e.nome===WA.fTag?' selected':''}>${esc(e.nome)}</option>`).join('')}</select>` : ''}
      <small class="wa-nota">Arraste o cartão para mudar de etapa. Clique para abrir a conversa numa janela.</small></div>
  <div class="wa-quadro">${WA.etapas.map(e => { const cs = porEtapa[e.id].sort((a,b) => (b.ultima_msg_em||'').localeCompare(a.ultima_msg_em||''));
    const soma = cs.reduce((t,c) => t + (Number(c.valor_estimado)||0), 0);
    return `<section class="wa-col" data-coluna="${e.id}" style="--cor:${e.cor}">
      <header><span class="n">${cs.length}</span><b title="${esc(e.nome)}">${esc(e.nome)}</b>${e.tipo !== 'aberto' ? `<em class="${e.tipo}">${e.tipo === 'ganho' ? 'ganho' : 'perdido'}</em>` : ''}${soma ? `<small>${dinheiro(soma)}</small>` : ''}</header>
      <div class="wa-cards">${cs.map(cartao).join('') || '<p class="wa-vazio">Arraste um cartão para cá.</p>'}</div></section>`; }).join('')}</div>
  ${popConversa()}`;
}
// Conversa aberta por cima do funil (pop-up), sem sair da tela
function popConversa(){
  if(!WA.pop || !WA.sel || !WA.conversas.some(c => c.id === WA.sel)) return '';
  return `<div class="wa-pop-fundo" data-act="wa-pop-fechar"><div class="wa-pop" role="dialog" aria-modal="true" aria-label="Conversa">
    <div class="wa-pop-cab"><b>Conversa</b><span><button class="btn" data-act="wa-pop-lista" title="Abrir na tela de conversas">Abrir na tela de conversas</button><button class="btn ic" data-act="wa-pop-fechar" data-x="1" aria-label="Fechar" title="Fechar (Esc)">✕</button></span></div>
    <section class="wa-chat">${telaChat()}</section></div></div>`;
}
const iniciais = n => String(n||'?').trim().split(/\s+/).filter(Boolean).slice(0,2).map(x => x[0]).join('').toUpperCase() || '?';
const dataCurta = iso => iso ? new Date(iso).toLocaleDateString('pt-BR', {day:'2-digit', month:'2-digit', year:'2-digit'}) : '';
const cartao = c => `<article class="wa-card" draggable="true" data-card="${c.id}" data-act="wa-card" data-id="${c.id}" tabindex="0">
  ${(c.etiquetas||[]).length ? `<div class="wa-tgs">${c.etiquetas.slice(0,4).map(n => chip(n)).join('')}${c.etiquetas.length > 4 ? `<span class="wa-tg mais">+${c.etiquetas.length-4}</span>` : ''}</div>` : ''}
  <b>${fixada(c) ? '<span title="Fixada">📌</span> ' : ''}${esc(nomeConv(c))}</b>
  <div class="ctt"><span class="av">${esc(iniciais(nomeConv(c)))}</span><span><small>${c.atendente ? esc(nomeLogin(c.atendente)) : 'Sem atendente'}</small><small>${fone(c.wa_id)}</small></span></div>
  <div class="rod">${c.criado_em ? `<span title="Entrou em ${dataCurta(c.criado_em)}">📅 ${dataCurta(c.criado_em)}</span>` : ''}<span title="Tempo parado nesta etapa">⏱ ${diasNa(c)}</span>${c.valor_estimado ? `<span class="v">${dinheiro(c.valor_estimado)}</span>` : ''}
    <span class="dir">${c.nao_lidas ? `<i title="Mensagens não lidas">${c.nao_lidas}</i>` : ''}${c.qualificacao ? `<span class="q ${c.qualificacao}" title="Qualificação: ${c.qualificacao === 'qualificado' ? 'qualificado' : 'desqualificado'}">${c.qualificacao === 'qualificado' ? '✓' : '✕'}</span>` : `<span class="q" title="Qualificação: aguardando">○</span>`}<span class="ver" title="Ver conversa">💬</span></span></div></article>`;

function barraFunil(c){
  if(!WA.etapas.length) return '';
  const e = etapaDe(c);
  return `<div class="wa-funilbar"><label>Etapa<select data-wa-etapa>${WA.etapas.map(x => `<option value="${x.id}"${x.id===(e&&e.id)?' selected':''}>${esc(x.nome)}</option>`).join('')}</select></label>
    <label>Valor estimado<input data-wa-valor inputmode="decimal" placeholder="R$ 0" value="${c.valor_estimado != null ? esc(Number(c.valor_estimado).toLocaleString('pt-BR')) : ''}"></label>
    <label>Qualificação<select data-wa-qualif><option value="">—</option><option value="qualificado"${c.qualificacao==='qualificado'?' selected':''}>Qualificado</option><option value="desqualificado"${c.qualificacao==='desqualificado'?' selected':''}>Desqualificado</option></select></label>
    <small>há ${diasNa(c).replace('hoje','menos de 1 dia')} nesta etapa</small></div>`;
}

const itemLista = c => `<button class="wa-item${c.id===WA.sel?' sel':''}" data-act="wa-abrir" data-id="${c.id}">
  <span class="av">${esc(nomeConv(c).trim().charAt(0).toUpperCase() || '?')}</span>
  <span class="tx"><b>${fixada(c) ? '<span title="Fixada">📌</span> ' : ''}${esc(nomeConv(c))}${(r => r ? ` <span class="wa-rt${vencido(r)?' venc':''}" title="Retorno ${quando(r.quando)}">⏰ ${hora(r.quando)}</span>` : '')(retornosDe(c.id)[0])}${progDe(c.id).some(p => p.status === 'falhou') ? ' <span class="wa-rt venc" title="Mensagem programada não enviada">🕓!</span>' : progDe(c.id).length ? ' <span class="wa-rt" title="Mensagem programada">🕓</span>' : ''}</b><small>${esc(c.ultima_msg_texto || '')}</small>${(c.etiquetas||[]).length ? `<span class="wa-tgs">${c.etiquetas.slice(0,3).map(n => chip(n)).join('')}${c.etiquetas.length > 3 ? `<span class="wa-tg mais">+${c.etiquetas.length-3}</span>` : ''}</span>` : ''}</span>
  <span class="mt"><small${esperando(c) ? ' class="esp" title="Cliente esperando resposta"' : ''}>${hora(c.ultima_msg_em)}</small>${c.nao_lidas ? `<i>${c.nao_lidas}</i>` : c.atendente ? `<em title="${esc(c.atendente)}">${esc(c.atendente.split('@')[0])}</em>` : ''}</span></button>`;

function telaChat(){
  const c = WA.conversas.find(x => x.id === WA.sel); if(!c) return '';
  const msgs = WA.msgs[c.id]; const cli = c.cliente_id && st().clientes && st().clientes[c.cliente_id];
  const props = Object.values(st().propostas || {}).filter(p => c.cliente_id && p.clienteId === c.cliente_id);
  const aberta = janelaAberta(c);
  return `<header class="wa-topo">
      <div><b>${esc(nomeConv(c))}</b><small>${fone(c.wa_id)}${c.nome_contato && cli ? ' · no WhatsApp: ' + esc(c.nome_contato) : ''}</small></div>
      <div class="wa-acoes">
        ${WA.temFila ? `<button class="btn ic${fixada(c)?' on':''}" data-act="wa-fixar" title="${fixada(c)?'Desafixar':'Fixar no topo da lista'}" aria-label="${fixada(c)?'Desafixar':'Fixar'}">📌</button>
        <button class="btn ic" data-act="wa-naolida" title="Marca como não lida e fecha a conversa">● Não lida</button>
        <button class="btn ic" data-act="wa-acao" data-v="retorno" title="Agendar retorno" aria-label="Agendar retorno">⏰</button>` : ''}
        ${cli ? `<button class="btn" data-act="wa-ver-cliente" data-id="${esc(cli.id)}">Ficha do cliente</button>`
              : `<button class="btn" data-act="wa-ligar-cliente">Ligar a um cliente</button>`}
        ${props.length ? `<select data-wa-prop aria-label="Proposta"><option value="">Proposta…</option>${props.map(p => `<option value="${esc(p.id)}"${p.id===c.proposta_id?' selected':''}>${esc((p.numero||p.id) + ' · ' + (p.banco||'') + ' · ' + (p.status||''))}</option>`).join('')}</select>` : ''}
        ${c.atendente === eu() ? '' : `<button class="btn" data-act="wa-assumir">${c.atendente ? 'Transferir para mim' : 'Assumir'}</button>`}
        ${WA.equipe.length ? `<button class="btn" data-act="wa-acao" data-v="transferir">Transferir</button>` : ''}
        ${c.status === 'encerrada' ? `<button class="btn" data-act="wa-status" data-v="aberta">Reabrir</button>` : (WA.motivos.length ? `<button class="btn" data-act="wa-acao" data-v="encerrar">Encerrar</button>` : `<button class="btn" data-act="wa-status" data-v="encerrada">Encerrar</button>`)}
      </div></header>
    ${barraEtiquetas(c)}
    ${barraFunil(c)}
    ${retornosDe(c.id).map(r => `<div class="wa-faixa ${vencido(r)?'ruim':'cinza'} wa-faixa-rt"><span>⏰ Retorno ${vencido(r)?'vencido desde':'em'} <b>${quando(r.quando)}</b> para ${esc(nomeLogin(r.dono))}${r.texto ? ': ' + esc(r.texto) : ''}</span>
      <span><button class="lnk" data-act="wa-rt-feito" data-id="${r.id}">Feito</button> · <button class="lnk" data-act="wa-rt-apagar" data-id="${r.id}">Apagar</button></span></div>`).join('')}
    ${c.optout_em ? `<div class="wa-faixa ruim">O cliente pediu para não receber mensagens em ${new Date(c.optout_em).toLocaleDateString('pt-BR')}. Envio bloqueado. <button class="lnk" data-act="wa-optin">Cliente pediu para voltar</button></div>` : ''}
    ${c.status === 'encerrada' && c.motivo_encerramento ? `<div class="wa-faixa cinza">Encerrada${c.encerrada_em ? ' em ' + new Date(c.encerrada_em).toLocaleDateString('pt-BR') : ''}${c.encerrada_por ? ' por ' + esc(c.encerrada_por.split('@')[0]) : ''}. Motivo: <b>${esc(c.motivo_encerramento)}</b></div>` : ''}
    ${progDe(c.id).map(faixaProg).join('')}
    <div class="wa-msgs">${!msgs ? '<p class="wa-vazio">Carregando…</p>' : linhaDoTempo(c.id) || '<p class="wa-vazio">Sem mensagens.</p>'}</div>
    <footer class="wa-rodape">${WA.acao ? painelAcao(c) : `${c.optout_em ? '' : aberta ? `
      <div class="wa-janela">Janela de conversa aberta por mais ${restaJanela(c)}</div>
      ${WA.grav && WA.grav.conversa === c.id ? `<div class="wa-anexo wa-grav"><span class="rec">●</span> Gravando <b data-wa-rec-t>${fmtSeg(WA.grav.seg)}</b><button class="btn" data-act="wa-grav-cancelar">Cancelar</button><button class="btn pri" data-act="wa-grav-enviar">Parar e enviar</button></div>` : ''}
      ${WA.subindo ? '<div class="wa-anexo">Enviando arquivo…</div>' : WA.anexo[c.id] ? `<div class="wa-anexo">${iconeArq(WA.anexo[c.id].mime)} <b>${esc(WA.anexo[c.id].nome)}</b> <small>${tamanhoArq(WA.anexo[c.id].tamanho)}${tipoMeta(WA.anexo[c.id].mime) === 'audio' ? ' · áudio vai sem legenda' : ' · o texto abaixo vai como legenda'}</small><button class="lnk" data-act="wa-anexo-rm" aria-label="Tirar anexo">Tirar</button></div>` : ''}
      <div class="wa-digitar"><div class="wa-sug" role="listbox" hidden></div>
      ${WA.temArq ? `<label class="btn wa-raio" title="Anexar foto, PDF, áudio ou vídeo" aria-label="Anexar arquivo">📎<input type="file" data-wa-file hidden></label><input type="file" accept="audio/*" capture data-wa-file data-wa-file-audio hidden>${podeGravar() ? `<button class="btn wa-raio" data-act="wa-gravar" title="Gravar áudio" aria-label="Gravar áudio">🎤</button>` : ''}` : ''}
      <button class="btn wa-raio" data-act="wa-rapidas" title="Mensagens rápidas (ou digite / na mensagem)" aria-label="Mensagens rápidas">/</button>
      <button class="btn wa-raio" data-act="wa-ia-sugerir" title="Sugerir resposta com IA (você revisa antes de enviar)" aria-label="Sugerir resposta com IA"${WA.ia.sugerindo ? ' disabled' : ''}>${WA.ia.sugerindo ? '…' : '✨'}</button>
      <textarea rows="2" placeholder="Escreva a mensagem. Digite / para mensagens rápidas. Enter envia, Shift+Enter quebra linha" data-wa-txt>${esc(WA.rascunho[c.id]||'')}</textarea>
      <button class="btn pri" data-act="wa-enviar"${WA.enviando?' disabled':''}>Enviar</button></div>` : `
      <div class="wa-faixa">Passaram 24h desde a última mensagem do cliente. Pela regra da Meta, só dá para retomar com um modelo aprovado.</div>
      ${formModelo(c.conta_id)}`}
      <div class="wa-lnks"><button class="lnk wa-lnk-nota" data-act="wa-acao" data-v="nota">📝 Nota interna (o cliente não vê)</button><button class="lnk wa-lnk-nota" data-act="wa-ia-resumo">✨ Resumo da conversa</button>${WA.temProg && !c.optout_em ? `<button class="lnk wa-lnk-nota" data-act="wa-acao" data-v="programar">🕓 Programar mensagem</button>` : ''}</div>`}</footer>`;
}

/* ---------- notas internas, transferir e encerrar ---------- */
function linhaDoTempo(id){
  const itens = (WA.msgs[id]||[]).map(m => ({ t:m.criado_em, h:balao(m) }))
    .concat((WA.notas[id]||[]).map(n => ({ t:n.criado_em, h:balaoNota(n) })));
  return itens.sort((a,b) => (a.t||'').localeCompare(b.t||'')).map(x => x.h).join('');
}
const quando = iso => new Date(iso).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
const nomeLogin = l => { const p = WA.equipe.find(x => x.login === l); return p ? p.nome : (l||'').split('@')[0]; };
const balaoNota = n => n.tipo === 'evento'
  ? `<div class="wa-evento">${esc(n.texto)} · ${esc(nomeLogin(n.autor))} · ${quando(n.criado_em)}</div>`
  : `<div class="wa-b nota"><small class="tag">📝 Nota interna de ${esc(nomeLogin(n.autor))}</small><p>${esc(n.texto).replace(/\n/g,'<br>')}</p><small class="h">${quando(n.criado_em)}</small></div>`;
function painelAcao(c){
  const f = WA.form;
  if(WA.acao === 'nota') return `<div class="wa-painel nota"><b>Nota interna</b><small>Só a equipe vê. Não vai para o WhatsApp.</small>
    <textarea rows="3" data-wa-nota placeholder="Ex.: cliente pediu retorno amanhã às 10h">${esc(WA.notaTxt[c.id]||'')}</textarea>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-salvar-nota">Salvar nota</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
  if(WA.acao === 'transferir') return `<div class="wa-painel"><b>Transferir conversa</b>
    <label>Para<select data-wa-f="para"><option value="">Fila (sem atendente)</option>${WA.equipe.filter(p => p.login !== c.atendente).map(p => `<option value="${esc(p.login)}"${f.para===p.login?' selected':''}>${esc(p.nome)}${p.login===eu()?' (eu)':''}</option>`).join('')}</select></label>
    <label>Recado para o colega (opcional)<input data-wa-f="obs" value="${esc(f.obs||'')}" placeholder="Ex.: já mandou o contracheque, falta o extrato"></label>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-transferir">Transferir</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
  if(WA.acao === 'encerrar') return `<div class="wa-painel"><b>Encerrar conversa</b>
    <label>Motivo<select data-wa-f="motivo"><option value="">Escolha…</option>${WA.motivos.map(m => `<option${f.motivo===m.nome?' selected':''}>${esc(m.nome)}</option>`).join('')}</select></label>
    <label>Observação (opcional)<input data-wa-f="obs" value="${esc(f.obs||'')}" placeholder="Ex.: pedir extrato atualizado em março"></label>
    ${janelaAberta(c) && !c.optout_em ? `<label class="wa-chk"><input type="checkbox" data-wa-aval${f.aval !== false ? ' checked' : ''}> Pedir nota de 0 a 10 ao cliente</label><small>Vai a mensagem: "${esc(preencher(TEXTO_AVAL))}"</small>` : ''}
    <div class="wa-acoes"><button class="btn pri" data-act="wa-encerrar">Encerrar</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
  if(WA.acao === 'programar') return painelProgramar(c);
  if(WA.acao === 'resumo'){ const r = WA.ia.resumo[c.id];
    return `<div class="wa-painel nota"><b>✨ Resumo da conversa</b><small>Feito pela IA com as últimas mensagens e notas. Confira antes de usar.</small>
    ${r == null ? '<p class="prev">Resumindo…</p>' : `<textarea rows="6" data-wa-resumo>${esc(r)}</textarea>`}
    <div class="wa-acoes">${r == null ? '' : `<button class="btn pri" data-act="wa-ia-nota">Salvar como nota interna</button><button class="btn" data-act="wa-ia-resumo">Refazer</button>`}<button class="btn" data-act="wa-acao" data-v="">Fechar</button></div></div>`; }
  if(WA.acao === 'retorno'){ if(!f.quando) f.quando = amanha9();
    return `<div class="wa-painel"><b>Agendar retorno</b><small>Lembrete para retomar este cliente. Quem for o responsável recebe um aviso na hora.</small>
    <label>Quando<input type="datetime-local" data-wa-f="quando" value="${esc(f.quando)}"></label>
    <label>Lembrete (opcional)<input data-wa-f="texto" value="${esc(f.texto||'')}" placeholder="Ex.: ligar depois do pagamento do dia 5"></label>
    ${WA.equipe.length > 1 ? `<label>Responsável<select data-wa-f="dono">${WA.equipe.map(p => `<option value="${esc(p.login)}"${(f.dono||eu())===p.login?' selected':''}>${esc(p.nome)}${p.login===eu()?' (eu)':''}</option>`).join('')}</select></label>` : ''}
    <div class="wa-acoes"><button class="btn pri" data-act="wa-rt-salvar">Agendar</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`; }
  return '';
}
const amanha9 = () => { const d = new Date(Date.now() + 864e5); d.setHours(9,0,0,0); return localDT(d); };
const localDT = d => new Date(d.getTime() - d.getTimezoneOffset()*6e4).toISOString().slice(0,16);

/* ---------- mensagens programadas ---------- */
const progDe = id => WA.programadas.filter(p => p.conversa_id === id);
const faixaProg = p => p.status === 'falhou'
  ? `<div class="wa-faixa ruim wa-faixa-rt"><span>🕓 Mensagem programada para ${quando(p.quando)} <b>não foi enviada</b>: ${esc(p.erro || 'erro')}</span><span><button class="lnk" data-act="wa-pg-apagar" data-id="${p.id}">Ok, tirar aviso</button></span></div>`
  : `<div class="wa-faixa cinza wa-faixa-rt"><span>🕓 ${p.status === 'enviando' ? 'Enviando agora' : 'Programada para <b>' + quando(p.quando) + '</b>'}${p.tipo === 'template' ? ' (modelo ' + esc((p.template||{}).nome || '') + ')' : ''}: ${esc((p.texto || '').slice(0,140))}${(p.texto||'').length > 140 ? '…' : ''} · ${esc(nomeLogin(p.criado_por))}</span>
      ${p.status === 'pendente' ? `<span><button class="lnk" data-act="wa-pg-apagar" data-id="${p.id}">Cancelar</button></span>` : ''}</div>`;
function painelProgramar(c){
  const f = WA.form; if(!f.quando) f.quando = amanha9(); if(!f.ptipo) f.ptipo = 'text';
  const tps = WA.templates.filter(t => !t.conta_id || t.conta_id === c.conta_id);
  const t = tps.find(x => x.id === f.ptpl) || tps[0]; const n = t ? ((t.corpo||'').match(/\{\{\d+\}\}/g) || []).length : 0;
  const fecha = c.ultima_entrada_em ? new Date(new Date(c.ultima_entrada_em).getTime() + 24*3600e3) : null;
  const q = new Date(f.quando); const foraJanela = f.ptipo === 'text' && (!fecha || q > fecha);
  return `<div class="wa-painel"><b>Programar mensagem</b><small>Sai sozinha na data e hora escolhidas, em nome de quem programou.</small>
    <label>Quando<input type="datetime-local" data-wa-f="quando" data-wa-redraw value="${esc(f.quando)}"></label>
    <label>Tipo<select data-wa-f="ptipo"><option value="text"${f.ptipo==='text'?' selected':''}>Texto livre</option>${tps.length ? `<option value="template"${f.ptipo==='template'?' selected':''}>Modelo aprovado</option>` : ''}</select></label>
    ${f.ptipo === 'template' && t ? `<label>Modelo<select data-wa-f="ptpl">${tps.map(x => `<option value="${x.id}"${x.id===t.id?' selected':''}>${esc(x.nome)}</option>`).join('')}</select></label>
      <p class="prev">${esc(t.corpo||'')}</p>
      ${Array.from({length:n}, (_,i) => `<input placeholder="Variável {{${i+1}}}" data-wa-f="pv${i}" value="${esc(f['pv'+i]||'')}">`).join('')}`
    : `<textarea rows="3" data-wa-f="ptexto" placeholder="Escreva a mensagem">${esc(f.ptexto||'')}</textarea>
      ${foraJanela ? `<div class="wa-faixa">${fecha && fecha > new Date() ? 'A janela de 24h deste cliente fecha em ' + quando(fecha.toISOString()) + '.' : 'A janela de 24h deste cliente está fechada.'} Se ele não escrever até a hora marcada, a Meta não deixa sair texto livre e a mensagem fica como não enviada. Para garantir, use um modelo aprovado.</div>` : ''}`}
    <div class="wa-acoes"><button class="btn pri" data-act="wa-pg-salvar">Programar</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
}
async function recarregarProgramadas(){
  const r = await sb.from('wa_programadas').select('*').in('status', ['pendente','enviando','falhou']).order('quando').limit(500);
  if(!r.error){ WA.programadas = r.data || []; redesenha(); }
}

/* ---------- retornos e painel ---------- */
async function recarregarRetornos(){
  const r = await sb.from('wa_retornos').select('*').is('feito_em', null).order('quando').limit(500);
  if(!r.error){ WA.retornos = r.data || []; redesenha(); }
}
function avisarRetornos(){
  if(!WA.retornos.length) return;
  WA.retornos.filter(r => r.dono === eu() && vencido(r) && !WA.avisados[r.id]).slice(0,3).forEach(r => {
    WA.avisados[r.id] = true; const c = WA.conversas.find(x => x.id === r.conversa_id);
    aviso(`⏰ Retorno: ${c ? nomeConv(c) : 'cliente'}${r.texto ? ' · ' + r.texto : ''}`);
  });
}
/* ---------- relatórios ---------- */
const TEXTO_AVAL = 'Obrigado pelo contato, {nome}! De 0 a 10, quanto você recomendaria o nosso atendimento? Responda só com o número.';
function periodoRel(){
  const r = WA.rel, agora = new Date(), ini = d => { d.setHours(0,0,0,0); return d; };
  if(r.per === 'hoje') return [ini(new Date()), agora];
  if(r.per === 'mes') return [ini(new Date(agora.getFullYear(), agora.getMonth(), 1)), agora];
  if(r.per === 'mespass') return [new Date(agora.getFullYear(), agora.getMonth()-1, 1), new Date(agora.getFullYear(), agora.getMonth(), 1)];
  if(r.per === 'outro' && r.de && r.ate){ const a = new Date(r.ate + 'T00:00'); a.setDate(a.getDate()+1); return [new Date(r.de + 'T00:00'), a]; }
  const d = ini(new Date()); d.setDate(d.getDate() - (+r.per - 1)); return [d, agora];
}
async function carregarRel(){
  const [de, ate] = periodoRel(); WA.rel.carregando = true; redesenha();
  const r = await sb.rpc('wa_relatorio', { p_de:de.toISOString(), p_ate:ate.toISOString() });
  WA.rel.carregando = false; if(r.error){ WA.rel.dados = null; WA.rel.erro = /function|does not exist/i.test(r.error.message) ? 'Os relatórios ainda não foram ligados no banco.' : r.error.message; }
  else { WA.rel.dados = r.data; WA.rel.erro = ''; } redesenha();
}
const tempo = s => s == null ? '—' : s < 60 ? Math.round(s) + ' s' : s < 3600 ? Math.round(s/60) + ' min' : s < 86400 ? (s/3600).toFixed(1).replace('.', ',') + ' h' : (s/86400).toFixed(1).replace('.', ',') + ' dias';
function telaRel(){
  const r = WA.rel, d = r.dados, per = [['hoje','Hoje'],['7','7 dias'],['30','30 dias'],['mes','Este mês'],['mespass','Mês passado'],['outro','Escolher datas']];
  const barras = (itens, rot, cor) => { const max = Math.max(1, ...itens.map(x => x.qtd)); return itens.map(x => `<div class="wa-barra"><span title="${esc(rot(x))}">${esc(rot(x))}</span><i style="width:${Math.max(3, x.qtd/max*100)}%;background:${cor(x)}"></i><b>${x.qtd}</b></div>`).join(''); };
  const notas = d ? d.notas : [], nn = notas.reduce((t,x) => t + x.qtd, 0), media = nn ? notas.reduce((t,x) => t + x.nota*x.qtd, 0)/nn : null;
  const prom = notas.filter(x => x.nota >= 9).reduce((t,x) => t + x.qtd, 0), detr = notas.filter(x => x.nota <= 6).reduce((t,x) => t + x.qtd, 0);
  const num = (v, t, dica) => `<div class="wa-num"${dica ? ` title="${esc(dica)}"` : ''}><b>${v}</b><small>${t}</small></div>`;
  return `<div class="wa-rel">
    <div class="wa-filtros wa-rel-per">${per.map(([k,t]) => `<button class="${r.per===k?'on':''}" data-act="wa-rel-per" data-v="${k}">${t}</button>`).join('')}
      ${r.per === 'outro' ? `<input type="date" data-wa-rel="de" value="${esc(r.de)}" aria-label="De"><input type="date" data-wa-rel="ate" value="${esc(r.ate)}" aria-label="Até"><button class="btn pri" data-act="wa-rel-ir">Ver</button>` : ''}</div>
    ${r.carregando ? '<p class="wa-vazio">Calculando…</p>' : r.erro ? `<p class="wa-vazio">${esc(r.erro)}</p>` : !d ? '' : `
    ${d.todos ? '' : '<p class="wa-nota">Você está vendo só os seus números. Quem edita o atendimento vê a equipe toda.</p>'}
    <div class="wa-nums">${num(d.novas, 'conversas novas')}${num(d.recebidas, 'mensagens recebidas')}${num(d.enviadas, 'mensagens enviadas')}${num(tempo(d.mediana_seg), 'tempo típico de resposta', 'Metade das respostas saiu mais rápido que isso (mediana).')}${num(d.sem_resposta, 'clientes sem resposta', 'O cliente escreveu e ninguém respondeu ainda.')}${num(media == null ? '—' : media.toFixed(1).replace('.', ','), nn ? `nota média (${nn} ${nn === 1 ? 'avaliação' : 'avaliações'})` : 'nota média')}</div>
    <h4>Por atendente</h4>
    ${d.atendentes.length ? `<div class="wa-tabwrap"><table class="wa-tab"><thead><tr><th>Atendente</th><th>Conversas</th><th>Mensagens enviadas</th><th>Tempo típico de resposta</th><th>Encerradas</th><th>Nota média</th></tr></thead><tbody>
      ${d.atendentes.map(a => `<tr><td>${esc(nomeLogin(a.login))}</td><td>${a.conversas}</td><td>${a.enviadas}</td><td>${tempo(a.mediana_seg)}${a.respondidas ? ` <small>(${a.respondidas})</small>` : ''}</td><td>${a.encerradas || ''}</td><td>${a.nota_media != null ? String(a.nota_media).replace('.', ',') + ` <small>(${a.notas})</small>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="wa-nota">Nenhum atendimento no período.</p>'}
    <div class="wa-rel-cols">
      <div><h4>Motivos de encerramento</h4>${d.motivos.length ? barras(d.motivos, x => x.motivo, () => 'var(--accent,#2747b8)') : '<p class="wa-nota">Nenhuma conversa encerrada no período.</p>'}</div>
      <div><h4>Entraram em cada etapa do funil</h4>${d.etapas.length ? barras(d.etapas, x => x.etapa, x => x.cor) : '<p class="wa-nota">Nenhuma mudança de etapa no período.</p>'}</div>
      <div><h4>Avaliações (0 a 10)</h4>${nn ? `<p class="wa-nota">${Math.round(prom/nn*100)}% deram 9 ou 10 · ${Math.round(detr/nn*100)}% deram 6 ou menos</p>${barras(notas.slice().reverse(), x => 'Nota ' + x.nota, x => x.nota >= 9 ? '#16a34a' : x.nota >= 7 ? '#eab308' : '#dc2626')}` : '<p class="wa-nota">Nenhuma avaliação no período. Ao encerrar uma conversa, marque "Pedir nota de 0 a 10".</p>'}</div>
    </div>`}</div>`;
}

function telaPainel(){
  const ab = WA.conversas.filter(c => c.status !== 'encerrada'), hoje = new Date().toDateString();
  const enc = WA.conversas.filter(c => c.status === 'encerrada' && c.encerrada_em && new Date(c.encerrada_em).toDateString() === hoje);
  const num = (n, t, f) => `<button class="wa-num" data-act="wa-filtro" data-v="${f}"><b>${n}</b><small>${t}</small></button>`;
  const pessoas = {};
  ab.forEach(c => { const k = c.atendente || ''; const p = pessoas[k] = pessoas[k] || { ab:0, nl:0, esp:0, enc:0 }; p.ab++; if(c.nao_lidas) p.nl++; if(esperando(c)) p.esp++; });
  enc.forEach(c => { const k = c.encerrada_por || c.atendente || ''; (pessoas[k] = pessoas[k] || { ab:0, nl:0, esp:0, enc:0 }).enc++; });
  const linhas = Object.entries(pessoas).sort((a,b) => (a[0]==='') - (b[0]==='') || b[1].ab - a[1].ab);
  const fimHoje = new Date(); fimHoje.setHours(23,59,59,999);
  const rts = WA.retornos.filter(r => new Date(r.quando) <= fimHoje).slice(0, 30);
  return `<div class="wa-painel-geral">
    <h3>Painel do atendimento</h3>
    <div class="wa-nums">${num(ab.filter(c => c.nao_lidas).length,'com mensagem não lida','naolidas')}${num(ab.filter(esperando).length,'cliente esperando resposta','esperando')}${num(ab.filter(c => !c.atendente).length,'sem atendente','fila')}${num(ab.length,'abertas','todas')}${num(enc.length,'encerradas hoje','encerradas')}</div>
    <h4>Por atendente</h4>
    ${linhas.length ? `<table class="wa-tab"><thead><tr><th>Atendente</th><th>Abertas</th><th>Não lidas</th><th>Esperando</th><th>Encerradas hoje</th></tr></thead><tbody>
      ${linhas.map(([l,p]) => `<tr><td>${l ? esc(nomeLogin(l)) : '<i>Sem atendente</i>'}</td><td>${p.ab}</td><td>${p.nl || ''}</td><td${p.esp ? ' class="esp"' : ''}>${p.esp || ''}</td><td>${p.enc || ''}</td></tr>`).join('')}</tbody></table>` : '<p class="wa-vazio">Nenhuma conversa aberta.</p>'}
    <h4>Retornos para hoje${rts.some(vencido) ? ' e atrasados' : ''}</h4>
    ${rts.length ? `<ul class="wa-rts">${rts.map(r => { const c = WA.conversas.find(x => x.id === r.conversa_id);
      return `<li class="${vencido(r)?'venc':''}"><button class="lnk" data-act="wa-abrir" data-id="${r.conversa_id}">${esc(c ? nomeConv(c) : 'Conversa')}</button> <small>${quando(r.quando)} · ${esc(nomeLogin(r.dono))}${r.texto ? ' · ' + esc(r.texto) : ''}</small></li>`; }).join('')}</ul>` : '<p class="wa-nota">Nenhum retorno para hoje.</p>'}
    <p class="wa-nota">Escolha uma conversa à esquerda para abrir.</p></div>`;
}
async function rpc(nome, args, ok){
  const r = await sb.rpc(nome, args); if(r.error){ aviso(r.error.message, true); return false; }
  if(ok) aviso(ok); return true;
}
async function recarregarConversa(id){
  const [c, n] = await Promise.all([sb.from('wa_conversas').select('*').eq('id', id).maybeSingle(), sb.from('wa_notas').select('*').eq('conversa_id', id).order('criado_em').limit(300)]);
  const i = WA.conversas.findIndex(x => x.id === id);
  if(c.data){ if(i >= 0) WA.conversas[i] = c.data; } else if(i >= 0){ WA.conversas.splice(i, 1); if(WA.sel === id) WA.sel = null; } // transferiu e deixou de ver
  if(!n.error) WA.notas[id] = n.data;
  redesenha(); rolarFim();
}

/* ---------- arquivos ---------- */
const tipoMeta = mime => { mime = (mime||'').toLowerCase(); return /^image\/(jpeg|png)$/.test(mime) ? 'image' : /^video\/(mp4|3gpp)$/.test(mime) ? 'video' : /^audio\/(aac|mp4|mpeg|amr|ogg|x-m4a|mp3)$/.test(mime) ? 'audio' : 'document'; };
const LIMITE = { image:5, video:16, audio:16, document:50 };
const iconeArq = mime => ({ image:'🖼️', video:'🎬', audio:'🎵', document:'📄' })[tipoMeta(mime)];
const tamanhoArq = b => !b ? '' : b < 1048576 ? Math.max(1, Math.round(b/1024)) + ' KB' : (b/1048576).toFixed(1).replace('.', ',') + ' MB';
const nomeSeguro = n => String(n).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^\w.\-]+/g,'_').slice(-80);
const NORMAL = { 'audio/x-m4a':'audio/mp4', 'audio/m4a':'audio/mp4', 'audio/mp3':'audio/mpeg', 'audio/opus':'audio/ogg', 'audio/x-aac':'audio/aac' };
const mimeDe = f => NORMAL[(f.type||'').toLowerCase()] || f.type || ({ pdf:'application/pdf', jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', mp4:'video/mp4', mp3:'audio/mpeg', ogg:'audio/ogg', m4a:'audio/mp4', opus:'audio/ogg' })[(f.name.split('.').pop()||'').toLowerCase()] || 'application/octet-stream';
async function subirArquivo(f, pasta){
  const mime = mimeDe(f), t = tipoMeta(mime), emp = pasta === 'biblioteca' ? (WA.contas[0]||{}).empresa_id : (WA.conversas.find(x => x.id === WA.sel)||{}).empresa_id;
  if(f.size > LIMITE[t] * 1048576) { aviso(`${f.name}: grande demais. Limite da Meta para ${({image:'foto',video:'vídeo',audio:'áudio',document:'documento'})[t]}: ${LIMITE[t]} MB.`, true); return null; }
  if(!emp){ aviso('Não foi possível identificar a empresa. Recarregue a página.', true); return null; }
  const caminho = `${emp}/${pasta}/${Date.now()}-${Math.random().toString(36).slice(2,8)}-${nomeSeguro(f.name)}`;
  let dados, r;
  try { dados = new Blob([await f.arrayBuffer()], { type:mime }); }   // lê antes: no celular o arquivo escolhido some depois que a tela redesenha
  catch(e){ aviso('Não foi possível ler o arquivo. Escolha de novo.', true); return null; }
  try { r = await Promise.race([ sb.storage.from('whatsapp').upload(caminho, dados, { contentType:mime, upsert:false }),
    new Promise((_, n) => setTimeout(() => n(new Error('A internet demorou demais para enviar o arquivo. Tente de novo.')), 120e3)) ]); }
  catch(e){ aviso(e.message || String(e), true); return null; }
  if(r.error){ aviso('Não foi possível subir o arquivo: ' + r.error.message, true); return null; }
  return { caminho, mime, nome:f.name, tamanho:f.size };
}
/* ---------- gravar áudio ----------
   A Meta aceita áudio em OGG/Opus (vira mensagem de voz), MP4/AAC, MP3...
   O Chrome grava em WebM/Opus: aqui o áudio é só reembalado em OGG, sem perder qualidade. */
const podeGravar = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
// Plano B: abre o gravador de voz do próprio celular (não precisa da permissão do site)
function gravadorDoCelular(det){
  const i = document.querySelector('[data-wa-file-audio]'); if(!i) return false;
  aviso(`Microfone recusado pelo navegador (${det}). Na tela que abrir, escolha o gravador de voz, ou um áudio já gravado.`, true);
  i.click(); return true;
}
const fmtSeg = n => Math.floor(n/60) + ':' + String(n%60).padStart(2,'0');
async function gravarInicio(){
  if(WA.grav) return;
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio:true }); }
  catch(e){ const n = (e && e.name) || ''; let estado = ''; try { estado = (await navigator.permissions.query({ name:'microphone' })).state; } catch(_){}
    console.warn('microfone', n, e && e.message, estado);
    const pol = document.featurePolicy && document.featurePolicy.allowsFeature ? document.featurePolicy.allowsFeature('microphone') : null;
    if(n === 'NotAllowedError' && pol === false) return aviso('Esta aba do CRM ainda está com a versão antiga do site, que bloqueava o microfone. Feche esta aba do Chrome (no quadradinho com o número, no X da aba) e abra o CRM de novo digitando o endereço.', true);
    if(n === 'NotAllowedError') return aviso(`O celular recusou o microfone (${(e && e.message) || n}; permissão ${estado || '?'}). Enquanto isso, grave o áudio no gravador do celular ou no WhatsApp e anexe pelo 📎.`, true);
    if(n === 'NotAllowedError') return aviso(`O navegador recusou o microfone sem perguntar (permissão: ${estado || '?'}; detalhe: ${(e && e.message) || n}). Se você abriu o CRM por um link dentro de outro app (WhatsApp, Claude, e-mail), abra direto no Chrome digitando wisecred-crm.vercel.app. No Chrome: ⋮ › Configurações › Configurações do site › Microfone: deixe "Perguntar antes" ligado e tire o site da lista de bloqueados.`, true);
    return aviso(n === 'NotFoundError' ? 'Nenhum microfone encontrado neste aparelho.'
      : n === 'NotReadableError' ? 'O microfone está sendo usado por outro aplicativo (ligação, gravador...). Feche o outro e tente de novo.'
      : n === 'NotAllowedError' ? 'O navegador não liberou o microfone. Toque no cadeado ao lado do endereço, ligue "Microfone", recarregue a página e tente de novo. No Android, confira também em Configurações › Apps › Chrome › Permissões › Microfone.'
      : 'Não foi possível usar o microfone (' + (n || e) + ').', true); }
  const tipo = ['audio/ogg;codecs=opus','audio/webm;codecs=opus','audio/mp4'].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  let rec; try { rec = new MediaRecorder(stream, tipo ? { mimeType:tipo } : undefined); } catch(e){ stream.getTracks().forEach(t => t.stop()); return aviso('Este navegador não consegue gravar áudio (' + (e.name || e) + ').', true); }
  const partes = [];
  rec.ondataavailable = e => { if(e.data && e.data.size) partes.push(e.data); };
  WA.grav = { conversa:WA.sel, rec, stream, partes, seg:0, ini:Date.now() };
  WA.grav.timer = setInterval(() => { const g = WA.grav; if(!g) return; g.seg = Math.floor((Date.now() - g.ini)/1000);
    const t = document.querySelector('[data-wa-rec-t]'); if(t) t.textContent = fmtSeg(g.seg);
    if(g.seg >= 600) WA_ACTS['wa-grav-enviar'](); }, 500);
  rec.start(); redesenha();
}
function gravarParar(){
  const g = WA.grav; if(!g) return Promise.resolve(null); WA.grav = null; clearInterval(g.timer);
  return new Promise(ok => { g.rec.onstop = () => { g.stream.getTracks().forEach(t => t.stop()); ok({ blob:new Blob(g.partes, { type:g.rec.mimeType || 'audio/webm' }), seg:g.seg, conversa:g.conversa }); };
    if(g.rec.state !== 'inactive') g.rec.stop(); else g.rec.onstop(); });
}
async function arquivoDeAudio(blob, seg){
  const t = (blob.type||'').toLowerCase(), nome = 'Áudio ' + fmtSeg(seg).replace(':','m') + 's';
  if(t.includes('webm')) return new File([webmParaOgg(new Uint8Array(await blob.arrayBuffer()))], nome + '.ogg', { type:'audio/ogg' });
  if(t.includes('ogg')) return new File([blob], nome + '.ogg', { type:'audio/ogg' });
  return new File([blob], nome + '.m4a', { type:'audio/mp4' });
}
// WebM (Matroska) com Opus -> OGG com Opus
function webmParaOgg(b){
  let i = 0, head = null; const pacotes = [];
  const vint = (keep) => { const f = b[i]; let n = 1, m = 0x80; while(n <= 8 && !(f & m)){ n++; m >>= 1; } let v = keep ? f : f & (m - 1);
    for(let k = 1; k < n; k++) v = v * 256 + b[i + k]; const desconhecido = !keep && v === Math.pow(2, 7*n) - 1; i += n; return desconhecido ? -1 : v; };
  const MESTRES = new Set([0x18538067, 0x1654AE6B, 0xAE, 0x1F43B675, 0xA0]);
  while(i < b.length - 2){
    const id = vint(true), tam = vint(false), ini = i;
    if(MESTRES.has(id)) continue;
    if(tam < 0) break;
    if(id === 0x63A2) head = b.slice(ini, ini + tam);
    else if(id === 0xA3 || id === 0xA1){ i = ini; vint(false); const p = i + 3; if(!(b[i+2] & 0x06)) pacotes.push(b.slice(p, ini + tam)); }
    i = ini + tam;
  }
  if(!head || !pacotes.length) throw new Error('Não foi possível converter o áudio.');
  return oggOpus(head, pacotes);
}
const CRC_OGG = (() => { const t = new Uint32Array(256); for(let n = 0; n < 256; n++){ let r = n << 24; for(let k = 0; k < 8; k++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04C11DB7) : (r << 1); t[n] = r >>> 0; } return t; })();
function amostrasOpus(p){ const toc = p[0], cfg = toc >> 3; const ms = cfg < 12 ? [10,20,40,60][cfg & 3] : cfg < 16 ? [10,20][cfg & 1] : [2.5,5,10,20][cfg & 3];
  const c = toc & 3, n = c === 0 ? 1 : c === 3 ? (p[1] & 0x3F) : 2; return n * ms * 48; }
function oggOpus(head, pacotes){
  const serial = (Math.random() * 0xFFFFFFFF) >>> 0, paginas = []; let seq = 0;
  const pagina = (lista, granulo, flag) => {
    const lac = []; lista.forEach(p => { let l = p.length; while(l >= 255){ lac.push(255); l -= 255; } lac.push(l); });
    const corpo = lista.reduce((t,p) => t + p.length, 0), pg = new Uint8Array(27 + lac.length + corpo), dv = new DataView(pg.buffer);
    pg.set([0x4F,0x67,0x67,0x53,0,flag]); dv.setUint32(6, granulo % 4294967296, true); dv.setUint32(10, Math.floor(granulo / 4294967296), true);
    dv.setUint32(14, serial, true); dv.setUint32(18, seq++, true); pg[26] = lac.length; pg.set(lac, 27);
    let o = 27 + lac.length; lista.forEach(p => { pg.set(p, o); o += p.length; });
    let crc = 0; for(let k = 0; k < pg.length; k++) crc = ((crc << 8) ^ CRC_OGG[((crc >>> 24) ^ pg[k]) & 255]) >>> 0; dv.setUint32(22, crc, true);
    paginas.push(pg);
  };
  pagina([head], 0, 2);
  const vend = new TextEncoder().encode('Wisecred CRM'), tags = new Uint8Array(8 + 4 + vend.length + 4);
  tags.set(new TextEncoder().encode('OpusTags')); new DataView(tags.buffer).setUint32(8, vend.length, true); tags.set(vend, 12); pagina([tags], 0, 0);
  let gran = 0, lote = [], segs = 0;
  pacotes.forEach((p, k) => { const s = Math.ceil((p.length + 1) / 255);
    if(lote.length && segs + s > 255){ pagina(lote, gran, 0); lote = []; segs = 0; }
    lote.push(p); segs += s; gran += amostrasOpus(p);
    if(k === pacotes.length - 1) pagina(lote, gran, 4); });
  return new Blob(paginas, { type:'audio/ogg' });
}

async function carregarImgs(){
  const imgs = [...document.querySelectorAll('[data-wa-img]')].filter(i => !i.getAttribute('src'));
  const faltam = [...new Set(imgs.map(i => i.dataset.waImg))].filter(p => !WA.urls[p]);
  if(faltam.length){ const r = await sb.storage.from('whatsapp').createSignedUrls(faltam, 3600); (r.data||[]).forEach(x => { if(x.signedUrl) WA.urls[x.path] = x.signedUrl; }); }
  imgs.forEach(i => { if(WA.urls[i.dataset.waImg]) i.src = WA.urls[i.dataset.waImg]; });
}

// Texto do modelo com as variáveis preenchidas ({{1}}, {{2}}...)
const preencheModelo = (corpo, vars) => (corpo||'').replace(/\{\{(\d+)\}\}/g, (x, n) => (vars||[])[n-1] ?? x);
// Mensagens antigas de modelo guardavam só "[modelo] nome": monta o texto pelo cadastro do modelo
const textoMsg = m => {
  if(m.template && (!m.texto || m.texto.startsWith('[modelo] '))){
    const t = WA.templates.find(x => x.nome === m.template.nome && (!m.template.idioma || x.idioma === m.template.idioma)) || WA.templates.find(x => x.nome === m.template.nome);
    if(t && t.corpo) return preencheModelo(t.corpo, m.template.variaveis);
  }
  return m.texto || '';
};
const balao = m => `<div class="wa-b ${m.direcao}${m.status==='failed'?' falhou':''}">
  ${m.midia && m.midia.caminho && /^image\//.test(m.midia.mime||'') ? `<button class="wa-foto" data-act="wa-midia" data-id="${m.id}" aria-label="Abrir imagem"><img data-wa-img="${esc(m.midia.caminho)}" src="${esc(WA.urls[m.midia.caminho]||'')}" alt=""></button>` : ''}
  ${m.midia && m.midia.caminho && /^audio\//.test(m.midia.mime||'') ? `<audio controls preload="none" data-wa-img="${esc(m.midia.caminho)}" src="${esc(WA.urls[m.midia.caminho]||'')}"></audio>${m.midia.transcricao ? `<small class="wa-transc">📝 ${esc(m.midia.transcricao)}</small>` : `<button class="lnk wa-transc-btn" data-act="wa-ia-transcrever" data-id="${m.id}"${WA.ia.transcrevendo[m.id] ? ' disabled' : ''}>${WA.ia.transcrevendo[m.id] ? 'Transcrevendo…' : '📝 Transcrever áudio'}</button>`}` : ''}
  ${m.midia ? `<button class="lnk" data-act="wa-midia" data-id="${m.id}">${m.midia.caminho ? iconeArq(m.midia.mime) + ' ' + esc(m.midia.nome || 'Abrir arquivo') : 'Arquivo ainda baixando…'}</button>${m.midia.doc_id && m.midia.doc_id !== '-' ? '<small class="wa-doc-ok">✓ na pasta do cliente</small>' : ''}` : ''}
  ${m.template ? `<small class="tag">Modelo: ${esc(m.template.nome)}</small>` : ''}
  <p>${esc(textoMsg(m)).replace(/\n/g,'<br>')}</p>
  <small class="h">${m.direcao==='saida' && m.enviado_por ? esc(m.enviado_por.split('@')[0]) + ' · ' : ''}${new Date(m.criado_em).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})} ${m.direcao==='saida' ? (ICONE_ST[m.status]||'') : ''}</small>
  ${m.status==='failed' ? `<small class="erro">${esc((m.erro && (m.erro[0]||m.erro).message) || 'Não enviada')}</small>` : ''}</div>`;

/* ---------- etiquetas ---------- */
const corDe = nome => ((WA.etiquetas.find(e => e.nome === nome) || {}).cor) || '#64748b';
const tinta = hex => { const n = parseInt(hex.slice(1),16), r = n>>16, g = n>>8&255, b = n&255; return (r*299 + g*587 + b*114)/1000 > 150 ? '#17202c' : '#fff'; };
const chip = (nome, rm) => { const c = corDe(nome); return `<span class="wa-tg" style="background:${c};color:${tinta(c)}">${esc(nome)}${rm ? `<button data-act="wa-tag-rm" data-v="${esc(nome)}" aria-label="Tirar etiqueta ${esc(nome)}">×</button>` : ''}</span>`; };
function barraEtiquetas(c){
  const tem = c.etiquetas || []; const livres = WA.etiquetas.filter(e => !tem.includes(e.nome));
  if(!tem.length && !WA.etiquetas.length) return '';
  return `<div class="wa-tagbar">${tem.map(n => chip(n, true)).join('')}
    ${livres.length ? `<select data-wa-addtag aria-label="Adicionar etiqueta"><option value="">+ Etiqueta</option>${livres.map(e => `<option>${esc(e.nome)}</option>`).join('')}</select>` : ''}</div>`;
}

/* ---------- mensagens rápidas ("/" na caixa de texto) ---------- */
const primeiroNome = () => { const c = WA.conversas.find(x => x.id === WA.sel); const n = c ? nomeConv(c) : ''; return /^[\d()\s+-]+$/.test(n) ? '' : (n.trim().split(/\s+/)[0] || ''); };
const preencher = t => t.replace(/\{nome\}/gi, () => { const n = primeiroNome(); return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : ''; });
function buscarSug(t){
  const ate = t.value.slice(0, t.selectionStart); const m = ate.match(/(^|\s)(\/[^\n\/]{0,40})$/);
  if(!m || !WA.respostas.length) return fecharSug();
  const q = m[2].toLowerCase(), qs = q.slice(1);
  const itens = WA.respostas.filter(r => r.atalho.toLowerCase().startsWith(q))
    .concat(qs.length > 1 ? WA.respostas.filter(r => !r.atalho.toLowerCase().startsWith(q) && (r.atalho.toLowerCase().includes(qs) || r.texto.toLowerCase().includes(qs))) : [])
    .slice(0, q === '/' ? 60 : 12);
  if(!itens.length) return fecharSug();
  WA.sug = { itens, i: 0, ini: ate.length - m[2].length, fim: t.selectionStart }; desenharSug();
}
function desenharSug(){
  const box = document.querySelector('.wa-sug'); if(!box) return;
  if(!WA.sug){ box.hidden = true; box.innerHTML = ''; return; }
  box.innerHTML = WA.sug.itens.map((r,i) => `<button type="button" role="option" class="${i===WA.sug.i?'on':''}" data-act="wa-rapida" data-i="${i}"><b>${esc(r.atalho)}</b>${r.arquivo_id ? '<em>📎 com arquivo</em>' : ''}${r.dono ? '<em>só minha</em>' : ''}<small>${esc(r.texto)}</small></button>`).join('');
  box.hidden = false; const on = box.querySelector('.on'); if(on) on.scrollIntoView({block:'nearest'});
}
function fecharSug(){ WA.sug = null; desenharSug(); }
function aplicarSug(i){
  const t = document.querySelector('[data-wa-txt]'); if(!t || !WA.sug) return;
  const r = WA.sug.itens[i]; const { ini, fim } = WA.sug; const txt = preencher(r.texto);
  t.value = t.value.slice(0, ini) + txt + t.value.slice(fim); WA.rascunho[WA.sel] = t.value;
  fecharSug(); const pos = ini + txt.length;
  const arq = r.arquivo_id && WA.arquivos.find(a => a.id === r.arquivo_id);
  if(arq){ WA.anexo[WA.sel] = { caminho:arq.caminho, mime:arq.mime, nome:arq.nome + (/\.[a-z0-9]{2,4}$/i.test(arq.nome) ? '' : '.' + (arq.caminho.split('.').pop()||'')), tamanho:arq.tamanho }; redesenha();
    return requestAnimationFrame(() => { const x = document.querySelector('[data-wa-txt]'); if(x){ x.focus(); x.setSelectionRange(pos, pos); } }); }
  t.focus(); t.setSelectionRange(pos, pos);
}

/* ---------- cadastro de etiquetas e mensagens rápidas ---------- */
const podeEquipe = () => !!(window.pode && window.pode('atendimento','editar'));
function telaCad(){
  const ed = podeEquipe(); const dis = ed ? '' : ' disabled';
  const linhaEt = e => `<div class="wa-et" data-id="${e.id||''}"><input type="color" name="cor" value="${esc(e.cor||'#0B7F66')}" aria-label="Cor"${dis}>
    <input name="nome" value="${esc(e.nome||'')}" placeholder="Nome da etiqueta" maxlength="40"${dis}>
    ${ed ? `<button class="btn${e.id?'':' pri'}" data-act="wa-et-salvar">${e.id ? 'Salvar' : 'Adicionar'}</button>${e.id ? `<button class="btn" data-act="wa-et-apagar">Apagar</button>` : ''}` : ''}</div>`;
  const meu = r => r.dono && r.dono === eu();
  const editavel = r => !r.id || meu(r) || (!r.dono && ed) || souMaster();
  const linhaRp = r => { const d = editavel(r) ? '' : ' disabled'; return `<div class="wa-rp" data-id="${r.id||''}">
    <div class="wa-rp-l"><input name="atalho" value="${esc(r.atalho||'/')}" placeholder="/atalho" aria-label="Atalho"${d}>
      <select name="dono" aria-label="Quem usa"${d}>${ed || souMaster() ? `<option value="equipe"${!r.dono?' selected':''}>Equipe toda</option>` : ''}<option value="eu"${r.dono?' selected':''}>${r.dono && !meu(r) ? esc(r.dono.split('@')[0]) : 'Só para mim'}</option></select></div>
    <textarea name="texto" rows="2" placeholder="Texto da mensagem. Use {nome} para o primeiro nome do cliente."${d}>${esc(r.texto||'')}</textarea>
    ${WA.temArq && (WA.arquivos.length || r.arquivo_id) ? `<label class="wa-rp-arq">Arquivo junto<select name="arquivo"${d}><option value="">Nenhum</option>${WA.arquivos.map(a => `<option value="${a.id}"${a.id===r.arquivo_id?' selected':''}>${iconeArq(a.mime)} ${esc(a.nome)}</option>`).join('')}</select></label>` : ''}
    ${d ? '' : `<div class="wa-acoes"><button class="btn${r.id?'':' pri'}" data-act="wa-rp-salvar">${r.id ? 'Salvar' : 'Adicionar'}</button>${r.id ? `<button class="btn" data-act="wa-rp-apagar">Apagar</button>` : ''}</div>`}</div>`; };
  return `<header class="wa-topo"><div><b>Ajustes do atendimento</b><small>${ed ? 'Valem para a equipe toda.' : 'Você pode criar mensagens rápidas só suas. As da equipe e as etiquetas, quem edita o atendimento cuida.'}</small></div>
    <div class="wa-acoes"><button class="btn" data-act="wa-cad">Voltar às conversas</button></div></header>
  <div class="wa-msgs wa-cfg">
    <div class="wa-conta"><h3>Etiquetas (${WA.etiquetas.length})</h3><p class="wa-nota">Aparecem na lista e no topo da conversa, e servem de filtro. Renomear ou apagar aqui muda em todas as conversas.</p>
      ${WA.etiquetas.map(linhaEt).join('')}${ed ? linhaEt({}) : ''}</div>
    <div class="wa-conta"><h3>Etapas do funil (${WA.etapas.length})</h3><p class="wa-nota">São as colunas do funil, na ordem em que aparecem. "Ganho" e "perdido" marcam o resultado. Conversa sem etapa entra na primeira coluna. Apagar uma etapa manda as conversas dela para a primeira.</p>
      ${WA.etapas.map((e,i) => linhaEtapa(e, i, ed)).join('')}${ed ? linhaEtapa({}, -1, ed) : ''}</div>
    <div class="wa-conta"><h3>Motivos de encerramento (${WA.motivos.length})</h3><p class="wa-nota">Aparecem na hora de encerrar a conversa. O motivo é obrigatório e fica registrado.</p>
      ${WA.motivos.map(m => linhaMotivo(m, ed)).join('')}${ed ? linhaMotivo({}, ed) : ''}</div>
    ${WA.temArq ? `<div class="wa-conta"><h3>Banco de arquivos (${WA.arquivos.length})</h3><p class="wa-nota">Vídeos de instrução, PDFs e imagens que a equipe manda sempre. Ligue um arquivo a uma mensagem rápida (abaixo) para ele ir junto quando alguém usar o atalho. Limites da Meta: foto 5 MB, vídeo e áudio 16 MB, documento 50 MB.</p>
      ${ed ? `<label class="btn pri wa-bib">Adicionar arquivos<input type="file" data-wa-bib multiple hidden></label>` : ''}
      ${WA.arquivos.map(a => `<div class="wa-et wa-arq" data-id="${a.id}"><span>${iconeArq(a.mime)}</span><input name="nome" value="${esc(a.nome)}" maxlength="120" aria-label="Nome do arquivo"${ed?'':' disabled'}>
        <button class="btn" data-act="wa-arq-ver">Abrir</button>${ed ? `<button class="btn" data-act="wa-arq-salvar">Salvar</button><button class="btn" data-act="wa-arq-apagar">Apagar</button>` : ''}</div>`).join('') || '<p class="wa-nota">Nenhum arquivo ainda.</p>'}</div>` : ''}
    <div class="wa-conta"><h3>Mensagens rápidas (${WA.respostas.length})</h3><p class="wa-nota">Na conversa, digite <b>/</b> e o começo do atalho (por exemplo <b>/docs</b>) e escolha com Enter ou clique. Use <b>{nome}</b> no texto para o primeiro nome do cliente.</p>
      ${linhaRp({})}${WA.respostas.map(linhaRp).join('')}</div>
  </div>`;
}
const linhaEtapa = (e, i, ed) => { const dis = ed ? '' : ' disabled'; return `<div class="wa-et wa-etapa" data-id="${e.id||''}"><input type="color" name="cor" value="${esc(e.cor||'#0B7F66')}" aria-label="Cor"${dis}>
  <input name="nome" value="${esc(e.nome||'')}" placeholder="Nome da etapa" maxlength="40"${dis}>
  <select name="tipo" aria-label="Resultado"${dis}>${[['aberto','Em andamento'],['ganho','Ganho'],['perdido','Perdido']].map(([k,t]) => `<option value="${k}"${(e.tipo||'aberto')===k?' selected':''}>${t}</option>`).join('')}</select>
  ${ed ? `${e.id ? `<span class="ord"><button class="btn" data-act="wa-fe-mover" data-d="-1" aria-label="Subir"${i===0?' disabled':''}>↑</button><button class="btn" data-act="wa-fe-mover" data-d="1" aria-label="Descer"${i===WA.etapas.length-1?' disabled':''}>↓</button></span>` : '<span></span>'}
  <button class="btn${e.id?'':' pri'}" data-act="wa-fe-salvar">${e.id ? 'Salvar' : 'Adicionar'}</button>${e.id ? `<button class="btn" data-act="wa-fe-apagar">Apagar</button>` : ''}` : ''}</div>`; };
const linhaMotivo = (m, ed) => `<div class="wa-et wa-mo" data-id="${m.id||''}"><span></span><input name="nome" value="${esc(m.nome||'')}" placeholder="Novo motivo" maxlength="60"${ed?'':' disabled'}>
  ${ed ? `<button class="btn${m.id?'':' pri'}" data-act="wa-mo-salvar">${m.id ? 'Salvar' : 'Adicionar'}</button>${m.id ? `<button class="btn" data-act="wa-mo-apagar">Apagar</button>` : ''}` : ''}</div>`;
async function salvarEtapa(box){
  const id = box.dataset.id, nome = box.querySelector('[name=nome]').value.trim(), cor = box.querySelector('[name=cor]').value, tipo = box.querySelector('[name=tipo]').value;
  if(!nome) return aviso('Dê um nome à etapa.', true);
  const ordem = WA.etapas.length ? Math.max(...WA.etapas.map(e => e.ordem)) + 1 : 0;
  const r = id ? await sb.from('wa_funil_etapas').update({ nome, cor, tipo }).eq('id', id) : await sb.from('wa_funil_etapas').insert({ nome, cor, tipo, ordem });
  if(r.error) return aviso(/duplicate|unique/i.test(r.error.message) ? 'Já existe uma etapa com esse nome.' : r.error.message, true);
  await carregarListas(); aviso(id ? 'Etapa salva.' : 'Etapa criada.'); redesenha();
}
async function salvarEt(box){
  const id = box.dataset.id, nome = box.querySelector('[name=nome]').value.trim(), cor = box.querySelector('[name=cor]').value;
  if(!nome) return aviso('Dê um nome à etiqueta.', true);
  const r = id ? await sb.from('wa_etiquetas').update({ nome, cor }).eq('id', id) : await sb.from('wa_etiquetas').insert({ nome, cor, ordem: WA.etiquetas.length });
  if(r.error) return aviso(/duplicate|unique/i.test(r.error.message) ? 'Já existe uma etiqueta com esse nome.' : r.error.message, true);
  if(id){ const ant = WA.etiquetas.find(e => e.id === id); if(ant && ant.nome !== nome) WA.conversas.forEach(c => { c.etiquetas = (c.etiquetas||[]).map(n => n === ant.nome ? nome : n); }); if(WA.fTag === (ant||{}).nome) WA.fTag = nome; }
  await carregarListas(); aviso(id ? 'Etiqueta salva.' : 'Etiqueta criada.'); redesenha();
}
async function salvarRp(box){
  const id = box.dataset.id, v = k => box.querySelector(`[name=${k}]`).value;
  let atalho = v('atalho').trim().toLowerCase().replace(/\s+/g,' '); if(!atalho.startsWith('/')) atalho = '/' + atalho;
  const texto = v('texto').trim(); if(atalho.length < 2 || !texto) return aviso('Preencha o atalho e o texto.', true);
  const sa = box.querySelector('[name=arquivo]');
  const dados = { ...(sa ? { arquivo_id: sa.value || null } : {}), atalho, texto, dono: v('dono') === 'equipe' ? null : (WA.respostas.find(r => r.id === id) || {}).dono || eu(), atualizado_em: new Date().toISOString() };
  const r = id ? await sb.from('wa_respostas').update(dados).eq('id', id) : await sb.from('wa_respostas').insert(dados);
  if(r.error) return aviso(/row-level|policy/i.test(r.error.message) ? 'Seu grupo de acesso não permite mudar mensagens da equipe. Marque "Só para mim".' : r.error.message, true);
  await carregarListas(); aviso(id ? 'Mensagem salva.' : 'Mensagem criada.'); redesenha();
}

function formModelo(contaId){
  const tps = WA.templates.filter(t => !t.conta_id || t.conta_id === contaId);
  if(!tps.length) return `<p class="wa-vazio">Nenhum modelo aprovado cadastrado. Crie na Meta (Gerenciador do WhatsApp › Modelos) e sincronize.</p>`;
  const t = tps.find(x => x.id === WA.tpl.id) || tps[0]; const n = ((t.corpo||'').match(/\{\{\d+\}\}/g) || []).length;
  return `<div class="wa-modelo"><select data-wa-tpl aria-label="Modelo">${tps.map(x => `<option value="${x.id}"${x.id===t.id?' selected':''}>${esc(x.nome)} (${esc(x.categoria||'')})</option>`).join('')}</select>
    <p class="prev">${esc(t.corpo||'')}</p>
    ${Array.from({length:n}, (_,i) => `<input placeholder="Variável {{${i+1}}}" data-wa-var="${i}" value="${esc((WA.tpl.vars||[])[i]||'')}">`).join('')}
    <button class="btn pri" data-act="wa-enviar-modelo" data-tpl="${t.id}"${WA.enviando?' disabled':''}>Enviar modelo</button></div>`;
}

function telaNova(){
  const n = WA.nova; const cli = n.cliente_id && st().clientes && st().clientes[n.cliente_id];
  return `<header class="wa-topo"><div><b>Nova conversa</b><small>${cli ? esc(cli.nome) : 'Digite o número do cliente'}</small></div><div class="wa-acoes"><button class="btn" data-act="wa-cancelar-nova">Cancelar</button></div></header>
  <div class="wa-msgs"><div class="wa-faixa">A primeira mensagem para quem não falou com a empresa nas últimas 24h precisa ser um modelo aprovado pela Meta. Envie só para quem autorizou o contato (LGPD).</div>
    ${WA.contas.length > 1 ? `<label>Enviar pelo número<select data-wa-nconta>${WA.contas.map(c => `<option value="${c.id}"${c.id===n.conta_id?' selected':''}>${esc(c.nome + ' · ' + (c.numero_exibicao||''))}</option>`).join('')}</select></label>` : ''}
    <label>Telefone (com DDD)<input data-wa-nfone value="${esc(n.telefone||'')}" placeholder="(31) 99999-9999"></label></div>
  <footer class="wa-rodape">${formModelo(n.conta_id)}</footer>`;
}

/* ---------- configuração (só master) ---------- */
const souMaster = () => !!(window.pode && window.pode('master','ver'));
const urlWebhook = () => ((window.sb && sb.supabaseUrl) || 'https://SEU-PROJETO.supabase.co') + '/functions/v1/whatsapp-webhook';
const campoConta = (c, k, rot, dica, tipo) => `<label>${rot}<input name="${k}" type="${tipo||'text'}" value="${esc(c[k]||'')}" placeholder="${esc(dica||'')}" autocomplete="off"></label>`;
function cartaoConta(c){
  const nModelos = WA.templates.filter(t => t.conta_id === c.id).length;
  return `<div class="wa-conta" data-id="${c.id||''}"><h3>${c.id ? esc(c.nome + ' · ' + (c.numero_exibicao||'')) : 'Novo número'}</h3>
    <div class="wa-grade">${campoConta(c,'nome','Nome','Comercial')}${campoConta(c,'numero_exibicao','Número (para exibir)','+55 31 99999-9999')}
    ${campoConta(c,'phone_number_id','Identificação do número de telefone','só números, da Meta')}${campoConta(c,'waba_id','Identificação da conta do WhatsApp Business','só números, da Meta')}
    <label>Token permanente da Meta<input name="token" type="password" value="" placeholder="${c.id ? 'deixe em branco para manter o atual' : 'cole aqui (fica guardado no cofre)'}" autocomplete="new-password"></label></div>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-salvar-conta">Salvar</button>
    ${c.id ? `<button class="btn" data-act="wa-buscar-modelos">Ligar conta e buscar modelos</button><small>${nModelos} ${nModelos===1?'modelo aprovado':'modelos aprovados'}</small>` : ''}</div></div>`;
}
function telaConfig(){
  return `<header class="wa-topo"><div><b>Configurar WhatsApp</b><small>Só o master vê esta tela.</small></div>${WA.contas.length ? `<div class="wa-acoes"><button class="btn" data-act="wa-config">Voltar às conversas</button></div>` : ''}</header>
  <div class="wa-msgs wa-cfg">
    <div class="wa-faixa">Na Meta (developers.facebook.com › seu app › WhatsApp › Configuração), use este endereço de webhook e assine o campo <b>messages</b>:<br><code>${esc(urlWebhook())}</code></div>
    ${WA.contas.map(cartaoConta).join('')}${cartaoConta({nome:'WhatsApp'})}
    <p class="wa-nota">O token vai direto para o cofre do servidor e não aparece mais em nenhuma tela. Não mande o token por chat ou e-mail.</p></div>`;
}
async function salvarConta(box){
  const v = k => (box.querySelector(`[name=${k}]`).value || '').trim();
  const id = box.dataset.id; const dados = { nome: v('nome') || 'WhatsApp', numero_exibicao: v('numero_exibicao'),
    phone_number_id: v('phone_number_id').replace(/\D/g,''), waba_id: v('waba_id').replace(/\D/g,'') || null };
  if(!dados.phone_number_id) return aviso('Preencha a identificação do número de telefone.', true);
  const cols = 'id,nome,phone_number_id,waba_id,numero_exibicao,ativa';
  const r = id ? await sb.from('wa_contas').update(dados).eq('id', id).select(cols).single()
               : await sb.from('wa_contas').insert(dados).select(cols).single();
  if(r.error) return aviso(/duplicate|unique/i.test(r.error.message) ? 'Este número já está cadastrado.' : r.error.message, true);
  const tk = v('token');
  if(tk){ const t = await sb.rpc('wa_salvar_token', { p_conta: r.data.id, p_token: tk }); if(t.error) return aviso('Número salvo, mas o token não: ' + t.error.message, true); }
  const i = WA.contas.findIndex(c => c.id === r.data.id); if(i >= 0) WA.contas[i] = r.data; else WA.contas.push(r.data);
  aviso(tk ? 'Número e token salvos.' : 'Número salvo.'); redesenha();
}

/* ---------- disparos (modelo para uma lista) e modelos da Meta ---------- */
const podeDisp = () => podeEquipe() || souMaster();
const capital = n => n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : '';
const primeiro = n => /^[\d()\s+-]*$/.test(n || '') ? '' : capital(String(n).trim().split(/\s+/)[0] || '');
// Melhor telefone do cliente para WhatsApp: marcado WhatsApp, depois celular, depois o primeiro
function foneCliente(c){
  const cs = (Array.isArray(c.contatos) && c.contatos.length ? c.contatos : (c.telefones||[]).map(n => ({ numero:n }))).filter(t => t && t.numero);
  const d = t => String(t.numero).replace(/\D/g,'');
  const t = cs.find(t => /whats/i.test(t.tipo||'')) || cs.find(t => { const x = d(t); return x.length === 11 && x[2] === '9'; }) || cs[0];
  return t ? d(t) : '';
}
const ST_DISP = { enviando:['Enviando','#1a9e55'], pausado:['Pausado','#b7791f'], concluido:['Concluído','#0B7F66'], cancelado:['Cancelado','#6b7280'] };
const ST_MOD = { APPROVED:['Aprovado','#1a9e55'], PENDING:['Em análise','#b7791f'], REJECTED:['Recusado','#b8322b'], PAUSED:['Pausado','#b7791f'], DISABLED:['Desativado','#6b7280'] };
const chipSt = ([t, cor]) => `<span class="wa-chip" style="--c:${cor}">${t}</span>`;

async function carregarDisp(){
  const D = WA.disp; D.carregando = true; redesenha();
  const [ds, tp] = await Promise.all([
    sb.from('wa_disparos').select('*').order('criado_em', {ascending:false}).limit(60),
    sb.from('wa_templates').select('id,conta_id,nome,idioma,categoria,status,corpo,atualizado_em').order('nome'),
  ]);
  D.carregando = false;
  if(ds.error){ D.erro = /relation|does not exist|schema cache/i.test(ds.error.message) ? 'Os disparos ainda não foram ligados no banco.' : ds.error.message; return redesenha(); }
  D.erro = ''; D.lista = ds.data || []; if(!tp.error) D.modelos = tp.data || [];
  if(D.lista.length){ const r = await sb.rpc('wa_disparos_resumo', { p_ids: D.lista.map(x => x.id) }); if(!r.error) D.resumo = r.data || {}; }
  redesenha();
}
function novoDisp(){
  const tps = WA.templates; const t = tps[0];
  WA.disp.novo = { nome:'', conta_id:(WA.contas[0]||{}).id, tpl:t ? t.id : '', vars: t ? varsPadrao(t) : [], semNome:'cliente', fonte:'clientes', conv:'', q:'', sel:{}, colar:'', tag:'', etapa:'', por_minuto:'20', hora_ini:'8', hora_fim:'20', inicio:'' };
}
const nVars = t => new Set(((t && t.corpo) || '').match(/\{\{\d+\}\}/g) || []).size;
const varsPadrao = t => Array.from({ length:nVars(t) }, (_, i) => i === 0 ? '{nome}' : '');
const tplDisp = () => { const n = WA.disp.novo; return WA.templates.find(t => t.id === n.tpl && (!t.conta_id || t.conta_id === n.conta_id)); };
// Lista de contatos conforme a origem escolhida: [{telefone, nome, cliente_id}]
function contatosDisp(){
  const n = WA.disp.novo, cls = st().clientes || {};
  if(n.fonte === 'planilha'){ const pl = n.planilha; if(!pl || pl.fone < 0) return [];
    return pl.linhas.map(l => { const extra = {}; pl.cab.forEach((c, i) => { extra[c.toLowerCase()] = l[i] || ''; });
      return { telefone:(l[pl.fone]||'').replace(/\D/g,''), nome: pl.nome >= 0 ? (l[pl.nome]||'') : '', extra }; }).filter(x => x.telefone); }
  if(n.fonte === 'colar') return n.colar.split(/\n/).map(l => l.trim()).filter(Boolean).map(l => { const [f, ...r] = l.split(/[;,\t]/); return { telefone:f.replace(/\D/g,''), nome:r.join(' ').trim() }; }).filter(x => x.telefone);
  if(n.fonte === 'conversas') return WA.conversas.filter(c => (!n.tag || (c.etiquetas||[]).includes(n.tag)) && (!n.etapa || (etapaDe(c)||{}).id === n.etapa))
    .map(c => ({ telefone:c.wa_id, nome:nomeConv(c), cliente_id:c.cliente_id || null }));
  return Object.keys(n.sel).filter(id => n.sel[id] && cls[id]).map(id => ({ telefone:foneCliente(cls[id]), nome:cls[id].nome || '', cliente_id:id })).filter(x => x.telefone);
}
function clientesFiltrados(){
  const n = WA.disp.novo, q = n.q.trim().toLowerCase(), qd = q.replace(/\D/g,'');
  return Object.values(st().clientes || {}).filter(c => (!n.conv || c.convenio === n.conv || (c.beneficios||[]).some(b => b.convenio === n.conv))
    && (!q || (c.nome||'').toLowerCase().includes(q) || (qd.length >= 4 && (String(c.cpf||'').replace(/\D/g,'').includes(qd) || foneCliente(c).includes(qd)))))
    .sort((a,b) => (a.nome||'').localeCompare(b.nome||''));
}
const varsDe = (n, x) => n.vars.map(v => v.replace(/\{([^{}]+)\}/g, (m, k) => x.extra && !/^nome(_completo)?$/i.test(k) && x.extra[k.trim().toLowerCase()] !== undefined ? x.extra[k.trim().toLowerCase()] : m).replace(/\{nome\}/gi, primeiro(x.nome) || n.semNome.trim()).replace(/\{nome_completo\}/gi, (x.nome||'').trim() || n.semNome.trim()).trim());

function telaDisp(){
  const D = WA.disp;
  if(D.novo) return `<div class="wa-rel">${formDisp()}</div>`;
  const conta = id => { const c = WA.contas.find(x => x.id === id); return c ? (c.numero_exibicao || c.nome) : ''; };
  const cartao = d => { const r = D.resumo[d.id] || {}, feitos = d.enviados + d.falhas + d.pulados, fila = Math.max(0, d.total - feitos), pct = d.total ? Math.round(feitos/d.total*100) : 0;
    const num = (v, t, dica) => `<div${dica ? ` title="${esc(dica)}"` : ''}><b>${v ?? 0}</b><small>${t}</small></div>`;
    const ab = D.aberto === d.id;
    return `<div class="wa-disp" data-id="${d.id}">
      <div class="wa-disp-top"><div><b>${esc(d.nome)}</b> ${chipSt(ST_DISP[d.status] || [d.status,'#6b7280'])}
        <small>Modelo ${esc(d.template.nome)} · ${esc(nomeLogin(d.criado_por))} · ${new Date(d.criado_em).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}${WA.contas.length > 1 ? ' · ' + esc(conta(d.conta_id)) : ''} · ${d.por_minuto}/min, das ${d.hora_ini}h às ${d.hora_fim}h${new Date(d.inicio) > new Date() ? ' · começa ' + new Date(d.inicio).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}) : ''}</small></div>
        <div class="wa-acoes">${d.status === 'enviando' ? `<button class="btn" data-act="wa-disp-acao" data-v="pausar">Pausar</button>` : ''}${d.status === 'pausado' ? `<button class="btn pri" data-act="wa-disp-acao" data-v="retomar">Retomar</button>` : ''}${['enviando','pausado'].includes(d.status) ? `<button class="btn" data-act="wa-disp-acao" data-v="cancelar">Cancelar</button>` : ''}
          <button class="btn" data-act="wa-disp-itens">${ab ? 'Fechar contatos' : 'Ver contatos'}</button></div></div>
      ${d.motivo_pausa ? `<div class="wa-faixa">${esc(d.motivo_pausa)}</div>` : ''}
      <div class="wa-prog"><i style="width:${pct}%"></i></div>
      <div class="wa-disp-nums">${num(d.total,'na lista')}${num(fila,'na fila')}${num(d.enviados,'enviadas')}${num(r.entregues,'entregues')}${num(r.lidas,'lidas')}${num(r.responderam,'responderam','O cliente mandou mensagem depois do disparo.')}${num(d.falhas,'falharam')}${num(d.pulados,'pulados','Opt-out, telefone inválido, variável em branco ou cancelados.')}</div>
      ${ab ? itensDisp(d.id) : ''}</div>`; };
  const ms = D.modelos || [];
  return `<div class="wa-rel">
    <div class="wa-disp-cab"><div><h3>Disparos</h3><p class="wa-nota">Manda um modelo aprovado pela Meta para uma lista de clientes, aos poucos. Quem respondeu "SAIR" (opt-out) e números repetidos ficam de fora. Envie só para quem autorizou o contato (LGPD).</p></div>
      <div class="wa-acoes"><button class="btn" data-act="wa-disp-recarregar">Atualizar</button>${WA.templates.length ? `<button class="btn pri" data-act="wa-disp-novo">Novo disparo</button>` : ''}</div></div>
    ${D.carregando && !D.lista ? '<p class="wa-vazio">Carregando…</p>' : D.erro ? `<p class="wa-vazio">${esc(D.erro)}</p>` : (D.lista||[]).length ? (D.lista||[]).map(cartao).join('') : `<p class="wa-vazio">Nenhum disparo ainda.${WA.templates.length ? '' : ' Primeiro é preciso ter um modelo aprovado (veja abaixo).'}</p>`}
    <div class="wa-disp-cab"><div><h3>Modelos da Meta (${ms.length})</h3><p class="wa-nota">Só modelos aprovados podem ser enviados fora da janela de 24h. A Meta costuma analisar em minutos, mas pode levar até 24h.</p></div>
      ${souMaster() ? `<div class="wa-acoes"><button class="btn" data-act="wa-mod-sync">Atualizar status</button>${D.criar ? '' : `<button class="btn pri" data-act="wa-mod-novo">Criar modelo</button>`}</div>` : ''}</div>
    ${D.criar ? formModeloNovo() : ''}
    ${ms.length ? `<div class="wa-tabwrap"><table class="wa-tab"><thead><tr><th>Nome</th><th>Tipo</th><th>Situação</th><th>Texto</th>${souMaster() ? '<th></th>' : ''}</tr></thead><tbody>
      ${ms.map(m => `<tr><td><b>${esc(m.nome)}</b>${WA.contas.length > 1 ? `<br><small>${esc(conta(m.conta_id))}</small>` : ''}</td><td>${m.categoria === 'MARKETING' ? 'Marketing' : m.categoria === 'UTILITY' ? 'Utilidade' : esc(m.categoria||'')}</td><td>${chipSt(ST_MOD[m.status] || [m.status || '?','#6b7280'])}</td><td class="wa-mod-txt">${esc(m.corpo||'')}</td>${souMaster() ? `<td><button class="lnk" data-act="wa-mod-apagar" data-id="${m.id}">Apagar</button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="wa-nota">Nenhum modelo cadastrado.</p>'}
  </div>`;
}
function itensDisp(id){
  const l = WA.disp.itens[id];
  if(!l) return '<p class="wa-nota">Carregando contatos…</p>';
  const nome = { fila:'Na fila', enviando:'Enviando', enviado:'Enviada', falhou:'Falhou', pulado:'Pulado' };
  const ord = { falhou:0, pulado:1, enviando:2, fila:3, enviado:4 };
  return `<div class="wa-tabwrap wa-disp-itens"><table class="wa-tab"><thead><tr><th>Contato</th><th>Telefone</th><th>Situação</th></tr></thead><tbody>
    ${l.slice().sort((a,b) => ord[a.status] - ord[b.status]).slice(0, 500).map(x => `<tr><td>${esc(x.nome || '')}</td><td>${esc(fone(x.telefone))}</td><td>${nome[x.status] || x.status}${x.erro ? ` <small>· ${esc(x.erro)}</small>` : ''}</td></tr>`).join('')}</tbody></table>${l.length > 500 ? `<p class="wa-nota">Mostrando 500 de ${l.length}.</p>` : ''}</div>`;
}
function formDisp(){
  const n = WA.disp.novo, t = tplDisp(), tps = WA.templates.filter(x => !x.conta_id || x.conta_id === n.conta_id);
  const lista = contatosDisp(), ex = lista[0] || { nome:'Maria Souza' };
  const prev = t ? preencheModelo(t.corpo, varsDe(n, ex)) : '';
  const semNome = n.vars.some(v => /\{nome/i.test(v)) ? lista.filter(x => !primeiro(x.nome)).length : 0;
  const minutos = Math.ceil(lista.length / Math.max(1, +n.por_minuto || 20));
  const op = (v, t, sel) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(t)}</option>`;
  let origem = '';
  if(n.fonte === 'clientes'){
    const cs = clientesFiltrados(), conv = [...new Set(Object.values(st().clientes||{}).flatMap(c => [c.convenio, ...(c.beneficios||[]).map(b => b.convenio)]).filter(Boolean))].sort();
    const marcados = Object.values(n.sel).filter(Boolean).length;
    origem = `<div class="wa-disp-filtro"><select data-wa-d="conv" aria-label="Convênio">${op('', 'Todos os convênios', n.conv)}${conv.map(c => op(c, c, n.conv)).join('')}</select>
        <input type="search" data-wa-d="q" value="${esc(n.q)}" placeholder="Buscar nome, CPF ou telefone">
        <button class="btn" data-act="wa-disp-todos" data-v="1">Marcar os ${cs.length}</button><button class="btn" data-act="wa-disp-todos" data-v="0">Desmarcar</button><small>${marcados} ${marcados === 1 ? 'marcado' : 'marcados'}</small></div>
      <div class="wa-disp-cli">${cs.slice(0, 300).map(c => { const f = foneCliente(c); return `<label class="wa-chk${f ? '' : ' sem'}"><input type="checkbox" data-wa-dsel="${esc(c.id)}"${n.sel[c.id] ? ' checked' : ''}${f ? '' : ' disabled'}> <span>${esc(c.nome||'(sem nome)')}</span><small>${f ? esc(fone(f)) : 'sem telefone'}${c.convenio ? ' · ' + esc(c.convenio) : ''}</small></label>`; }).join('') || '<p class="wa-nota">Nenhum cliente com esse filtro.</p>'}
      ${cs.length > 300 ? `<p class="wa-nota">Mostrando 300 de ${cs.length}. "Marcar os ${cs.length}" marca todos, inclusive os que não aparecem.</p>` : ''}</div>`;
  } else if(n.fonte === 'conversas'){
    origem = `<div class="wa-disp-filtro"><select data-wa-d="tag" aria-label="Etiqueta">${op('', 'Qualquer etiqueta', n.tag)}${WA.etiquetas.map(e => op(e.nome, e.nome, n.tag)).join('')}</select>
      ${WA.etapas.length ? `<select data-wa-d="etapa" aria-label="Etapa do funil">${op('', 'Qualquer etapa', n.etapa)}${WA.etapas.map(e => op(e.id, e.nome, n.etapa)).join('')}</select>` : ''}
      <small>Usa as ${WA.conversas.length} conversas mais recentes.</small></div>`;
  } else if(n.fonte === 'planilha'){
    const pl = n.planilha, opc = (sel, vazio) => (vazio ? op(-1, vazio, sel) : '') + pl.cab.map((c, i) => op(i, c, sel)).join('');
    origem = `<label class="btn wa-bib">${pl ? 'Trocar planilha' : 'Escolher planilha (.xlsx ou .csv)'}<input type="file" data-wa-planilha accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden></label>
      ${pl ? `<p class="wa-nota"><b>${esc(pl.arquivo)}</b>: ${pl.linhas.length} linhas. Usa a primeira aba; a primeira linha é o cabeçalho.</p>
      <div class="wa-grade"><label>Coluna do telefone<select data-wa-pl="fone">${opc(pl.fone, 'Escolha')}</select></label><label>Coluna do nome<select data-wa-pl="nome">${opc(pl.nome, 'Sem nome')}</select></label></div>
      <p class="wa-nota">Nas variáveis do modelo dá para usar qualquer coluna entre chaves, por exemplo ${pl.cab.slice(0, 3).map(c => '<b>{' + esc(c) + '}</b>').join(', ')}.</p>
      <div class="wa-tabwrap wa-disp-itens"><table class="wa-tab"><thead><tr>${pl.cab.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${pl.linhas.slice(0, 5).map(l => `<tr>${pl.cab.map((_, i) => `<td>${esc(l[i]||'')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
      : '<p class="wa-nota">Uma linha por contato, com uma coluna de telefone (com DDD). Outras colunas (nome, convênio, valor...) podem ir nas variáveis do modelo.</p>'}`;
  } else {
    origem = `<label>Um contato por linha: telefone com DDD e, se quiser, ponto e vírgula e o nome<textarea data-wa-d="colar" rows="6" placeholder="31999998888; Maria Souza&#10;(21) 98888-7777; João">${esc(n.colar)}</textarea></label>`;
  }
  return `<div class="wa-disp-cab"><div><h3>Novo disparo</h3><p class="wa-nota">O disparo sai aos poucos, no horário escolhido. Dá para pausar ou cancelar a qualquer momento.</p></div><div class="wa-acoes"><button class="btn" data-act="wa-disp-fechar">Voltar</button></div></div>
    <div class="wa-grade">
      <label>Nome do disparo<input data-wa-d="nome" value="${esc(n.nome)}" maxlength="80" placeholder="Ex.: SIAPE dezembro - margem nova"></label>
      ${WA.contas.length > 1 ? `<label>Enviar pelo número<select data-wa-d="conta_id" data-wa-redraw>${WA.contas.map(c => op(c.id, c.nome + ' · ' + (c.numero_exibicao||''), n.conta_id)).join('')}</select></label>` : ''}
      <label>Modelo aprovado<select data-wa-d="tpl" data-wa-redraw>${tps.map(x => op(x.id, x.nome + (x.categoria ? ' (' + (x.categoria === 'MARKETING' ? 'marketing' : x.categoria === 'UTILITY' ? 'utilidade' : x.categoria) + ')' : ''), n.tpl)).join('')}</select></label>
    </div>
    ${t ? `<p class="prev wa-disp-prev">${esc(t.corpo||'')}</p>
    ${n.vars.length ? `<div class="wa-grade">${n.vars.map((v, i) => `<label>Variável {{${i+1}}}<input data-wa-dvar="${i}" value="${esc(v)}" placeholder="texto ou {nome}"></label>`).join('')}
      ${n.vars.some(v => /\{nome/i.test(v)) ? `<label>Quando o contato não tiver nome, usar<input data-wa-d="semNome" value="${esc(n.semNome)}" placeholder="ex.: cliente"></label>` : ''}</div>
      <p class="wa-nota"><b>{nome}</b> vira o primeiro nome de cada contato; <b>{nome_completo}</b>, o nome inteiro. O resto vai igual para todos.</p>` : ''}` : '<p class="wa-faixa">Escolha um modelo.</p>'}
    <h4>Para quem</h4>
    <div class="wa-filtros wa-rel-per">${[['clientes','Clientes do CRM'],['conversas','Conversas (etiqueta/funil)'],['planilha','Planilha Excel'],['colar','Colar números']].map(([k,tx]) => `<button class="${n.fonte===k?'on':''}" data-act="wa-disp-fonte" data-v="${k}">${tx}</button>`).join('')}</div>
    ${origem}
    <h4>Ritmo</h4>
    <div class="wa-grade">
      <label>Mensagens por minuto<select data-wa-d="por_minuto">${[5,10,20,30,60].map(v => op(v, v, n.por_minuto)).join('')}</select></label>
      <label>Só enviar entre<span class="wa-horas"><select data-wa-d="hora_ini">${Array.from({length:24},(_,h) => op(h, h + 'h', n.hora_ini)).join('')}</select> e <select data-wa-d="hora_fim">${Array.from({length:24},(_,h) => op(h+1, (h+1) + 'h', n.hora_fim)).join('')}</select></span></label>
      <label>Começar em (opcional)<input type="datetime-local" data-wa-d="inicio" value="${esc(n.inicio)}"></label>
    </div>
    <div class="wa-disp-res">
      <div><b>${lista.length}</b> ${lista.length === 1 ? 'contato' : 'contatos'}${lista.length ? ` · cerca de ${minutos < 60 ? minutos + ' min' : (minutos/60).toFixed(1).replace('.', ',') + ' h'} de envio` : ''}${semNome ? ` · ${semNome} sem nome (vai "${esc(n.semNome || '…')}")` : ''}</div>
      ${t && lista.length ? `<small>Exemplo para ${esc(ex.nome || fone(ex.telefone))}:</small><p class="prev">${esc(prev)}</p>` : ''}
      <p class="wa-nota">A Meta limita quantos clientes novos o número pode chamar por dia (começa em 250 ou 1.000). Mensagens de marketing são cobradas por conversa. Muitos bloqueios ou denúncias baixam a qualidade do número.</p>
      <button class="btn pri" data-act="wa-disp-criar"${!t || !lista.length || WA.disp.salvando ? ' disabled' : ''}>${WA.disp.salvando ? 'Criando…' : 'Iniciar disparo'}</button></div>`;
}
function formModeloNovo(){
  const m = WA.disp.criar, nv = new Set((m.corpo.match(/\{\{\d+\}\}/g) || [])).size;
  return `<div class="wa-conta wa-mod-novo"><h3>Criar modelo</h3>
    <p class="wa-nota">Vai para a Meta aprovar. Use {{1}}, {{2}}... onde o texto muda (ex.: o nome do cliente). Não comece nem termine o texto com variável. Para marketing, deixe no rodapé como o cliente para de receber.</p>
    <div class="wa-grade">
      ${WA.contas.length > 1 ? `<label>Número<select data-wa-m="conta_id">${WA.contas.map(c => `<option value="${c.id}"${c.id===m.conta_id?' selected':''}>${esc(c.nome + ' · ' + (c.numero_exibicao||''))}</option>`).join('')}</select></label>` : ''}
      <label>Nome (só minúsculas, números e _)<input data-wa-m="nome" value="${esc(m.nome)}" maxlength="80" placeholder="oferta_siape_dezembro"></label>
      <label>Tipo<select data-wa-m="categoria"><option value="MARKETING"${m.categoria==='MARKETING'?' selected':''}>Marketing (ofertas, novidades)</option><option value="UTILITY"${m.categoria==='UTILITY'?' selected':''}>Utilidade (andamento de proposta, aviso de pagamento)</option></select></label>
    </div>
    <label>Texto<textarea data-wa-m="corpo" rows="5" maxlength="1024" placeholder="Olá {{1}}, tudo bem? Aqui é da Wisecred...">${esc(m.corpo)}</textarea></label>
    ${nv ? `<div class="wa-grade">${Array.from({length:nv}, (_, i) => `<label>Exemplo para {{${i+1}}}<input data-wa-mex="${i}" value="${esc(m.exemplos[i]||'')}" placeholder="${i===0?'Maria':''}"></label>`).join('')}</div>` : ''}
    <label>Rodapé (opcional, até 60 letras)<input data-wa-m="rodape" value="${esc(m.rodape)}" maxlength="60"></label>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-mod-criar"${m.enviando ? ' disabled' : ''}>${m.enviando ? 'Enviando…' : 'Mandar para aprovação'}</button><button class="btn" data-act="wa-mod-cancelar">Cancelar</button></div></div>`;
}
async function chamarModelos(corpo){
  const { data, error } = await sb.functions.invoke('whatsapp-modelos', { body: corpo });
  let msg = data && data.erro; if(error){ try { msg = (await error.context.json()).erro; } catch(_){ msg = error.message; } }
  if(msg){ aviso(msg, true); return null; } return data;
}
async function recarregarModelos(){
  const tp = await sb.from('wa_templates').select('id,conta_id,nome,idioma,categoria,status,corpo').eq('status','APPROVED').order('nome');
  if(!tp.error) WA.templates = tp.data; await carregarDisp();
}
/* Planilha: lê .xlsx (zip + XML, sem biblioteca) e .csv no navegador. Devolve { cab:[...], linhas:[[...]] } */
async function lerPlanilha(f){
  const buf = new Uint8Array(await f.arrayBuffer());
  let tab;
  if(buf[0] === 0x50 && buf[1] === 0x4b) tab = await lerXlsx(buf);
  else { let txt = new TextDecoder('utf-8').decode(buf); if(txt.includes('�')) txt = new TextDecoder('windows-1252').decode(buf); tab = lerCsv(txt); }
  tab = tab.map(l => l.map(v => String(v ?? '').trim())).filter(l => l.some(Boolean));
  if(!tab.length) throw new Error('A planilha está vazia.');
  // Primeira linha é cabeçalho se não tiver telefone nela
  const temFone = l => l.some(v => /^\+?[\d\s().-]{10,18}$/.test(v) && v.replace(/\D/g,'').length >= 10);
  const cab = temFone(tab[0]) ? tab[0].map((_, i) => 'Coluna ' + (i+1)) : tab.shift().map((v, i) => v || 'Coluna ' + (i+1));
  return { cab, linhas: tab };
}
function lerCsv(txt){
  const l1 = txt.split(/\r?\n/)[0] || '', sep = [';', '\t', ','].sort((a,b) => l1.split(b).length - l1.split(a).length)[0];
  const out = []; let lin = [], v = '', q = false;
  for(let i = 0; i < txt.length; i++){ const c = txt[i];
    if(q){ if(c === '"'){ if(txt[i+1] === '"'){ v += '"'; i++; } else q = false; } else v += c; }
    else if(c === '"') q = true; else if(c === sep){ lin.push(v); v = ''; }
    else if(c === '\n' || c === '\r'){ if(c === '\r' && txt[i+1] === '\n') i++; lin.push(v); out.push(lin); lin = []; v = ''; }
    else v += c; }
  if(v || lin.length){ lin.push(v); out.push(lin); }
  return out;
}
async function lerXlsx(buf){
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); let fim = -1;
  for(let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if(dv.getUint32(i, true) === 0x06054b50){ fim = i; break; }
  if(fim < 0) throw new Error('Arquivo Excel inválido. Salve de novo como .xlsx ou .csv.');
  const arqs = {}; let p = dv.getUint32(fim + 16, true);
  for(let k = dv.getUint16(fim + 10, true); k > 0; k--){
    const met = dv.getUint16(p + 10, true), tam = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), ini = dv.getUint32(p + 42, true);
    const nome = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl)); arqs[nome] = { met, tam, ini }; p += 46 + nl + el + cl; }
  const abrir = async nome => { const a = arqs[nome]; if(!a) return null;
    const d = a.ini + 30 + dv.getUint16(a.ini + 26, true) + dv.getUint16(a.ini + 28, true), dados = buf.subarray(d, d + a.tam);
    if(a.met === 0) return new TextDecoder().decode(dados);
    if(typeof DecompressionStream === 'undefined') throw new Error('Este navegador não lê .xlsx. Salve a planilha como .csv.');
    return await new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text(); };
  const xml = t => new DOMParser().parseFromString(t, 'application/xml');
  const ss = await abrir('xl/sharedStrings.xml'); const textos = ss ? [...xml(ss).getElementsByTagName('si')].map(si => [...si.getElementsByTagName('t')].map(t => t.textContent).join('')) : [];
  // primeira aba (na ordem do workbook)
  let alvo = 'xl/worksheets/sheet1.xml';
  try { const wb = xml(await abrir('xl/workbook.xml')), rels = xml(await abrir('xl/_rels/workbook.xml.rels'));
    const rid = wb.getElementsByTagName('sheet')[0].getAttribute('r:id'); const r = [...rels.getElementsByTagName('Relationship')].find(x => x.getAttribute('Id') === rid);
    if(r){ const t = r.getAttribute('Target').replace(/^\//, ''); alvo = t.startsWith('xl/') ? t : 'xl/' + t; } } catch(_){}
  const sh = await abrir(alvo); if(!sh) throw new Error('Não achei a primeira aba da planilha.');
  const col = ref => { let n = 0; for(const ch of ref.replace(/\d+/g,'')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  return [...xml(sh).getElementsByTagName('row')].map(row => { const l = [];
    for(const c of row.getElementsByTagName('c')){ const t = c.getAttribute('t'), vv = c.getElementsByTagName('v')[0], v = vv ? vv.textContent : '';
      let val = t === 's' ? (textos[+v] ?? '') : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map(x => x.textContent).join('') : v;
      if(t !== 's' && t !== 'inlineStr' && /^\d+(\.\d+)?E\+\d+$/i.test(val)) val = BigInt(Math.round(Number(val))).toString();  // telefone salvo como número científico
      l[col(c.getAttribute('r') || '')] = val; }
    return Array.from(l, v => v ?? ''); });
}
const acharCol = (cab, linhas, re, fone) => { let i = cab.findIndex(c => re.test(c)); if(i >= 0) return i;
  if(fone){ let melhor = -1, max = 0; cab.forEach((_, k) => { const n = linhas.slice(0, 50).filter(l => (l[k]||'').replace(/\D/g,'').length >= 10).length; if(n > max){ max = n; melhor = k; } }); return melhor; }
  return -1; };

const ACTS_DISP = {
  'wa-disp-novo': () => { novoDisp(); redesenha(); },
  'wa-disp-fechar': () => { WA.disp.novo = null; redesenha(); },
  'wa-disp-recarregar': () => carregarDisp(),
  'wa-disp-fonte': el => { WA.disp.novo.fonte = el.dataset.v; redesenha(); },
  'wa-disp-todos': el => { const n = WA.disp.novo; clientesFiltrados().forEach(c => { if(el.dataset.v === '1'){ if(foneCliente(c)) n.sel[c.id] = true; } else delete n.sel[c.id]; }); redesenha(); },
  'wa-disp-criar': async () => { const D = WA.disp, n = D.novo, t = tplDisp(); if(!t || D.salvando) return;
    const lista = contatosDisp(); if(!lista.length) return aviso('Escolha para quem enviar.', true);
    if(!n.nome.trim()) return aviso('Dê um nome ao disparo (para achar depois).', true);
    if(n.vars.some(v => !v.trim())) return aviso('Preencha todas as variáveis do modelo.', true);
    if(+n.hora_ini >= +n.hora_fim) return aviso('O horário de início precisa ser antes do fim.', true);
    if(!confirm(`Enviar o modelo "${t.nome}" para ${lista.length} ${lista.length === 1 ? 'contato' : 'contatos'}?`)) return;
    D.salvando = true; redesenha();
    const r = await sb.rpc('wa_criar_disparo', { p_conta:n.conta_id, p_nome:n.nome.trim(), p_template:t.id,
      p_itens: lista.map(x => ({ telefone:x.telefone, nome:x.nome || null, cliente_id:x.cliente_id || null, variaveis:varsDe(n, x) })),
      p_por_minuto:+n.por_minuto, p_hora_ini:+n.hora_ini, p_hora_fim:+n.hora_fim, p_inicio: n.inicio ? new Date(n.inicio).toISOString() : null });
    D.salvando = false;
    if(r.error){ redesenha(); return aviso(r.error.message, true); }
    const x = r.data, fora = [x.optout && `${x.optout} com opt-out`, x.repetidos && `${x.repetidos} repetidos`, x.invalidos && `${x.invalidos} com telefone inválido`].filter(Boolean);
    aviso(`Disparo criado: ${x.na_fila} na fila.${fora.length ? ' Ficaram de fora: ' + fora.join(', ') + '.' : ''} O envio começa no próximo minuto.`);
    D.novo = null; carregarDisp(); },
  'wa-disp-acao': async el => { const id = el.closest('.wa-disp').dataset.id, a = el.dataset.v;
    if(a === 'cancelar' && !confirm('Cancelar o disparo? Quem ainda está na fila não recebe.')) return;
    const r = await sb.rpc('wa_disparo_acao', { p_disparo:id, p_acao:a }); if(r.error) return aviso(r.error.message, true);
    aviso(a === 'pausar' ? 'Disparo pausado.' : a === 'retomar' ? 'Disparo retomado.' : 'Disparo cancelado.'); carregarDisp(); },
  'wa-disp-itens': async el => { const D = WA.disp, id = el.closest('.wa-disp').dataset.id;
    if(D.aberto === id){ D.aberto = null; return redesenha(); }
    D.aberto = id; delete D.itens[id]; redesenha();
    const r = await sb.from('wa_disparo_itens').select('id,telefone,nome,status,erro,enviado_em').eq('disparo_id', id).limit(5000);
    if(r.error) return aviso(r.error.message, true); D.itens[id] = r.data; redesenha(); },
  'wa-mod-novo': () => { WA.disp.criar = { conta_id:(WA.contas[0]||{}).id, nome:'', categoria:'MARKETING', corpo:'', exemplos:[], rodape:'Para não receber mais, responda SAIR.' }; redesenha(); },
  'wa-mod-cancelar': () => { WA.disp.criar = null; redesenha(); },
  'wa-mod-criar': async () => { const m = WA.disp.criar; if(m.enviando) return;
    m.nome = m.nome.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
    if(!m.nome) return aviso('Dê um nome ao modelo.', true); if(!m.corpo.trim()) return aviso('Escreva o texto do modelo.', true);
    m.enviando = true; redesenha();
    const r = await chamarModelos({ acao:'criar', conta_id:m.conta_id, nome:m.nome, categoria:m.categoria, idioma:'pt_BR', corpo:m.corpo.trim(), exemplos:m.exemplos, rodape:m.rodape.trim() });
    m.enviando = false; if(!r) return redesenha();
    aviso(r.status === 'APPROVED' ? 'Modelo aprovado pela Meta.' : 'Modelo enviado. A Meta está analisando; use "Atualizar status" daqui a pouco.');
    WA.disp.criar = null; recarregarModelos(); },
  'wa-mod-sync': async el => { el.disabled = true; let ok = true;
    for(const c of WA.contas) if(!(await chamarModelos({ conta_id:c.id }))) ok = false;
    el.disabled = false; if(ok) aviso('Status dos modelos atualizado.'); recarregarModelos(); },
  'wa-mod-apagar': async el => { const m = (WA.disp.modelos||[]).find(x => x.id === el.dataset.id); if(!m) return;
    if(!confirm(`Apagar o modelo "${m.nome}" na Meta? Não dá para desfazer, e o mesmo nome só pode ser usado de novo depois de 30 dias.`)) return;
    if(await chamarModelos({ acao:'apagar', conta_id:m.conta_id, nome:m.nome })){ aviso('Modelo apagado.'); recarregarModelos(); } },
};

/* ---------- cliques ---------- */
window.WA_ACTS = {
  'wa-config': () => { WA.config = !WA.config; WA.cad = false; WA.nova = null; redesenha(); },
  'wa-cad': () => { WA.cad = !WA.cad; WA.config = false; WA.nova = null; redesenha(); },
  'wa-et-salvar': el => salvarEt(el.closest('.wa-et')),
  'wa-et-apagar': async el => { const box = el.closest('.wa-et'); const e = WA.etiquetas.find(x => x.id === box.dataset.id); if(!e) return;
    const n = WA.conversas.filter(c => (c.etiquetas||[]).includes(e.nome)).length;
    if(!confirm(`Apagar a etiqueta "${e.nome}"?${n ? ` Ela sai de ${n} ${n===1?'conversa':'conversas'}.` : ''}`)) return;
    const r = await sb.from('wa_etiquetas').delete().eq('id', e.id); if(r.error) return aviso(r.error.message, true);
    WA.conversas.forEach(c => { c.etiquetas = (c.etiquetas||[]).filter(x => x !== e.nome); }); if(WA.fTag === e.nome) WA.fTag = '';
    await carregarListas(); aviso('Etiqueta apagada.'); redesenha(); },
  'wa-rp-salvar': el => salvarRp(el.closest('.wa-rp')),
  'wa-ver': el => { WA.pop = false; WA.modo = el.dataset.v; WA.cad = false; WA.config = false; WA.nova = null; if(WA.modo === 'rel' && !WA.rel.dados) carregarRel(); if(WA.modo === 'disp') carregarDisp(); redesenha(); },
  'wa-rel-per': el => { WA.rel.per = el.dataset.v; if(el.dataset.v !== 'outro') carregarRel(); redesenha(); },
  'wa-rel-ir': () => { const de = document.querySelector('[data-wa-rel=de]'), ate = document.querySelector('[data-wa-rel=ate]'); WA.rel.de = de && de.value; WA.rel.ate = ate && ate.value;
    if(!WA.rel.de || !WA.rel.ate) return aviso('Escolha as duas datas.', true); carregarRel(); },
  'wa-modo': () => { WA.modo = WA.modo === 'funil' ? 'lista' : 'funil'; WA.cad = false; WA.config = false; WA.nova = null; redesenha(); },
  'wa-card': (el, ev) => { if(WA._arrastou) return; WA.cad = false; WA.config = false; WA.sug = null; WA.pop = true; abrir(el.dataset.id); },
  'wa-pop-fechar': (el, ev) => { if(!el.dataset.x && ev && ev.target !== el) return; WA.pop = false; WA.sel = null; WA.acao = null; WA.sug = null; redesenha(); },
  'wa-pop-lista': () => { WA.pop = false; WA.modo = 'lista'; redesenha(); },
  'wa-fe-salvar': el => salvarEtapa(el.closest('.wa-etapa')),
  'wa-fe-mover': async el => { const id = el.closest('.wa-etapa').dataset.id; const i = WA.etapas.findIndex(e => e.id === id), j = i + (+el.dataset.d);
    if(i < 0 || j < 0 || j >= WA.etapas.length) return; const a = WA.etapas[i], b = WA.etapas[j];
    const lista = WA.etapas.slice(); lista[i] = b; lista[j] = a;
    const r = await Promise.all(lista.map((e, k) => e.ordem === k ? null : sb.from('wa_funil_etapas').update({ ordem:k }).eq('id', e.id)).filter(Boolean));
    const err = r.find(x => x.error); if(err) return aviso(err.error.message, true);
    await carregarListas(); redesenha(); },
  'wa-fe-apagar': async el => { const id = el.closest('.wa-etapa').dataset.id; const e = WA.etapas.find(x => x.id === id); if(!e) return;
    const n = WA.conversas.filter(c => c.etapa_id === id).length;
    if(!confirm(`Apagar a etapa "${e.nome}"?${n ? ` ${n} ${n===1?'conversa volta':'conversas voltam'} para a primeira coluna.` : ''}`)) return;
    const r = await sb.from('wa_funil_etapas').delete().eq('id', id); if(r.error) return aviso(r.error.message, true);
    WA.conversas.forEach(c => { if(c.etapa_id === id) c.etapa_id = null; }); await carregarListas(); aviso('Etapa apagada.'); redesenha(); },
  'wa-rp-apagar': async el => { const id = el.closest('.wa-rp').dataset.id; const r0 = WA.respostas.find(x => x.id === id); if(!r0 || !confirm(`Apagar a mensagem rápida ${r0.atalho}?`)) return;
    const r = await sb.from('wa_respostas').delete().eq('id', id); if(r.error) return aviso(r.error.message, true);
    await carregarListas(); aviso('Mensagem apagada.'); redesenha(); },
  'wa-tag-rm': el => { const c = WA.conversas.find(x => x.id === WA.sel); if(c) atualizar(c.id, { etiquetas: (c.etiquetas||[]).filter(n => n !== el.dataset.v) }); },
  'wa-rapida': el => aplicarSug(+el.dataset.i),
  'wa-rapidas': () => { const t = document.querySelector('[data-wa-txt]'); if(!t) return;
    if(!WA.respostas.length) return aviso('Nenhuma mensagem rápida cadastrada ainda. Use "Etiquetas e respostas" para criar.', true);
    const p = document.activeElement === t ? t.selectionStart : t.value.length; const antes = t.value.slice(0, p); const ins = (antes && !/\s$/.test(antes) ? ' ' : '') + '/';
    t.value = antes + ins + t.value.slice(p); WA.rascunho[WA.sel] = t.value; t.focus(); t.setSelectionRange(p + ins.length, p + ins.length); buscarSug(t); },
  'wa-salvar-conta': el => salvarConta(el.closest('.wa-conta')),
  'wa-buscar-modelos': async el => { const id = el.closest('.wa-conta').dataset.id; el.disabled = true;
    try { const { data, error } = await sb.functions.invoke('whatsapp-modelos', { body: { conta_id: id } });
      let msg = data && data.erro; if(error){ try { msg = (await error.context.json()).erro; } catch(_){ msg = error.message; } }
      if(msg) return aviso(msg, true);
      const tp = await sb.from('wa_templates').select('id,conta_id,nome,idioma,categoria,status,corpo').eq('status','APPROVED').order('nome');
      if(!tp.error) WA.templates = tp.data;
      aviso(`${data.webhook_ligado ? 'Conta ligada ao CRM. ' : 'Atenção: não consegui ligar os avisos da conta ao app (confira o token). '}${data.total} modelos encontrados, ${data.aprovados} aprovados.`, !data.webhook_ligado); redesenha();
    } finally { el.disabled = false; } },
  'wa-filtro': el => { WA.filtro = el.dataset.v; redesenha(); },
  'wa-abrir': el => { WA.cad = false; WA.config = false; WA.sug = null; WA.acao = null; abrir(el.dataset.id); },
  'wa-nova': () => { WA.nova = { conta_id: WA.contas[0].id, telefone:'', cliente_id:null }; WA.sel = null; redesenha(); },
  // Chamar da ficha do cliente: WA_ACTS['wa-nova-cliente']({dataset:{cli:id, fone:numero}})
  'wa-nova-cliente': el => { const ex = WA.conversas.find(c => c.cliente_id === el.dataset.cli);
    if(location.hash !== '#conversas') location.hash = '#conversas';
    if(ex) return abrir(ex.id);
    WA.nova = { conta_id: (WA.contas[0]||{}).id, telefone: el.dataset.fone || '', cliente_id: el.dataset.cli }; WA.sel = null; redesenha(); },
  'wa-cancelar-nova': () => { WA.nova = null; redesenha(); },
  'wa-enviar': async () => { const c = WA.sel; const t = (WA.rascunho[c]||'').trim(); const a = WA.anexo[c]; if(!t && !a) return; if(WA.subindo) return;
    if(!a){ const ok = await enviar({ conversa_id:c, texto:t }); if(ok){ WA.rascunho[c] = ''; redesenha(); } return; }
    const leg = t && tipoMeta(a.mime) !== 'audio' && t.length <= 1024 ? t : '';
    if(t && !leg){ const ok = await enviar({ conversa_id:c, texto:t }); if(!ok) return; WA.rascunho[c] = ''; }
    const ok = await enviar({ conversa_id:c, midia:{ caminho:a.caminho, mime:a.mime, nome:a.nome }, texto:leg || null });
    if(ok){ delete WA.anexo[c]; if(leg) WA.rascunho[c] = ''; redesenha(); } },
  'wa-gravar': () => gravarInicio(),
  'wa-grav-cancelar': async () => { await gravarParar(); redesenha(); },
  'wa-grav-enviar': async () => { const r = await gravarParar(); if(!r) return; redesenha();
    if(r.seg < 1) return aviso('Áudio muito curto.', true);
    let f; try { f = await arquivoDeAudio(r.blob, r.seg); } catch(e){ return aviso(e.message, true); }
    WA.subindo = true; redesenha(); let a = null; try { a = await subirArquivo(f, 'saida'); } catch(e){ aviso(e.message || String(e), true); } WA.subindo = false; redesenha(); if(!a) return;
    await enviar({ conversa_id:r.conversa, midia:{ caminho:a.caminho, mime:a.mime, nome:a.nome } }); },
  'wa-anexo-rm': () => { delete WA.anexo[WA.sel]; redesenha(); },
  'wa-arq-ver': async el => { const a = WA.arquivos.find(x => x.id === el.closest('.wa-arq').dataset.id); if(!a) return;
    const r = await sb.storage.from('whatsapp').createSignedUrl(a.caminho, 300); if(r.error) return aviso(r.error.message, true); window.open(r.data.signedUrl, '_blank', 'noopener'); },
  'wa-arq-salvar': async el => { const box = el.closest('.wa-arq'); const nome = box.querySelector('[name=nome]').value.trim(); if(!nome) return aviso('Dê um nome ao arquivo.', true);
    const r = await sb.from('wa_arquivos').update({ nome }).eq('id', box.dataset.id); if(r.error) return aviso(r.error.message, true); await carregarListas(); aviso('Nome salvo.'); redesenha(); },
  'wa-arq-apagar': async el => { const a = WA.arquivos.find(x => x.id === el.closest('.wa-arq').dataset.id); if(!a) return;
    const usado = WA.respostas.filter(r => r.arquivo_id === a.id).map(r => r.atalho);
    if(!confirm(`Apagar "${a.nome}" do banco de arquivos?${usado.length ? ' Ele sai das mensagens rápidas ' + usado.join(', ') + '.' : ''}`)) return;
    const r = await sb.from('wa_arquivos').delete().eq('id', a.id); if(r.error) return aviso(r.error.message, true);
    sb.storage.from('whatsapp').remove([a.caminho]); await carregarListas(); aviso('Arquivo apagado.'); redesenha(); },
  'wa-enviar-modelo': async el => { const t = WA.templates.find(x => x.id === el.dataset.tpl); const n = ((t.corpo||'').match(/\{\{\d+\}\}/g) || []).length;
    const vars = Array.from({length:n}, (_,i) => ((WA.tpl.vars||[])[i]||'').trim());
    if(vars.some(v => !v)) return aviso('Preencha todas as variáveis do modelo.', true);
    const template = { nome:t.nome, idioma:t.idioma, variaveis:vars }, texto = preencheModelo(t.corpo, vars) || null;
    const corpo = WA.nova ? { conta_id:WA.nova.conta_id, telefone:WA.nova.telefone, cliente_id:WA.nova.cliente_id, template, texto } : { conversa_id:WA.sel, template, texto };
    const ok = await enviar(corpo); if(!ok) return;
    WA.tpl = {}; if(WA.nova){ WA.nova = null; await carregar(); WA.carregado = true; abrir(ok.conversa_id); } },
  'wa-fixar': async () => { const c = WA.conversas.find(x => x.id === WA.sel); if(!c) return; const on = !fixada(c);
    if(await rpc('wa_fixar', { p_conversa:c.id, p_fixar:on }, on ? 'Conversa fixada no topo.' : 'Conversa desafixada.')){
      c.fixada_por = on ? [...(c.fixada_por||[]).filter(x => x !== eu()), eu()] : (c.fixada_por||[]).filter(x => x !== eu()); redesenha(); } },
  'wa-naolida': async () => { const id = WA.sel;
    if(await rpc('wa_marcar_nao_lida', { p_conversa:id }, 'Marcada como não lida.')){ const c = WA.conversas.find(x => x.id === id); if(c) c.nao_lidas = Math.max(c.nao_lidas||0, 1); WA.sel = null; WA.acao = null; redesenha(); } },
  'wa-rt-salvar': async el => { const f = WA.form; const q = f.quando || (document.querySelector('[data-wa-f=quando]')||{}).value;
    const d = q && new Date(q); if(!d || isNaN(d)) return aviso('Escolha a data e a hora do retorno.', true);
    el.disabled = true; const dono = f.dono || eu();
    const r = await sb.from('wa_retornos').insert({ conversa_id:WA.sel, quando:d.toISOString(), texto:(f.texto||'').trim() || null, dono });
    if(r.error){ el.disabled = false; return aviso(r.error.message, true); }
    aviso('Retorno agendado para ' + quando(d.toISOString()) + (dono !== eu() ? ' (' + nomeLogin(dono) + ')' : '') + '.'); WA.acao = null; await recarregarRetornos(); },
  'wa-pg-salvar': async el => { const c = WA.conversas.find(x => x.id === WA.sel); const f = WA.form;
    const d = f.quando && new Date(f.quando); if(!d || isNaN(d)) return aviso('Escolha a data e a hora.', true);
    if(d.getTime() < Date.now() - 60e3) return aviso('Escolha uma hora no futuro.', true);
    let linha = { conversa_id:c.id, quando:d.toISOString(), tipo:f.ptipo || 'text' };
    if(linha.tipo === 'template'){ const tps = WA.templates.filter(t => !t.conta_id || t.conta_id === c.conta_id); const t = tps.find(x => x.id === f.ptpl) || tps[0];
      const n = ((t.corpo||'').match(/\{\{\d+\}\}/g) || []).length; const vars = Array.from({length:n}, (_,i) => (f['pv'+i]||'').trim());
      if(vars.some(v => !v)) return aviso('Preencha todas as variáveis do modelo.', true);
      linha.template = { nome:t.nome, idioma:t.idioma, variaveis:vars }; linha.texto = preencheModelo(t.corpo, vars); }
    else { linha.texto = (f.ptexto||'').trim(); if(!linha.texto) return aviso('Escreva a mensagem.', true); }
    el.disabled = true; const r = await sb.from('wa_programadas').insert(linha);
    if(r.error){ el.disabled = false; return aviso(r.error.message, true); }
    aviso('Mensagem programada para ' + quando(linha.quando) + '.'); WA.acao = null; WA.form = {}; await recarregarProgramadas(); },
  'wa-pg-apagar': async el => { const p = WA.programadas.find(x => x.id === el.dataset.id); if(p && p.status === 'pendente' && !confirm('Cancelar esta mensagem programada?')) return;
    const r = await sb.from('wa_programadas').delete().eq('id', el.dataset.id); if(r.error) return aviso(r.error.message, true);
    WA.programadas = WA.programadas.filter(x => x.id !== el.dataset.id); redesenha(); },
  'wa-rt-feito': async el => { const r = await sb.from('wa_retornos').update({ feito_em:new Date().toISOString() }).eq('id', el.dataset.id);
    if(r.error) return aviso(r.error.message, true); aviso('Retorno concluído.'); await recarregarRetornos(); },
  'wa-rt-apagar': async el => { if(!confirm('Apagar este retorno?')) return; const r = await sb.from('wa_retornos').delete().eq('id', el.dataset.id);
    if(r.error) return aviso(r.error.message, true); await recarregarRetornos(); },
  'wa-assumir': () => atualizar(WA.sel, { atendente: eu() }),
  'wa-status': el => atualizar(WA.sel, { status: el.dataset.v }),
  'wa-acao': el => { WA.acao = el.dataset.v || null; WA.form = {}; redesenha(); if(WA.acao === 'nota') requestAnimationFrame(() => { const t = document.querySelector('[data-wa-nota]'); if(t) t.focus(); }); },
  'wa-salvar-nota': async el => { const id = WA.sel; const t = (WA.notaTxt[id]||'').trim(); if(!t) return aviso('Escreva a nota.', true); el.disabled = true;
    if(await rpc('wa_nota', { p_conversa:id, p_texto:t }, 'Nota salva.')){ WA.notaTxt[id] = ''; WA.acao = null; await recarregarConversa(id); } else el.disabled = false; },
  'wa-transferir': async el => { const id = WA.sel; const f = WA.form; el.disabled = true;
    const para = f.para !== undefined ? f.para : (document.querySelector('[data-wa-f=para]')||{}).value || '';
    if(await rpc('wa_transferir', { p_conversa:id, p_para:para, p_nota:f.obs||null }, para ? 'Conversa transferida para ' + nomeLogin(para) + '.' : 'Conversa devolvida para a fila.')){ WA.acao = null; await recarregarConversa(id); } else el.disabled = false; },
  'wa-encerrar': async el => { const id = WA.sel; const f = WA.form; if(!f.motivo) return aviso('Escolha o motivo do encerramento.', true); el.disabled = true;
    const cb = document.querySelector('[data-wa-aval]');
    if(cb && cb.checked){ if(await rpc('wa_pedir_avaliacao', { p_conversa:id })) await enviar({ conversa_id:id, texto:preencher(TEXTO_AVAL) }); }
    if(await rpc('wa_encerrar', { p_conversa:id, p_motivo:f.motivo, p_obs:f.obs||null }, 'Conversa encerrada.')){ WA.acao = null; await recarregarConversa(id); } else el.disabled = false; },
  'wa-mo-salvar': async el => { const box = el.closest('.wa-mo'); const id = box.dataset.id, nome = box.querySelector('[name=nome]').value.trim(); if(!nome) return aviso('Escreva o motivo.', true);
    const r = id ? await sb.from('wa_motivos').update({ nome }).eq('id', id) : await sb.from('wa_motivos').insert({ nome, ordem: WA.motivos.length });
    if(r.error) return aviso(/duplicate|unique/i.test(r.error.message) ? 'Esse motivo já existe.' : r.error.message, true); await carregarListas(); aviso('Motivo salvo.'); redesenha(); },
  'wa-mo-apagar': async el => { const id = el.closest('.wa-mo').dataset.id; const m = WA.motivos.find(x => x.id === id); if(!m || !confirm(`Apagar o motivo "${m.nome}"? As conversas já encerradas com ele não mudam.`)) return;
    const r = await sb.from('wa_motivos').delete().eq('id', id); if(r.error) return aviso(r.error.message, true); await carregarListas(); redesenha(); },
  'wa-optin': () => { if(confirm('Confirma que o cliente pediu para voltar a receber mensagens?')) atualizar(WA.sel, { optout_em:null, optin_em:new Date().toISOString(), optin_origem:'reativado por ' + eu() }); },
  'wa-ver-cliente': el => { WA.pop = false; if(window.abrirCliente) abrirCliente(el.dataset.id); },
  'wa-ligar-cliente': () => { const q = prompt('CPF ou nome do cliente:'); if(!q) return; const qq = q.toLowerCase(), qd = q.replace(/\D/g,'');
    const cs = Object.values(st().clientes||{}).filter(c => (qd.length >= 6 && String(c.cpf||'').replace(/\D/g,'') === qd) || (!qd && (c.nome||'').toLowerCase().includes(qq)));
    if(cs.length !== 1) return aviso(cs.length ? 'Mais de um cliente encontrado. Use o CPF.' : 'Cliente não encontrado.', true);
    atualizar(WA.sel, { cliente_id: cs[0].id }); },
  'wa-midia': async el => { const m = (WA.msgs[WA.sel]||[]).find(x => x.id === el.dataset.id); if(!m || !m.midia || !m.midia.caminho) return;
    const r = await sb.storage.from('whatsapp').createSignedUrl(m.midia.caminho, 300); if(r.error) return aviso(r.error.message, true);
    window.open(r.data.signedUrl, '_blank', 'noopener'); },
};


/* ---------- IA (OpenAI): sugerir resposta, resumo e transcrição ---------- */
async function chamarIA(corpo){
  const { data, error } = await sb.functions.invoke('whatsapp-ia', { body: corpo });
  let msg = data && data.erro; if(error){ try { msg = (await error.context.json()).erro; } catch(_){ msg = error.message; } }
  if(msg){ aviso(msg, true); return null; } return data;
}
const ACTS_IA = {
  'wa-ia-sugerir': async () => { const id = WA.sel; if(!id || WA.ia.sugerindo) return; WA.ia.sugerindo = true; redesenha();
    const atual = (WA.rascunho[id]||'').trim();
    const r = await chamarIA({ acao:'sugerir', conversa_id:id, pedido: atual && atual.length < 200 ? atual : undefined });
    WA.ia.sugerindo = false;
    if(r && r.texto){ WA.rascunho[id] = r.texto; aviso('Sugestão pronta. Revise e edite antes de enviar.'); }
    redesenha(); requestAnimationFrame(() => { const t = document.querySelector('[data-wa-txt]'); if(t){ t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }); },
  'wa-ia-resumo': async () => { const id = WA.sel; if(!id) return; WA.acao = 'resumo'; WA.form = {}; delete WA.ia.resumo[id]; redesenha();
    const r = await chamarIA({ acao:'resumir', conversa_id:id });
    if(!r){ if(WA.acao === 'resumo') WA.acao = null; return redesenha(); }
    WA.ia.resumo[id] = r.texto; redesenha(); },
  'wa-ia-nota': async el => { const id = WA.sel; const t = ((document.querySelector('[data-wa-resumo]')||{}).value || '').trim(); if(!t) return;
    el.disabled = true; if(await rpc('wa_nota', { p_conversa:id, p_texto:'Resumo: ' + t }, 'Resumo salvo como nota.')){ WA.acao = null; await recarregarConversa(id); } else el.disabled = false; },
  'wa-ia-transcrever': async el => { const mid = el.dataset.id; if(WA.ia.transcrevendo[mid]) return; WA.ia.transcrevendo[mid] = true; redesenha();
    const r = await chamarIA({ acao:'transcrever', mensagem_id:mid }); delete WA.ia.transcrevendo[mid];
    if(r){ const m = (WA.msgs[WA.sel]||[]).find(x => x.id === mid); if(m) m.midia = { ...m.midia, transcricao:r.texto }; }
    redesenha(); },
};
Object.assign(window.WA_ACTS, ACTS_DISP, ACTS_IA);

/* ---------- digitação (sem perder o texto ao redesenhar) ---------- */
// Redesenha e devolve o foco/cursor ao campo em que a pessoa estava digitando
const redesenhaFoco = (sel, ms) => { clearTimeout(WA._tf); WA._tf = setTimeout(() => { const a = document.activeElement, p = a && a.selectionStart;
  redesenha(); const i = document.querySelector(sel); if(i){ i.focus(); try { if(p != null) i.setSelectionRange(p, p); } catch(_){} } }, ms ?? 300); };
document.addEventListener('input', ev => { const t = ev.target, n = WA.disp.novo, m = WA.disp.criar;
  if(t.matches('[data-wa-d]') && n && t.tagName !== 'SELECT'){ n[t.dataset.waD] = t.value; if(['q','colar','semNome'].includes(t.dataset.waD)) redesenhaFoco(`[data-wa-d="${t.dataset.waD}"]`); }
  else if(t.matches('[data-wa-dvar]') && n){ n.vars[+t.dataset.waDvar] = t.value; redesenhaFoco(`[data-wa-dvar="${t.dataset.waDvar}"]`, 500); }
  else if(t.matches('[data-wa-m]') && m && t.tagName !== 'SELECT'){ m[t.dataset.waM] = t.value; if(t.dataset.waM === 'corpo') redesenhaFoco('[data-wa-m="corpo"]', 600); }
  else if(t.matches('[data-wa-mex]') && m) m.exemplos[+t.dataset.waMex] = t.value; });
document.addEventListener('change', ev => { const t = ev.target, n = WA.disp.novo, m = WA.disp.criar;
  if(t.matches('select[data-wa-d]') && n){ n[t.dataset.waD] = t.value;
    if(t.dataset.waD === 'conta_id' && !tplDisp()){ const x = WA.templates.find(x => !x.conta_id || x.conta_id === n.conta_id); n.tpl = x ? x.id : ''; }
    if(['tpl','conta_id'].includes(t.dataset.waD)) n.vars = varsPadrao(tplDisp());
    redesenha(); }
  else if(t.matches('[data-wa-dsel]') && n){ if(t.checked) n.sel[t.dataset.waDsel] = true; else delete n.sel[t.dataset.waDsel]; redesenhaFoco('[data-wa-d="q"]', 0); }
  else if(t.matches('select[data-wa-pl]') && n && n.planilha){ n.planilha[t.dataset.waPl] = +t.value; redesenha(); }
  else if(t.matches('[data-wa-planilha]') && n){ const f = t.files[0]; if(!f) return;
    lerPlanilha(f).then(tb => { n.planilha = { arquivo:f.name, ...tb, fone:acharCol(tb.cab, tb.linhas, /tel|fone|celular|whats|n[uú]mero/i, true), nome:acharCol(tb.cab, tb.linhas, /^\s*nome|cliente/i) };
      if(n.planilha.fone < 0) aviso('Não achei a coluna de telefone. Escolha abaixo.', true); redesenha(); }).catch(e => aviso(e.message || String(e), true)); }
  else if(t.matches('select[data-wa-m]') && m) m[t.dataset.waM] = t.value; });
document.addEventListener('input', ev => { const t = ev.target;
  if(t.matches('[data-wa-txt]')){ WA.rascunho[WA.sel] = t.value; buscarSug(t); }
  else if(t.matches('[data-wa-nota]')) WA.notaTxt[WA.sel] = t.value;
  else if(t.matches('[data-wa-f]')) WA.form[t.dataset.waF] = t.value;
  else if(t.matches('[data-wa-q]')){ WA.q = t.value; clearTimeout(WA._t); WA._t = setTimeout(() => { redesenha(); const i = document.querySelector('[data-wa-q]'); if(i){ i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); }
  else if(t.matches('[data-wa-var]')){ (WA.tpl.vars = WA.tpl.vars || [])[+t.dataset.waVar] = t.value; }
  else if(t.matches('[data-wa-nfone]')) WA.nova.telefone = t.value; });
document.addEventListener('change', async ev => { const t = ev.target;
  if(t.matches('[data-wa-aval]')){ WA.form.aval = t.checked; return; }
  if(t.matches('[data-wa-file]')){ const f = t.files[0]; if(!f) return; const id = WA.sel; WA.subindo = true;
    let a = null; try { const p = subirArquivo(f, 'saida'); redesenha(); a = await p; } catch(e){ aviso(e.message || String(e), true); } WA.subindo = false; if(a) WA.anexo[id] = a; redesenha(); requestAnimationFrame(() => { const x = document.querySelector('[data-wa-txt]'); if(x) x.focus(); }); return; }
  if(t.matches('[data-wa-bib]')){ const fs = [...t.files]; let ok = 0;
    for(const f of fs){ aviso(`Enviando ${f.name}…`); const a = await subirArquivo(f, 'biblioteca'); if(!a) continue;
      const r = await sb.from('wa_arquivos').insert({ nome: f.name.replace(/\.[^.]+$/, '').slice(0,120) || f.name, caminho:a.caminho, mime:a.mime, tamanho:a.tamanho });
      if(r.error){ sb.storage.from('whatsapp').remove([a.caminho]); aviso(r.error.message, true); } else ok++; }
    if(ok){ await carregarListas(); aviso(`${ok} ${ok === 1 ? 'arquivo adicionado' : 'arquivos adicionados'} ao banco.`); redesenha(); } return; }
  if(t.matches('[data-wa-tpl]')){ WA.tpl = { id:t.value, vars:[] }; redesenha(); }
  else if(t.matches('[data-wa-nconta]')){ WA.nova.conta_id = t.value; redesenha(); }
  else if(t.matches('[data-wa-prop]')) atualizar(WA.sel, { proposta_id: t.value || null });
  else if(t.matches('[data-wa-ftag]')){ WA.fTag = t.value; redesenha(); }
  else if(t.matches('select[data-wa-f], [data-wa-redraw]')){ WA.form[t.dataset.waF] = t.value; if(WA.acao === 'programar') redesenha(); }
  else if(t.matches('[data-wa-etapa]')) atualizar(WA.sel, { etapa_id: t.value });
  else if(t.matches('[data-wa-qualif]')) atualizar(WA.sel, { qualificacao: t.value || null });
  else if(t.matches('[data-wa-valor]')){ const s = t.value.replace(/[^\d,.-]/g,''); const v = s ? Number(s.replace(/\./g,'').replace(',','.')) : null;
    if(s && !isFinite(v)) return aviso('Valor inválido.', true); atualizar(WA.sel, { valor_estimado: v }); }
  else if(t.matches('[data-wa-addtag]') && t.value){ const c = WA.conversas.find(x => x.id === WA.sel); if(c) atualizar(c.id, { etiquetas: [...(c.etiquetas||[]), t.value] }); } });
document.addEventListener('keydown', ev => { if(ev.key === 'Escape' && WA.pop && WA.sel && !WA.sug && document.querySelector('.wa-pop')){ ev.preventDefault(); WA.pop = false; WA.sel = null; WA.acao = null; redesenha(); return; } });
document.addEventListener('keydown', ev => { if(!(ev.target.matches && ev.target.matches('[data-wa-txt]'))) return;
  if(WA.sug){
    if(ev.key === 'ArrowDown' || ev.key === 'ArrowUp'){ ev.preventDefault(); const n = WA.sug.itens.length; WA.sug.i = (WA.sug.i + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n; return desenharSug(); }
    if((ev.key === 'Enter' && !ev.shiftKey) || ev.key === 'Tab'){ ev.preventDefault(); return aplicarSug(WA.sug.i); }
    if(ev.key === 'Escape'){ ev.preventDefault(); ev.stopPropagation(); return fecharSug(); }
  }
  if(ev.key === 'Enter' && !ev.shiftKey){ ev.preventDefault(); WA_ACTS['wa-enviar'](); } }, true);
/* ---------- arrastar cartões do funil ---------- */
document.addEventListener('dragstart', ev => { const c = ev.target.closest && ev.target.closest('[data-card]'); if(!c) return;
  WA.arrasta = c.dataset.card; WA._arrastou = true; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', WA.arrasta); c.classList.add('arrastando'); });
document.addEventListener('dragend', ev => { const c = ev.target.closest && ev.target.closest('[data-card]'); if(c) c.classList.remove('arrastando');
  document.querySelectorAll('.wa-col.alvo').forEach(x => x.classList.remove('alvo')); WA.arrasta = null; setTimeout(() => { WA._arrastou = false; }, 50); });
document.addEventListener('dragover', ev => { if(!WA.arrasta) return; const col = ev.target.closest && ev.target.closest('[data-coluna]'); if(!col) return;
  ev.preventDefault(); document.querySelectorAll('.wa-col.alvo').forEach(x => x !== col && x.classList.remove('alvo')); col.classList.add('alvo'); });
document.addEventListener('drop', ev => { const col = ev.target.closest && ev.target.closest('[data-coluna]'); if(!col || !WA.arrasta) return; ev.preventDefault();
  const c = WA.conversas.find(x => x.id === WA.arrasta); const alvo = col.dataset.coluna; WA.arrasta = null;
  document.querySelectorAll('.wa-col.alvo').forEach(x => x.classList.remove('alvo')); setTimeout(() => { WA._arrastou = false; }, 50); // o cartão é redesenhado e pode não receber o dragend
  if(!c || (etapaDe(c)||{}).id === alvo) return redesenha();
  const ant = { etapa_id: c.etapa_id, etapa_desde: c.etapa_desde }; c.etapa_id = alvo; c.etapa_desde = new Date().toISOString(); redesenha();
  sb.from('wa_conversas').update({ etapa_id: alvo }).eq('id', c.id).select().single().then(r => {
    if(r.error){ Object.assign(c, ant); aviso(r.error.message, true); return redesenha(); }
    const i = WA.conversas.findIndex(x => x.id === c.id); if(i >= 0) WA.conversas[i] = r.data; redesenha(); }); });
document.addEventListener('mousedown', ev => { if(ev.target.closest && ev.target.closest('.wa-raio, .wa-sug')) ev.preventDefault(); }); // não tira o foco da caixa de texto
document.addEventListener('click', ev => { if(WA.sug && !ev.target.closest('.wa-sug, [data-wa-txt], .wa-raio')) fecharSug(); });

const CSS = `<style>
.wa{display:grid;grid-template-columns:320px minmax(0,1fr);height:calc(100vh - 170px);min-height:460px;border:1px solid var(--line,#dce1e9);border-radius:10px;overflow:hidden;background:var(--surface,#fff)}
.wa-lista{display:flex;flex-direction:column;border-right:1px solid var(--line,#dce1e9);min-height:0}
.wa-lista input[type=search]{margin:10px;width:calc(100% - 20px)}
.wa-filtros{display:flex;gap:4px;flex-wrap:wrap;padding:0 10px 8px}
.wa-filtros button{border:1px solid var(--line,#dce1e9);background:none;border-radius:999px;padding:2px 9px;font-size:12px;cursor:pointer;color:inherit}
.wa-filtros button.on{background:var(--accent,#2747b8);color:var(--accent-ink,#fff);border-color:transparent}
.wa-itens{overflow:auto;flex:1}
.wa-item{display:grid;grid-template-columns:36px minmax(0,1fr) auto;gap:10px;align-items:center;width:100%;text-align:left;padding:9px 10px;border:0;border-bottom:1px solid var(--line,#eef1f5);background:none;cursor:pointer;color:inherit;font:inherit}
.wa-item:hover{background:var(--surface-2,#f5f7fa)}.wa-item.sel{background:var(--accent-soft,#e6ecfb)}
.wa-item .av{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:#25d36633;color:#128c4b;font-weight:600}
.wa-item .tx{min-width:0;display:flex;flex-direction:column}.wa-item .tx small,.wa-item .tx b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wa-item .tx small{color:var(--muted,#5a6576)}
.wa-item .mt{display:flex;flex-direction:column;align-items:flex-end;gap:3px}.wa-item .mt small{color:var(--muted,#5a6576);font-size:11px}
.wa-item .mt i{font-style:normal;background:#25d366;color:#fff;border-radius:999px;font-size:11px;padding:0 6px;font-weight:600}
.wa-item .mt em{font-style:normal;font-size:11px;color:var(--muted,#5a6576)}
.wa-chat{display:flex;flex-direction:column;min-height:0;min-width:0}
.wa-topo{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line,#dce1e9);flex-wrap:wrap}
.wa-topo b{display:block}.wa-topo small{color:var(--muted,#5a6576)}
.wa-acoes{display:flex;gap:6px;flex-wrap:wrap}.wa-acoes select{width:auto}
.wa-msgs{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:6px;background:var(--surface-2,#f3f5f8)}
.wa-msgs label{display:flex;flex-direction:column;gap:4px;max-width:360px;font-size:13px}
.wa-b{max-width:72%;padding:7px 10px;border-radius:10px;background:var(--surface,#fff);border:1px solid var(--line,#e3e7ee);align-self:flex-start}
.wa-b.saida{align-self:flex-end;background:#dcf8c6;border-color:#c9e9b0;color:#17202c}
.wa-b.falhou{border-color:var(--bad,#b8322b)}
.wa-b p{margin:0;white-space:normal;overflow-wrap:anywhere}.wa-b .h{display:block;text-align:right;font-size:11px;opacity:.7;margin-top:2px}
.wa-b .tag{display:block;font-size:11px;opacity:.7}.wa-b .erro{display:block;color:var(--bad,#b8322b);font-size:12px}
.wa-rodape{border-top:1px solid var(--line,#dce1e9);padding:10px 14px;display:flex;flex-direction:column;gap:8px}
.wa-janela{font-size:12px;color:var(--ok,#1c7f4b)}
.wa-digitar{display:flex;gap:8px;align-items:flex-end}.wa-digitar textarea{flex:1;resize:vertical}
.wa-faixa{background:var(--warn-soft,#fbf0dc);color:var(--warn,#9a6410);padding:8px 12px;border-radius:8px;font-size:13px}
.wa-faixa.ruim{background:#fbe4e2;color:var(--bad,#b8322b);margin:8px 14px 0}
.wa-modelo{display:flex;flex-direction:column;gap:6px}.wa-modelo .prev{margin:0;font-size:13px;color:var(--muted,#5a6576);white-space:pre-wrap}
.wa-vazio{color:var(--muted,#5a6576);text-align:center;padding:30px 10px;margin:auto}
.lnk{background:none;border:0;color:var(--accent,#2747b8);cursor:pointer;padding:0;font:inherit;text-decoration:underline}
.wa-ftag{margin:0 10px 8px;width:calc(100% - 20px);font-size:13px}
.wa-tgs{display:flex;gap:3px;flex-wrap:wrap;margin-top:3px}
.wa-tg{display:inline-flex;align-items:center;gap:2px;border-radius:5px;padding:0 6px;font-size:10.5px;font-weight:600;line-height:17px;letter-spacing:.2px;white-space:nowrap}
.wa-tg.mais{background:var(--surface-2,#eef1f5);color:var(--muted,#5a6576)}
.wa-tg button{background:none;border:0;color:inherit;cursor:pointer;font-size:13px;line-height:1;padding:0 0 0 3px;opacity:.8}
.wa-tagbar{display:flex;gap:5px;flex-wrap:wrap;align-items:center;padding:6px 14px;border-bottom:1px solid var(--line,#dce1e9)}
.wa-tagbar .wa-tg{font-size:11.5px;line-height:21px}.wa-tagbar select{width:auto;font-size:12px;padding:2px 6px}
.wa-digitar{position:relative}
.wa-raio{font-weight:700;min-width:36px}
.wa-sug{position:absolute;left:0;right:0;bottom:calc(100% + 6px);max-height:280px;overflow:auto;background:var(--surface,#fff);border:1px solid var(--line,#dce1e9);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.14);z-index:20;padding:4px}
.wa-sug button{display:grid;grid-template-columns:auto 1fr;gap:0 8px;width:100%;text-align:left;border:0;background:none;border-radius:7px;padding:6px 8px;cursor:pointer;color:inherit;font:inherit}
.wa-sug button.on,.wa-sug button:hover{background:var(--accent-soft,#e6ecfb)}
.wa-sug b{font-size:13px}.wa-sug em{font-style:normal;font-size:11px;color:var(--muted,#5a6576);justify-self:end}
.wa-sug small{grid-column:1/-1;color:var(--muted,#5a6576);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wa-et{display:grid;grid-template-columns:44px minmax(0,1fr) auto auto;gap:8px;align-items:center}
.wa-et input[type=color]{width:44px;height:34px;padding:2px;border-radius:6px}
.wa-rp{display:flex;flex-direction:column;gap:6px;padding:10px 0;border-top:1px solid var(--line,#eef1f5)}
.wa-rp-l{display:flex;gap:8px;flex-wrap:wrap}.wa-rp-l input{flex:1;min-width:140px}.wa-rp-l select{width:auto}
.wa-rp textarea{resize:vertical}
.wa-funilbar{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;padding:6px 14px;border-bottom:1px solid var(--line,#dce1e9);font-size:12px}
.wa-funilbar label{display:flex;flex-direction:column;gap:2px;color:var(--muted,#5a6576)}.wa-funilbar select,.wa-funilbar input{width:auto;font-size:13px;padding:3px 6px}.wa-funilbar input{width:110px}
.wa-funilbar small{color:var(--muted,#5a6576);padding-bottom:5px}
.wa-funil-filtros{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px}.wa-funil-filtros input[type=search]{width:240px}
.wa-funil-filtros .wa-filtros{padding:0}.wa-funil-filtros .wa-ftag{margin:0;width:auto}
.wa-quadro{display:flex;gap:10px;overflow-x:auto;padding-bottom:8px;height:calc(100vh - 220px);min-height:420px;align-items:stretch}
.wa-col{flex:0 0 272px;display:flex;flex-direction:column;background:var(--surface-2,#f3f5f8);border:1px solid var(--line,#dce1e9);border-top:4px solid var(--cor);border-radius:10px;min-height:0}
.wa-col.alvo{outline:2px dashed var(--cor);outline-offset:-2px}
.wa-col header{display:flex;gap:6px;align-items:center;padding:8px 10px;flex-wrap:wrap}.wa-col header b{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}
.wa-col header .n{background:var(--cor);color:#fff;border-radius:999px;font-size:11px;font-weight:700;padding:0 7px;line-height:18px}
.wa-col header em{font-style:normal;font-size:10px;text-transform:uppercase;font-weight:700;letter-spacing:.3px}.wa-col header em.ganho{color:#15803d}.wa-col header em.perdido{color:#b91c1c}
.wa-col header small{width:100%;color:var(--muted,#5a6576);font-size:11px}
.wa-cards{flex:1;overflow:auto;padding:0 8px 8px;display:flex;flex-direction:column;gap:7px}.wa-cards .wa-vazio{padding:14px 4px;font-size:12px}
.wa-card{background:var(--surface,#fff);border:1px solid var(--line,#e3e7ee);border-radius:8px;padding:8px 9px;cursor:grab;display:flex;flex-direction:column;gap:3px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.wa-card:hover{border-color:var(--accent,#2747b8)}.wa-card.arrastando{opacity:.45}
.wa-card b{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-transform:uppercase}
.wa-card .ctt{display:flex;gap:8px;align-items:center;background:var(--surface-2,#f3f5f8);border-radius:7px;padding:5px 7px;margin:2px 0}.wa-card .ctt>span:last-child{display:flex;flex-direction:column;min-width:0}
.wa-card .ctt small{font-size:11px;color:var(--muted,#5a6576);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wa-card .ctt .av{flex:0 0 26px;height:26px;border-radius:50%;background:var(--accent-soft,#e4ebfb);color:var(--accent,#2747b8);font-size:10px;font-weight:700;display:grid;place-items:center}
.wa-card .rod .dir{margin-left:auto;display:flex;gap:7px;align-items:center}.wa-card .rod .ver{cursor:pointer;font-size:13px}.wa-card .rod .q{font-weight:700}
.wa-pop-fundo{position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:900;display:grid;place-items:center;padding:16px}
.wa-pop{background:var(--surface,#fff);color:inherit;width:min(1000px,100%);height:min(88vh,900px);border-radius:12px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,.3)}
.wa-pop-cab{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--line,#dce1e9)}.wa-pop-cab>span{display:flex;gap:6px}
.wa-pop .wa-chat{flex:1;min-height:0}
@media (max-width:760px){.wa-pop-fundo{padding:0}.wa-pop{height:100%;border-radius:0}.wa-pop-cab .btn:not(.ic){display:none}}
.wa-card .rod{display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:11px;color:var(--muted,#5a6576)}
.wa-card .rod .v{color:var(--ok,#1c7f4b);font-weight:600}.wa-card .rod .q.qualificado{color:#15803d}.wa-card .rod .q.desqualificado{color:#b91c1c}
.wa-card .rod i{font-style:normal;background:#25d366;color:#fff;border-radius:999px;padding:0 6px;font-weight:600}
.wa-etapa{grid-template-columns:44px minmax(0,1fr) auto auto auto auto}.wa-etapa .ord{display:flex;gap:2px}.wa-etapa .ord .btn{padding:4px 8px}
.wa-b.nota{align-self:center;background:#fff7d6;border-color:#f1dc8a;color:#5c4a00;max-width:80%}
.wa-evento{align-self:center;font-size:11.5px;color:var(--muted,#5a6576);background:var(--surface,#fff);border:1px dashed var(--line,#dce1e9);border-radius:999px;padding:3px 10px;text-align:center}
.wa-faixa.cinza{background:var(--surface-2,#eef1f5);color:var(--muted,#5a6576);margin:8px 14px 0}
.btn.ic{padding:4px 9px}.btn.ic.on{background:var(--accent-soft,#e6ebfa);border-color:var(--accent,#2747b8)}
.wa-rt{font-weight:400;font-size:11px;color:var(--muted,#5a6576)}.wa-rt.venc{color:var(--bad,#b8322b);font-weight:600}
.wa-item .mt small.esp{color:#1a9e55;font-weight:700}
.wa-faixa-rt{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap}
.wa-painel-geral{padding:16px 18px;overflow:auto;display:flex;flex-direction:column;gap:10px}.wa-painel-geral h3{margin:0}.wa-painel-geral h4{margin:8px 0 0;font-size:14px}
.wa-nums{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}
.wa-num{border:1px solid var(--line,#dce1e9);border-radius:10px;background:var(--surface,#fff);padding:10px;text-align:left;cursor:pointer;color:inherit;font:inherit;display:flex;flex-direction:column}
.wa-num b{font-size:22px}.wa-num small{color:var(--muted,#5a6576);font-size:12px}
.wa-tab{width:100%;border-collapse:collapse;font-size:13px}.wa-tab th,.wa-tab td{padding:6px 8px;border-bottom:1px solid var(--line,#eef1f5);text-align:left}.wa-tab th{font-size:12px;color:var(--muted,#5a6576);font-weight:600}.wa-tab td.esp{color:#1a9e55;font-weight:700}
.wa-rts{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}.wa-rts li.venc small{color:var(--bad,#b8322b)}.wa-rts small{color:var(--muted,#5a6576)}
.wa-grav .rec{color:#e53935;animation:wa-pisca 1s infinite}@keyframes wa-pisca{50%{opacity:.2}}.wa-grav .btn{padding:3px 10px}.wa-grav .btn:first-of-type{margin-left:auto}
.wa-rel{border:1px solid var(--line,#dce1e9);border-radius:10px;background:var(--surface,#fff);padding:14px 16px;display:flex;flex-direction:column;gap:10px}.wa-rel h4{margin:6px 0 4px;font-size:14px}
.wa-rel-per{padding:0;align-items:center}.wa-rel-per input{width:auto;font-size:12px;padding:2px 6px}.wa-rel-per .btn{padding:2px 10px;font-size:12px}
.wa-tabwrap{overflow-x:auto}.wa-tab small{color:var(--muted,#5a6576)}
.wa-rel-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}
.wa-barra{display:grid;grid-template-columns:minmax(0,150px) 1fr 34px;gap:8px;align-items:center;font-size:12px;margin:3px 0}.wa-barra span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wa-barra i{display:block;height:12px;border-radius:3px}.wa-barra b{text-align:right}
.wa-chk{flex-direction:row!important;align-items:center;gap:8px}.wa-chk input{width:auto}
.wa-anexo{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:var(--surface-2,#eef1f5);border-radius:8px;padding:6px 10px;margin-bottom:6px;font-size:13px}.wa-anexo small{color:var(--muted,#5a6576)}.wa-anexo .lnk{margin-left:auto}
label.wa-raio{display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.wa-foto{display:block;border:0;padding:0;background:none;cursor:zoom-in;margin-bottom:4px}.wa-foto img{max-width:240px;max-height:240px;border-radius:8px;display:block;min-width:60px;min-height:40px;background:var(--surface-2,#eef1f5)}
.wa-b audio{display:block;width:260px;max-width:100%;height:36px;margin-bottom:4px}
.wa-doc-ok{display:block;color:#1a9e55;font-size:11px}
.wa-arq{grid-template-columns:28px minmax(0,1fr) auto auto auto}.wa-bib{align-self:flex-start;cursor:pointer;margin-bottom:6px}
.wa-rp .wa-rp-arq{display:flex;flex-direction:row;gap:8px;align-items:center;align-self:stretch;justify-content:flex-start;font-size:12px;color:var(--muted,#5a6576);margin:0}.wa-rp-arq select{width:auto;max-width:360px}
.wa-lnks{display:flex;gap:14px;flex-wrap:wrap}.wa-painel .prev{white-space:pre-wrap;background:var(--surface-2,#eef1f5);border-radius:8px;padding:8px;margin:0;font-size:13px}
.wa-painel{display:flex;flex-direction:column;gap:8px}.wa-painel small{color:var(--muted,#5a6576)}
.wa-painel label{display:flex;flex-direction:column;gap:4px;font-size:13px;max-width:460px}
.wa-painel.nota textarea{background:#fffbea;border-color:#f1dc8a}
.wa-lnk-nota{align-self:flex-start;font-size:12px;text-decoration:none}
.wa-mo{grid-template-columns:0 minmax(0,1fr) auto auto}
.wa.wa-so{grid-template-columns:1fr}.wa-cfg{gap:14px}.wa-cfg code{word-break:break-all;user-select:all}
.wa-conta{background:var(--surface,#fff);border:1px solid var(--line,#dce1e9);border-radius:10px;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.wa-conta h3{margin:0;font-size:15px}.wa-grade{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px}
.wa-grade label{display:flex;flex-direction:column;gap:4px;font-size:13px;max-width:none}.wa-conta .wa-acoes{align-items:center}.wa-nota{font-size:12px;color:var(--muted,#5a6576);margin:0}
.wa-transc{display:block;font-size:12.5px;font-style:italic;opacity:.85;margin:0 0 4px;max-width:300px}.wa-transc-btn{font-size:12px;display:block;margin-bottom:4px}
.wa-chip{display:inline-block;font-size:11px;font-weight:600;border-radius:999px;padding:1px 8px;color:var(--c);background:color-mix(in srgb,var(--c) 14%,transparent);vertical-align:1px}
.wa-disp-cab{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;flex-wrap:wrap}.wa-disp-cab h3{margin:0 0 2px}
.wa-disp{border:1px solid var(--line,#dce1e9);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:8px}
.wa-disp-top{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start}.wa-disp-top small{display:block;color:var(--muted,#5a6576);font-size:12px;margin-top:2px}
.wa-prog{height:8px;border-radius:999px;background:var(--surface-2,#eef1f5);overflow:hidden}.wa-prog i{display:block;height:100%;background:#1a9e55;border-radius:999px}
.wa-disp-nums{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:6px}.wa-disp-nums div{display:flex;flex-direction:column}.wa-disp-nums b{font-size:17px}.wa-disp-nums small{font-size:11.5px;color:var(--muted,#5a6576)}
.wa-disp-itens{max-height:320px;overflow:auto}
.wa-disp-filtro{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.wa-disp-filtro select,.wa-disp-filtro input{width:auto}.wa-disp-filtro input[type=search]{min-width:220px;flex:1;max-width:360px}.wa-disp-filtro small{color:var(--muted,#5a6576)}
.wa-disp-cli{max-height:300px;overflow:auto;border:1px solid var(--line,#dce1e9);border-radius:8px;padding:4px 8px;display:flex;flex-direction:column}
.wa-disp-cli label{display:grid!important;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;align-items:center;font-size:13px;padding:4px 0;border-bottom:1px solid var(--line,#eef1f5);cursor:pointer}
.wa-disp-cli label small{color:var(--muted,#5a6576);font-size:12px;white-space:nowrap}.wa-disp-cli label.sem{opacity:.55;cursor:default}
.wa-disp-prev,.wa-disp-res .prev{white-space:pre-wrap;background:var(--surface-2,#eef1f5);border-radius:8px;padding:8px 10px;margin:0;font-size:13px}
.wa-disp-res{display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--line,#dce1e9);padding-top:10px}.wa-disp-res small{color:var(--muted,#5a6576)}.wa-disp-res .btn{align-self:flex-start}
.wa-rel .wa-grade label,.wa-rel>label,.wa-mod-novo label{display:flex;flex-direction:column;gap:4px;font-size:13px}
.wa-horas{display:flex;gap:6px;align-items:center}.wa-horas select{width:auto}
.wa-mod-txt{max-width:460px;white-space:pre-wrap;font-size:12.5px}
@media (max-width:760px){.wa-et{grid-template-columns:44px minmax(0,1fr)}.wa-et .btn{grid-column:span 1}.wa{grid-template-columns:1fr;height:auto}.wa-lista{max-height:40vh;border-right:0;border-bottom:1px solid var(--line,#dce1e9)}.wa-chat{min-height:60vh}.wa-b{max-width:88%}}
</style>`;
})();
