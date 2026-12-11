/* =====================================================================
   Wisecred CRM — tela "Conversas" (WhatsApp oficial)
   Encaixe no CRM: rota 'conversas' -> vConversas(); cliques data-act -> WA_ACTS.
   Usa do CRM: h(), render(), toast(), S.clientes, S.propostas, S.meLogin.
   Usa do adaptador: window.sb (supabase-js já logado).
   ===================================================================== */
(function(){
const WA = window.WA = { rpEd:{}, seq:{}, seqEnv:null, fotos:(() => { try { const f = JSON.parse(sessionStorage.getItem('wa-fotos-v1')||'{}'); return f && typeof f === 'object' ? f : {}; } catch(_){ return {}; } })(), _fotoPedidas:new Set(), contas:[], evo:{}, conversas:[], msgs:{}, templates:[], sel:null, filtro:'todas', q:'', carregado:false,
  carregando:false, canal:null, rascunho:{}, tpl:{}, nova:null, enviando:false,
  etiquetas:[], respostas:[], fTag:'', cad:false, sug:null, etapas:[], modo:'lista', arrasta:null,
  notas:{}, equipe:[], motivos:[], acao:null, form:{}, notaTxt:{}, retornos:[], avisados:{}, programadas:[], arquivos:[], anexo:{}, urls:{}, subindo:false, grav:null, rel:{ per:'7', de:'', ate:'', dados:null, carregando:false },
  ia:{ sugerindo:false, resumo:{}, transcrevendo:{}, copiloto:null },
  cfg:null, deps:[], presenca:[], tarefas:[], recados:[], resp:{}, busca:{}, emoji:false, reagir:null, vel:1, fDep:'', fAtend:'', abaConv:'', ordFunil:'msg',
  som: (() => { try { return localStorage.getItem('wa-som') !== '0'; } catch(_){ return true; } })(),
  meuStatus: (() => { try { return localStorage.getItem('wa-status') || 'online'; } catch(_){ return 'online'; } })(),
  disp:{ lista:null, resumo:{}, itens:{}, novo:null, modelos:null, criar:null, carregando:false, erro:'' } };

const esc = v => (window.h ? window.h(v) : String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
const aviso = (m, erro) => (window.toast ? window.toast(m, erro) : alert(m));
const redesenha = () => window.render && window.render();
const st = () => window.S || {};
const eu = () => (st().meLogin || '').toLowerCase();
// Contato com número escondido pelo WhatsApp (código "...@lid"): não mostra o código como se fosse telefone
const ehLid = w => /@lid$/.test(String(w||''));
const foneReal = w => ehLid(w) ? '' : w;
const fone = w => { if(ehLid(w)) return 'Número oculto'; const d = String(w||'').replace(/\D/g,''); let n = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
  if(n.length === 10 && /[6-9]/.test(n[2])) n = n.slice(0,2) + '9' + n.slice(2); // a Meta às vezes omite o 9 do celular
  return n.length === 11 ? `(${n.slice(0,2)}) ${n.slice(2,7)}-${n.slice(7)}` : n.length === 10 ? `(${n.slice(0,2)}) ${n.slice(2,6)}-${n.slice(6)}` : d; };
const hora = iso => { if(!iso) return ''; const d = new Date(iso), hoje = new Date();
  return d.toDateString() === hoje.toDateString() ? d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}) : d.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'}); };
const ehQr = id => !!(WA.contas || []).find(k => k.id === id && k.tipo === 'qr');
const janelaAberta = c => ehQr(c.conta_id) || (c.ultima_entrada_em && (Date.now() - new Date(c.ultima_entrada_em).getTime()) < 24*3600e3);
const restaJanela = c => { const ms = new Date(c.ultima_entrada_em).getTime() + 24*3600e3 - Date.now(); const hh = Math.floor(ms/3600e3), mm = Math.floor(ms%3600e3/60e3); return hh ? `${hh}h${String(mm).padStart(2,'0')}` : `${mm} min`; };
const nomeConv = c => { const cli = c.cliente_id && st().clientes && st().clientes[c.cliente_id]; return (cli && cli.nome) || c.nome_contato || fone(c.wa_id); };
const ICONE_ST = { enviando:'🕓', sent:'✓', delivered:'✓✓', read:'<b style="color:#2b8be6">✓✓</b>', failed:'<b style="color:var(--bad,#b8322b)">!</b>' };

/* ---------- carregar e tempo real ---------- */
async function carregar(){
  if(WA.carregando || !window.sb) return; WA.carregando = true;
  try {
    const [ct, cv, tp] = await Promise.all([
      lerContas(),
      sb.from('wa_conversas').select('*').order('ultima_msg_em', {ascending:false, nullsFirst:false}).limit(300),
      sb.from('wa_templates').select('*').eq('status','APPROVED').order('nome'),
    ]);
    for(const r of [ct,cv,tp]) if(r.error) throw r.error;
    WA.contas = ct.data; WA.conversas = cv.data; WA.templates = tp.data; WA.carregado = true;
    await carregarListas();
    assinar();
  } catch(e){ aviso('Não foi possível carregar as conversas: ' + (e.message||e), true); }
  WA.carregando = false; redesenha();
}
// Números da empresa (tipo/qr_status só existem depois do SQL do QR Code)
async function lerContas(){
  const r = await sb.from('wa_contas').select('id,empresa_id,nome,phone_number_id,numero_exibicao,ativa,tipo,qr_status').eq('ativa', true).order('nome');
  return r.error ? sb.from('wa_contas').select('id,empresa_id,nome,phone_number_id,numero_exibicao,ativa').eq('ativa', true).order('nome') : r;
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
  sb.from('wa_respostas').select('tipo,itens').limit(1).then(r => { WA.temSeq = !r.error; });
  sb.from('wa_figurinhas').select('*').order('criado_em', { ascending:false }).then(r => { WA.temFig = !r.error; WA.figurinhas = r.error ? [] : r.data || []; });
  if(!mo.error) WA.motivos = mo.data; WA.temArq = !aq.error; if(!aq.error) WA.arquivos = aq.data || []; WA.temProg = !pg.error; if(!pg.error) WA.programadas = pg.data || []; WA.temFila = !rt.error; if(!rt.error) WA.retornos = rt.data || []; if(!eq.error) WA.equipe = eq.data || [];
  if(!et.error) WA.etiquetas = et.data; if(!rp.error) WA.respostas = rp.data; if(!fe.error) WA.etapas = fe.data;
  await carregarMais();
  conferirSaude();
}
// Funções novas (07/12): configuração, departamentos, online, tarefas e recados. Sem o SQL novo, a tela segue sem elas.
/* ---------- aviso de número desconectado ---------- */
async function conferirSaude(){
  clearTimeout(WA._saude); WA._saude = setTimeout(conferirSaude, 30 * 60e3);
  const res = {};
  for(const c of WA.contas){
    if(c.tipo === 'qr'){ try { const { data } = await sb.functions.invoke('whatsapp-qr', { body:{ conta_id:c.id, acao:'estado' } }); if(data && data.estado) c.qr_status = data.estado; } catch(_){} continue; }
    try { const { data } = await sb.functions.invoke('whatsapp-modelos', { body:{ conta_id:c.id, acao:'saude' } });
      if(data && data.ok) res[c.id] = data; if(data && data.religado) aviso('Os avisos de mensagens novas tinham caído e foram religados.'); } catch(_){}
  }
  WA.saude = res; redesenha();
}
// Modo WhatsApp: a área das conversas ocupa exatamente o resto da tela (a página não rola mais para cima e para baixo)
function alturaWa(){ const w = document.querySelector('.wa'); if(!w) return;
  const top = Math.round(w.getBoundingClientRect().top + window.scrollY); document.documentElement.style.setProperty('--wa-top', top + 'px'); }
window.addEventListener('resize', () => requestAnimationFrame(alturaWa));
function avisoSaude(){
  const itens = [];
  Object.entries(WA.saude || {}).forEach(([id, s]) => { const c = WA.contas.find(x => x.id === id);
    (s.problemas || []).forEach(p => itens.push(`${WA.contas.length > 1 && c ? '<b>' + esc(c.numero_exibicao || c.nome) + ':</b> ' : ''}${esc(p)}`)); });
  WA.contas.filter(c => c.tipo === 'qr' && c.qr_status && c.qr_status !== 'open').forEach(c =>
    itens.push(`O WhatsApp <b>${esc(c.numero_exibicao || c.nome)}</b> (QR Code) está desconectado. Mensagens desse número não chegam até escanear o QR de novo em Configurar WhatsApp.`));
  // Sinal extra: em horário de expediente, nenhuma mensagem de cliente há mais de 4 horas
  const ult = WA.conversas.reduce((m, c) => c.ultima_entrada_em && c.ultima_entrada_em > m ? c.ultima_entrada_em : m, '');
  const h = ult ? (Date.now() - new Date(ult).getTime()) / 36e5 : 0;
  if(h > 4 && WA.cfg && noExpediente()) itens.push(`Nenhuma mensagem de cliente chegou há ${Math.floor(h)} horas. Se for estranho, confira o WhatsApp no celular ou avise o master.`);
  if(!itens.length) return '';
  return `<div class="wa-faixa ruim wa-saude">⚠️ ${itens.join('<br>')}${souMaster() ? ' <button class="lnk" data-act="wa-config">Configurar WhatsApp</button>' : ''}</div>`;
}
function noExpediente(){
  const h = (WA.cfg && WA.cfg.horario) || {}; const agora = new Date(new Date().toLocaleString('en-US', { timeZone:'America/Sao_Paulo' }));
  const hh = String(agora.getHours()).padStart(2, '0') + ':' + String(agora.getMinutes()).padStart(2, '0');
  return (h[agora.getDay()] || h[String(agora.getDay())] || []).some(([a, b]) => hh >= a && hh < b);
}
async function carregarMais(){
  const [cf, dp, pr, tf, rc] = await Promise.all([
    sb.from('wa_config').select('*').maybeSingle(),
    sb.from('wa_departamentos').select('*').order('ordem').order('nome'),
    sb.from('wa_presenca').select('*'),
    sb.from('wa_tarefas').select('*').is('feita_em', null).order('prazo', { nullsFirst:false }).limit(500),
    sb.from('wa_recados').select('*').order('criado_em', { ascending:false }).limit(150),
  ]);
  WA.temCfg = !cf.error; WA.cfg = cf.error ? null : (cf.data || cfgPadrao());
  if(!dp.error) WA.deps = dp.data || []; if(!pr.error) WA.presenca = pr.data || [];
  WA.temTarefas = !tf.error; if(!tf.error) WA.tarefas = tf.data || [];
  WA.temRecados = !rc.error; if(!rc.error) WA.recados = (rc.data || []).reverse();
}
function assinar(){
  if(WA.canal || !sb.channel) return;
  WA.canal = sb.channel('wa-tela')
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_conversas'}, ({new:n, eventType}) => {
      if(eventType === 'DELETE') return;
      const i = WA.conversas.findIndex(c => c.id === n.id); const ant = i >= 0 ? WA.conversas[i] : null;
      if(i >= 0) WA.conversas[i] = n; else WA.conversas.unshift(n);
      if(n.ultima_entrada_em && (!ant || (ant.ultima_entrada_em || '') < n.ultima_entrada_em)) notificar(n);
      WA.conversas.sort((a,b) => (b.ultima_msg_em||'').localeCompare(a.ultima_msg_em||''));
      if(n.id === WA.sel && n.nao_lidas > 0 && document.hasFocus()) sb.rpc('wa_marcar_lida', {p_conversa:n.id}).then(() => {});
      redesenha();
    })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_mensagens'}, ({new:m}) => {
      const lista = WA.msgs[m.conversa_id]; if(!lista) return;
      const i = lista.findIndex(x => x.id === m.id); if(i >= 0) lista[i] = m; else lista.push(m);
      // Só desce para o fim se a pessoa já estava no fim (lendo mensagens antigas, a tela fica onde está)
      const el = document.querySelector('.wa-msgs'); const noFim = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      redesenha(); if(noFim && m.conversa_id === WA.sel) rolarFim();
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
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_tarefas'}, () => { clearTimeout(WA._tt); WA._tt = setTimeout(recarregarTarefas, 300); })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_presenca'}, ({new:n}) => { if(!n || !n.login) return; const i = WA.presenca.findIndex(p => p.login === n.login); if(i >= 0) WA.presenca[i] = n; else WA.presenca.push(n); clearTimeout(WA._tpr); WA._tpr = setTimeout(redesenha, 800); })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_departamentos'}, () => { clearTimeout(WA._tl); WA._tl = setTimeout(() => carregarListas().then(redesenha), 300); })
    .on('postgres_changes', {event:'INSERT', schema:'public', table:'wa_recados'}, ({new:r}) => { if(WA.recados.some(x => x.id === r.id)) return; if(r.para && r.para !== eu() && r.de !== eu()) return;
      WA.recados.push(r); if(r.de !== eu()){ aviso(`💬 Recado de ${nomeLogin(r.de)}: ${r.texto.slice(0, 80)}`); bip(); if(WA.modo === 'recados') sb.rpc('wa_recados_lidos').then(() => {}); } redesenha(); })
    .on('postgres_changes', {event:'*', schema:'public', table:'wa_disparos'}, () => { if(WA.modo !== 'disp' || WA.disp.novo || WA.disp.criar) return; clearTimeout(WA._td); WA._td = setTimeout(carregarDisp, 800); })
    .subscribe();
  if(!WA._relogio) WA._relogio = setInterval(() => { avisarRetornos(); avisarTarefas(); }, 60e3);
  if(!WA._presenca && WA.temCfg){ const marcar = () => sb.rpc('wa_presenca_marcar', { p_status: WA.meuStatus }).then(() => {}); marcar(); WA._presenca = setInterval(marcar, 60e3); }
  setTimeout(avisarRetornos, 3000);
}
async function abrir(id){
  WA.sel = id; WA.nova = null; WA.acao = null; redesenha();
  const [r, n] = await Promise.all([
    sb.from('wa_mensagens').select('*').eq('conversa_id', id).order('criado_em', {ascending:false}).limit(1000),
    sb.from('wa_notas').select('*').eq('conversa_id', id).order('criado_em').limit(300),
  ]);
  if(r.error) return aviso(r.error.message, true);
  WA.notas[id] = n.error ? [] : n.data;
  WA.msgs[id] = r.data.reverse(); redesenha(); rolarFim();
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
// Sequência escolhida pelo "/": mostra antes de mandar (Enviar / Cancelar)
function barraSeq(cid){
  const r = WA.seq[cid] && WA.respostas.find(x => x.id === WA.seq[cid]); if(!r) return '';
  const env = WA.seqEnv && WA.seqEnv.c === cid;
  return `<div class="wa-anexo wa-seqbar">▶ <b>${esc(r.atalho)}</b> <small>${env ? `enviando ${WA.seqEnv.i} de ${WA.seqEnv.n}…` : 'sequência de ' + resumoSeq(r.itens || [])}</small>${env ? '' : `<button class="btn" data-act="wa-seq-cancelar">Cancelar</button><button class="btn pri" data-act="wa-seq-enviar">Enviar sequência</button>`}</div>`;
}
const pausa = ms => new Promise(f => setTimeout(f, ms));
async function enviarSeq(cid){
  const r = WA.respostas.find(x => x.id === WA.seq[cid]); if(!r || WA.seqEnv) return;
  const itens = (r.itens || []).filter(x => x.arquivo_id || (x.texto || '').trim());
  WA.seqEnv = { c:cid, i:0, n:itens.length }; redesenha();
  try {
    for(const x of itens){
      WA.seqEnv.i++; redesenha();
      const txt = (x.texto || '').trim() ? assinado(preencher(x.texto.trim())) : '';
      const a = x.arquivo_id && WA.arquivos.find(z => z.id === x.arquivo_id);
      if(x.arquivo_id && !a){ aviso(`Um arquivo da sequência ${r.atalho} foi apagado do banco de arquivos. Parei no item ${WA.seqEnv.i}.`, true); return; }
      let ok;
      if(a){ const nome = a.nome + (/\.[a-z0-9]{2,4}$/i.test(a.nome) ? '' : '.' + (a.caminho.split('.').pop()||''));
        const leg = txt && tipoMeta(a.mime) !== 'audio' && txt.length <= 1024 ? txt : '';
        ok = await enviar({ conversa_id:cid, midia:{ caminho:a.caminho, mime:a.mime, nome }, texto: leg || null });
        if(ok && txt && !leg){ await pausa(800); ok = await enviar({ conversa_id:cid, texto:txt }); }
      } else ok = await enviar({ conversa_id:cid, texto:txt });
      if(!ok){ aviso(`Parei a sequência no item ${WA.seqEnv.i} de ${WA.seqEnv.n}.`, true); return; }
      await pausa(1200);
    }
    delete WA.seq[cid];
  } finally { WA.seqEnv = null; redesenha(); }
}
async function atualizar(id, campos){
  const r = await sb.from('wa_conversas').update(campos).eq('id', id).select().single();
  if(r.error) return aviso(r.error.message, true);
  const i = WA.conversas.findIndex(c => c.id === id); if(i >= 0) WA.conversas[i] = r.data; redesenha();
}

/* ---------- tela ---------- */
const filtros = [['todas','Todas'],['minhas','Minhas'],['fila','Sem atendente'],['naolidas','Não lidas'],['esperando','Cliente esperando'],['fixadas','Fixadas'],['retornos','Retornos'],['potenciais','Potenciais'],['encerradas','Encerradas'],['bloqueados','Bloqueados']];
// Cliente esperando = a última mensagem da conversa foi dele (ninguém respondeu ainda)
const esperando = c => c.status !== 'encerrada' && !!c.ultima_entrada_em && (!c.ultima_msg_em || new Date(c.ultima_entrada_em).getTime() >= new Date(c.ultima_msg_em).getTime() - 1000);
const fixada = c => (c.fixada_por||[]).includes(eu());
const retornosDe = id => WA.retornos.filter(r => r.conversa_id === id);
const vencido = r => new Date(r.quando).getTime() <= Date.now();
// Vários números: rótulo curto de cada um (oficial da Meta x número por QR Code)
const variosNumeros = () => WA.contas.length > 1;
const rotuloNum = id => { const k = WA.contas.find(x => x.id === id); return !k ? '' : k.tipo === 'qr' ? (k.nome || 'QR Code') : 'Oficial'; };
const chipNum = id => variosNumeros() ? `<span class="wa-num-l${(WA.contas.find(x => x.id === id)||{}).tipo === 'qr' ? ' qr' : ''}" title="Chegou pelo número ${esc((WA.contas.find(x => x.id === id)||{}).numero_exibicao || '')}">${esc(rotuloNum(id))}</span>` : '';
const ehQrConta = id => (WA.contas.find(x => x.id === id)||{}).tipo === 'qr';
// Abas por número (Todos / Oficial / Comercial 2), com contagem de não lidas
const filtroNum = () => !variosNumeros() ? '' : `<div class="wa-abasnum" role="tablist" aria-label="Número">${[['', 'Todos'], ...WA.contas.map(k => [k.id, rotuloNum(k.id)])].map(([id, t]) => {
    const n = WA.conversas.filter(c => c.status !== 'encerrada' && c.nao_lidas && (!id || c.conta_id === id)).length;
    return `<button role="tab" class="${(WA.fConta||'')===id?'on':''}${id && ehQrConta(id) ? ' qr' : ''}" data-act="wa-fconta" data-v="${id}" aria-selected="${(WA.fConta||'')===id}">${esc(t)}${n ? ` <i>${n}</i>` : ''}</button>`; }).join('')}</div>`;
// Foto de perfil (só número por QR Code: a API oficial da Meta não entrega a foto do cliente)
const fotoDe = c => c && ehQrConta(c.conta_id) ? (WA.fotos[c.conta_id + ':' + c.wa_id] || null) : null;
const avatar = (c, txt) => { const f = fotoDe(c); return f && f.url ? `<img src="${esc(f.url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(document.createTextNode('${esc(txt).replace(/'/g,'')}'))">` : esc(txt); };
function pedirFotos(){
  if(WA._fotoT) return; WA._fotoT = setTimeout(async () => { WA._fotoT = null;
    const vistos = listaFiltrada().slice(0, 60).concat(WA.sel ? WA.conversas.filter(c => c.id === WA.sel) : []);
    const porConta = {};
    vistos.forEach(c => { if(!ehQrConta(c.conta_id)) return; const k = c.conta_id + ':' + c.wa_id; if(k in WA.fotos || WA._fotoPedidas.has(k)) return;
      WA._fotoPedidas.add(k); (porConta[c.conta_id] = porConta[c.conta_id] || []).push(c.wa_id); });
    let mudou = false;
    for(const [conta, nums] of Object.entries(porConta)) for(let i = 0; i < nums.length; i += 20){
      try { const { data } = await sb.functions.invoke('whatsapp-qr', { body:{ acao:'fotos', conta_id:conta, numeros:nums.slice(i, i+20) } });
        for(const n of nums.slice(i, i+20)){ WA.fotos[conta + ':' + n] = { url: (data && data.fotos && data.fotos[n]) || null, em: Date.now() }; mudou = true; }
      } catch(_){}
    }
    if(mudou){ try { sessionStorage.setItem('wa-fotos-v1', JSON.stringify(WA.fotos)); } catch(_){} redesenha(); }
  }, 400); }
/* v0.9.41: abas Ativas (com atendente), Pendentes (sem atendente, cliente aguardando) e Potenciais (ainda com o robô/triagem; só o master vê) */
const ehPotencial = c => !c.atendente && !!((c.triagem_em && !c.departamento_id) || c.ia_respostas > 0);
const abaDe = c => c.atendente ? 'ativas' : ehPotencial(c) ? 'potenciais' : 'pendentes';
const ABAS_CONV = () => [['ativas','Ativas'],['pendentes','Pendentes']].concat(souMaster() ? [['potenciais','Potenciais']] : []);
function abasConv(funil){ const base = listaFiltrada(funil, true).filter(c => c.status !== 'encerrada' || funil);
  const n = { ativas:0, pendentes:0, potenciais:0 }; base.forEach(c => { n[abaDe(c)]++; });
  return `<div class="wa-abas" role="tablist">${ABAS_CONV().map(([k,t]) => `<button role="tab" aria-selected="${WA.abaConv===k}" class="${WA.abaConv===k?'on':''} ${k}" data-act="wa-abaconv" data-v="${k}" title="${k==='ativas' ? 'Conversas que já têm atendente responsável' : k==='pendentes' ? 'Sem atendente: o cliente está aguardando alguém assumir' : 'Ainda sendo respondidas pelo robô ou na triagem (só o master vê)'}">${t}<b>${n[k]}</b></button>`).join('')}</div>`; }
const optsAtend = () => `<option value="">Todos os atendentes</option><option value="-"${WA.fAtend==='-'?' selected':''}>Sem atendente</option>${WA.equipe.map(p => `<option value="${esc(p.login)}"${p.login===WA.fAtend?' selected':''}>${esc(p.nome || p.login)}</option>`).join('')}${WA.fAtend && WA.fAtend !== '-' && !WA.equipe.some(p => p.login === WA.fAtend) ? `<option value="${esc(WA.fAtend)}" selected>${esc(nomeLogin(WA.fAtend))}</option>` : ''}`;
function listaFiltrada(funil, semAba){
  const q = WA.q.trim().toLowerCase(), qd = q.replace(/\D/g,'');
  const master = souMaster();
  return WA.conversas.filter(c => {
    if(!master && ehPotencial(c) && c.status !== 'encerrada') return false;
    if(WA.fAtend && (WA.fAtend === '-' ? !!c.atendente : c.atendente !== WA.fAtend)) return false;
    if(!semAba && WA.abaConv && abaDe(c) !== WA.abaConv) return false;
    if(WA.filtro === 'bloqueados') return !!c.bloqueado_em && (!q || nomeConv(c).toLowerCase().includes(q) || (qd && c.wa_id.includes(qd)));
    if(c.bloqueado_em) return false;
    if(funil){ if(c.status === 'encerrada' && (etapaDe(c)||{}).tipo === 'aberto') return false; }
    else if(WA.filtro === 'encerradas' ? c.status !== 'encerrada' : c.status === 'encerrada') return false;
    // Potenciais: ainda no menu de triagem ou com o robô, sem atendente
    if(WA.filtro === 'potenciais' && (c.atendente || !((c.triagem_em && !c.departamento_id) || c.ia_respostas > 0))) return false;
    if(WA.fDep && c.departamento_id !== WA.fDep) return false;
    if(WA.fConta && c.conta_id !== WA.fConta) return false;
    if(WA.filtro === 'minhas' && c.atendente !== eu() && !(c.participantes||[]).includes(eu())) return false;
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

// Menu lateral do modo WhatsApp (o CRM troca o menu dele por este enquanto a tela de Conversas está aberta)
window.waMenu = function(){
  if(!window.sb || !WA.carregado || !WA.contas.length || foraDoAcesso()) return '';
  const tela = WA.config ? 'config' : WA.cad ? 'cad' : WA.nova ? 'nova' : WA.modo;
  const it = (id, attrs, svg, txt, badge) => `<a href="#conversas" class="${tela === id ? 'on' : ''}" ${attrs}><svg viewBox="0 0 24 24">${svg}</svg><span>${txt}</span>${badge ? `<b class="wa-bolha">${badge}</b>` : ''}</a>`;
  const naoLidas = WA.conversas.filter(c => c.status !== 'encerrada' && c.nao_lidas).length;
  const tar = WA.temTarefas ? WA.tarefas.filter(t => t.responsavel === eu()).length : 0;
  return [
    it('lista', 'data-act="wa-ver" data-v="lista"', '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-5A8 8 0 1 1 21 12z"/>', 'Conversas', naoLidas),
    WA.etapas.length ? it('funil', 'data-act="wa-ver" data-v="funil"', '<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="10" rx="1"/><rect x="17" y="4" width="4" height="13" rx="1"/>', 'Funil') : '',
    WA.temTarefas ? it('tarefas', 'data-act="wa-ver" data-v="tarefas"', '<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>', 'Tarefas', tar) : '',
    WA.temRecados ? it('recados', 'data-act="wa-ver" data-v="recados"', '<path d="M4 5h16v11H8l-4 4z"/>', 'Recados', recadosNaoLidos()) : '',
    it('rel', 'data-act="wa-ver" data-v="rel"', '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', 'Relatórios'),
    podeDisp() ? it('disp', 'data-act="wa-ver" data-v="disp"', '<path d="M3 11l18-7-7 18-2-8z"/>', 'Disparos') : '',
    it('cad', 'data-act="wa-cad"', '<path d="M4 6h10M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>', 'Ajustes do atendimento'),
    souMaster() ? it('config', 'data-act="wa-config"', '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>', 'Configurar WhatsApp') : '',
    it('nova', 'data-act="wa-nova"', '<path d="M12 5v14M5 12h14"/>', 'Nova conversa'),
  ].join('');
};
window.vConversas = function(){
  if(!window.sb) return `<div class="head"><div><h1>Conversas</h1><p>O WhatsApp aparece aqui quando o sistema estiver no servidor próprio, com login.</p></div></div>`;
  if(!WA.carregado){ carregar(); return `<div class="head"><div><h1>Conversas</h1><p>Carregando…</p></div></div>`; }
  if(!WA.contas.length) return souMaster()
    ? `${CSS}<div class="head"><div><h1>Conversas</h1><p>Cadastre o número de WhatsApp da empresa para começar.</p></div></div><div class="wa wa-so"><section class="wa-chat">${telaConfig()}</section></div>`
    : `<div class="head"><div><h1>Conversas</h1><p>Nenhum número de WhatsApp ligado a esta empresa ainda. Peça ao master para configurar.</p></div></div>`;
  if(foraDoAcesso()) return `<div class="head"><div><h1>Conversas</h1><p>Fora do seu horário de acesso ao atendimento. Fale com o gestor se precisar entrar agora.</p></div></div>`;
  if(WA.sug) requestAnimationFrame(desenharSug);
  requestAnimationFrame(carregarImgs);
  if(WA.contas.some(k => k.tipo === 'qr')) pedirFotos();
  const lista = listaFiltrada(); const naoLidas = WA.conversas.reduce((s,c) => s + (c.status!=='encerrada' ? c.nao_lidas : 0), 0);
  requestAnimationFrame(alturaWa);
  return `${CSS}<div class="wa-cab"><div class="head"><div><h1>Conversas</h1><p>${naoLidas ? `${naoLidas} ${naoLidas===1?'mensagem não lida':'mensagens não lidas'}` : 'Tudo lido'} · ${WA.contas.map(c => esc(c.numero_exibicao || c.nome)).join(', ')}</p></div>
    <div class="actions wa-acts">${WA.modo !== 'lista' ? `<button class="btn" data-act="wa-ver" data-v="lista">Ver conversas</button>` : ''}${WA.etapas.length && WA.modo !== 'funil' ? `<button class="btn" data-act="wa-ver" data-v="funil">Ver funil</button>` : ''}${WA.modo !== 'rel' ? `<button class="btn" data-act="wa-ver" data-v="rel">Relatórios</button>` : ''}${WA.modo !== 'disp' && podeDisp() ? `<button class="btn" data-act="wa-ver" data-v="disp">Disparos</button>` : ''}${WA.temTarefas && WA.modo !== 'tarefas' ? `<button class="btn" data-act="wa-ver" data-v="tarefas">Tarefas${WA.tarefas.filter(t => t.responsavel === eu()).length ? ` (${WA.tarefas.filter(t => t.responsavel === eu()).length})` : ''}</button>` : ''}${WA.temRecados && WA.modo !== 'recados' ? `<button class="btn" data-act="wa-ver" data-v="recados">Recados${recadosNaoLidos() ? ` <b class="wa-bolha">${recadosNaoLidos()}</b>` : ''}</button>` : ''}<button class="btn" data-act="wa-cad">Ajustes do atendimento</button>${souMaster() ? `<button class="btn" data-act="wa-config">Configurar WhatsApp</button>` : ''}<button class="btn pri" data-act="wa-nova">Nova conversa</button></div></div>
  <div class="wa-barra-eu">${WA.temCfg ? `<span class="wa-eu">${ponto(eu())}<select data-wa-status aria-label="Meu status">${[['online','Online'],['ausente','Ausente']].map(([k,t]) => `<option value="${k}"${WA.meuStatus===k?' selected':''}>${t}</option>`).join('')}</select></span>` : ''}
    <button class="btn ic${WA.som ? ' on' : ''}" data-act="wa-som" title="${WA.som ? 'Desligar' : 'Ligar'} som e aviso de mensagem nova">${WA.som ? '🔔' : '🔕'}</button>
    ${WA.equipe.length && WA.temCfg ? `<span class="wa-online">${WA.equipe.filter(p => statusDe(p.login) !== 'offline').map(p => `<span>${ponto(p.login)}${esc(p.nome.split(' ')[0])}</span>`).join('') || '<small>Ninguém online</small>'}</span>` : ''}</div></div>
  ${avisoSaude()}
  ${WA.modo === 'tarefas' && !WA.cad && !WA.config ? telaTarefas() : WA.modo === 'recados' && !WA.cad && !WA.config ? telaRecados() : WA.modo === 'disp' && !WA.cad && !WA.config ? telaDisp() : WA.modo === 'rel' && !WA.cad && !WA.config ? telaRel() : WA.modo === 'funil' && WA.etapas.length && !WA.cad && !WA.config ? telaFunil() : `<div class="wa">
    <aside class="wa-lista">
      ${filtroNum()}
      <input type="search" placeholder="Buscar nome ou telefone" value="${esc(WA.q)}" data-wa-q aria-label="Buscar conversa">
      <div class="wa-filtros">${filtros.filter(f => f[0] !== 'potenciais' || souMaster()).map(([k,t]) => `<button class="${WA.filtro===k?'on':''}" data-act="wa-filtro" data-v="${k}">${t}</button>`).join('')}</div>
      ${WA.etiquetas.length ? `<select class="wa-ftag" data-wa-ftag aria-label="Filtrar por etiqueta"><option value="">Todas as etiquetas</option>${WA.etiquetas.map(e => `<option${e.nome===WA.fTag?' selected':''}>${esc(e.nome)}</option>`).join('')}</select>` : ''}
      ${WA.deps.length ? `<select class="wa-ftag" data-wa-fdep aria-label="Filtrar por departamento"><option value="">Todos os departamentos</option>${WA.deps.map(d => `<option value="${d.id}"${d.id===WA.fDep?' selected':''}>${esc(d.nome)}</option>`).join('')}</select>` : ''}
      ${WA.equipe.length ? `<select class="wa-ftag" data-wa-fatend aria-label="Filtrar por atendente">${optsAtend()}</select>` : ''}
      ${abasConv(false)}
      <div class="wa-itens">${lista.length ? lista.map(itemLista).join('') : `<p class="wa-vazio">Nenhuma conversa aqui.</p>`}</div>
    </aside>
    <section class="wa-chat${!WA.config && !WA.cad && (WA.nova ? ehQrConta(WA.nova.conta_id) : chatQr()) ? ' qr' : ''}">${WA.config ? telaConfig() : WA.cad ? telaCad() : WA.nova ? telaNova() : WA.sel ? telaChat() : telaPainel()}</section>
  </div>`}`;
};

/* ---------- funil (Kanban) ---------- */
const dinheiro = v => v == null || v === '' ? '' : Number(v).toLocaleString('pt-BR', {style:'currency', currency:'BRL', maximumFractionDigits:0});
const etapaDe = c => WA.etapas.find(e => e.id === c.etapa_id) || WA.etapas[0];
const diasNa = c => { const d = Math.floor((Date.now() - new Date(c.etapa_desde || c.criado_em).getTime()) / 864e5); return !isFinite(d) ? '—' : d < 1 ? 'hoje' : d + 'd'; };
const ORD_FUNIL = [['msg','última mensagem'],['criacao','mais novos'],['valor','maior valor'],['tempo','mais tempo parado']];
const ordenarFunil = (a, b) => { const o = WA.ordFunil || 'msg';
  if(o === 'criacao') return (b.criado_em||'').localeCompare(a.criado_em||'');
  if(o === 'valor') return (Number(b.valor_estimado)||0) - (Number(a.valor_estimado)||0);
  if(o === 'tempo') return (a.etapa_desde || a.criado_em || '').localeCompare(b.etapa_desde || b.criado_em || '');
  return (b.ultima_msg_em||'').localeCompare(a.ultima_msg_em||''); };
function telaFunil(){
  const tipoEt = Object.fromEntries(WA.etapas.map(e => [e.id, e.tipo]));
  const cards = listaFiltrada(true);
  const porEtapa = Object.fromEntries(WA.etapas.map(e => [e.id, []]));
  cards.forEach(c => { const e = etapaDe(c); if(e) porEtapa[e.id].push(c); });
  return `<div class="wa-funil-filtros">
      ${filtroNum()}
      <input type="search" placeholder="Buscar nome ou telefone" value="${esc(WA.q)}" data-wa-q aria-label="Buscar conversa">
      <div class="wa-filtros">${filtros.filter(f => f[0] !== 'encerradas' && (f[0] !== 'potenciais' || souMaster())).map(([k,t]) => `<button class="${WA.filtro===k?'on':''}" data-act="wa-filtro" data-v="${k}">${t}</button>`).join('')}</div>
      ${WA.etiquetas.length ? `<select class="wa-ftag" data-wa-ftag aria-label="Filtrar por etiqueta"><option value="">Todas as etiquetas</option>${WA.etiquetas.map(e => `<option${e.nome===WA.fTag?' selected':''}>${esc(e.nome)}</option>`).join('')}</select>` : ''}
      ${WA.deps.length ? `<select class="wa-ftag" data-wa-fdep aria-label="Filtrar por departamento"><option value="">Todos os departamentos</option>${WA.deps.map(d => `<option value="${d.id}"${d.id===WA.fDep?' selected':''}>${esc(d.nome)}</option>`).join('')}</select>` : ''}
      ${WA.equipe.length ? `<select class="wa-ftag" data-wa-fatend aria-label="Filtrar por atendente">${optsAtend()}</select>` : ''}
      ${abasConv(true)}
      <select class="wa-ftag" data-wa-ordf aria-label="Ordenar cartões">${ORD_FUNIL.map(([k,t]) => `<option value="${k}"${(WA.ordFunil||'msg')===k?' selected':''}>Ordenar: ${t}</option>`).join('')}</select>
      <small class="wa-nota">Arraste o cartão para mudar de etapa. Clique para abrir a conversa numa janela.</small></div>
  <div class="wa-quadro">${WA.etapas.map(e => { const cs = porEtapa[e.id].sort(ordenarFunil);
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
    <section class="wa-chat${chatQr()?' qr':''}">${telaChat()}</section></div></div>`;
}
const iniciais = n => String(n||'?').trim().split(/\s+/).filter(Boolean).slice(0,2).map(x => x[0]).join('').toUpperCase() || '?';
const dataCurta = iso => iso ? new Date(iso).toLocaleDateString('pt-BR', {day:'2-digit', month:'2-digit', year:'2-digit'}) : '';
const cartao = c => `<article class="wa-card${ehQrConta(c.conta_id)?' qr':''}" draggable="true" data-card="${c.id}" data-act="wa-card" data-id="${c.id}" tabindex="0">
  ${(c.etiquetas||[]).length ? `<div class="wa-tgs">${c.etiquetas.slice(0,4).map(n => chip(n)).join('')}${c.etiquetas.length > 4 ? `<span class="wa-tg mais">+${c.etiquetas.length-4}</span>` : ''}</div>` : ''}
  <b>${fixada(c) ? '<span title="Fixada">📌</span> ' : ''}${esc(nomeConv(c))}</b>${chipNum(c.conta_id)}
  <div class="ctt"><span class="av">${avatar(c, iniciais(nomeConv(c)))}</span><span><small>${c.atendente ? esc(nomeLogin(c.atendente)) : 'Sem atendente'}</small><small>${fone(c.wa_id)}</small></span></div>
  <div class="rod">${c.criado_em ? `<span title="Entrou em ${dataCurta(c.criado_em)}">📅 ${dataCurta(c.criado_em)}</span>` : ''}<span title="Tempo parado nesta etapa">⏱ ${diasNa(c)}</span>${c.valor_estimado ? `<span class="v">${dinheiro(c.valor_estimado)}</span>` : ''}
    <span class="dir">${c.nao_lidas ? `<i title="Mensagens não lidas">${c.nao_lidas}</i>` : ''}${c.qualificacao ? `<span class="q ${c.qualificacao}" title="Qualificação: ${c.qualificacao === 'qualificado' ? 'qualificado' : 'desqualificado'}">${c.qualificacao === 'qualificado' ? '✓' : '✕'}</span>` : `<span class="q" title="Qualificação: aguardando">○</span>`}<span class="ver" title="Ver conversa">💬</span></span></div></article>`;

function barraFunil(c){
  if(!WA.etapas.length) return '';
  const e = etapaDe(c);
  return `<div class="wa-funilbar"><label>Etapa<select data-wa-etapa>${WA.etapas.map(x => `<option value="${x.id}"${x.id===(e&&e.id)?' selected':''}>${esc(x.nome)}</option>`).join('')}</select></label>
    <label>Valor estimado<input data-wa-valor inputmode="decimal" placeholder="R$ 0" value="${c.valor_estimado != null ? esc(Number(c.valor_estimado).toLocaleString('pt-BR')) : ''}"></label>
    ${'valor_recorrente' in c ? `<label>Valor recorrente<input data-wa-vrec inputmode="decimal" placeholder="R$ 0/mês" value="${c.valor_recorrente != null ? esc(Number(c.valor_recorrente).toLocaleString('pt-BR')) : ''}"></label>` : ''}
    <label>Qualificação<select data-wa-qualif><option value="">—</option><option value="qualificado"${c.qualificacao==='qualificado'?' selected':''}>Qualificado</option><option value="desqualificado"${c.qualificacao==='desqualificado'?' selected':''}>Desqualificado</option></select></label>
    <small>há ${diasNa(c).replace('hoje','menos de 1 dia')} nesta etapa</small></div>`;
}

const itemLista = c => `<button class="wa-item${c.id===WA.sel?' sel':''}${ehQrConta(c.conta_id)?' qr':''}" data-act="wa-abrir" data-id="${c.id}">
  <span class="av">${avatar(c, nomeConv(c).trim().charAt(0).toUpperCase() || '?')}</span>
  <span class="tx"><b>${fixada(c) ? '<span title="Fixada">📌</span> ' : ''}${esc(nomeConv(c))}${(r => r ? ` <span class="wa-rt${vencido(r)?' venc':''}" title="Retorno ${quando(r.quando)}">⏰ ${hora(r.quando)}</span>` : '')(retornosDe(c.id)[0])}${progDe(c.id).some(p => p.status === 'falhou') ? ' <span class="wa-rt venc" title="Mensagem programada não enviada">🕓!</span>' : progDe(c.id).length ? ' <span class="wa-rt" title="Mensagem programada">🕓</span>' : ''}</b><small>${esc(c.ultima_msg_texto || '')}</small>${chipNum(c.conta_id) ? `<small class="wa-dep-l">${chipNum(c.conta_id)}</small>` : ''}${depDe(c) || c.origem ? `<small class="wa-dep-l">${depDe(c) ? `<i style="background:${esc(depDe(c).cor)}"></i>${esc(depDe(c).nome)}` : ''}${c.origem ? ' 📣 anúncio' : ''}</small>` : ''}${(c.etiquetas||[]).length ? `<span class="wa-tgs">${c.etiquetas.slice(0,3).map(n => chip(n)).join('')}${c.etiquetas.length > 3 ? `<span class="wa-tg mais">+${c.etiquetas.length-3}</span>` : ''}</span>` : ''}</span>
  <span class="mt"><small${esperando(c) ? ' class="esp" title="Cliente esperando resposta"' : ''}>${hora(c.ultima_msg_em)}</small>${c.nao_lidas ? `<i>${c.nao_lidas}</i>` : c.atendente ? `<em title="${esc(c.atendente)}">${esc(c.atendente.split('@')[0])}</em>` : ''}</span></button>`;

const chatQr = () => { const c = WA.sel && WA.conversas.find(x => x.id === WA.sel); return !!c && ehQrConta(c.conta_id); };
function telaChat(){
  const c = WA.conversas.find(x => x.id === WA.sel); if(!c) return '';
  const msgs = WA.msgs[c.id]; const cli = c.cliente_id && st().clientes && st().clientes[c.cliente_id];
  const props = Object.values(st().propostas || {}).filter(p => c.cliente_id && p.clienteId === c.cliente_id);
  const aberta = janelaAberta(c);
  return `<header class="wa-topo">
      <div class="wa-topo-q">${fotoDe(c) && fotoDe(c).url ? `<span class="wa-topo-av">${avatar(c, iniciais(nomeConv(c)))}</span>` : ''}<div><b>${esc(nomeConv(c))}</b><small>${fone(c.wa_id)}${variosNumeros() ? ' · pelo número ' + esc(rotuloNum(c.conta_id)) : ''}${c.nome_contato && cli ? ' · no WhatsApp: ' + esc(c.nome_contato) : ''}${c.protocolo ? ' · Protocolo ' + esc(c.protocolo) : ''}</small></div></div>
      <div class="wa-acoes">
        <button class="btn ic${WA.busca[c.id] != null ? ' on' : ''}" data-act="wa-busca" title="Buscar nesta conversa" aria-label="Buscar nesta conversa">🔍</button>
        ${WA.deps.length ? `<select data-wa-dep aria-label="Departamento"><option value="">Sem departamento</option>${WA.deps.map(d => `<option value="${d.id}"${d.id===c.departamento_id?' selected':''}>${esc(d.nome)}</option>`).join('')}</select>` : ''}
        ${WA.temFila ? `<button class="btn ic${fixada(c)?' on':''}" data-act="wa-fixar" title="${fixada(c)?'Desafixar':'Fixar no topo da lista'}" aria-label="${fixada(c)?'Desafixar':'Fixar'}">📌</button>
        <button class="btn ic" data-act="wa-naolida" title="Marca como não lida e fecha a conversa">● Não lida</button>
        <button class="btn ic" data-act="wa-acao" data-v="retorno" title="Agendar retorno" aria-label="Agendar retorno">⏰</button>` : ''}
        ${cli ? `<button class="btn" data-act="wa-ver-cliente" data-id="${esc(cli.id)}">Ficha do cliente</button><button class="btn ic" data-act="wa-acao" data-v="dados" title="Editar nome, CPF, contato e anotações do cliente" aria-label="Editar dados do cliente">✏️ Dados</button><button class="btn ic" data-act="wa-acao" data-v="cliente" title="Trocar ou desligar o cliente" aria-label="Trocar cliente">🔗</button>`
              : `<button class="btn" data-act="wa-acao" data-v="cliente">Ligar a um cliente</button>`}
        ${typeof window.abrirSimuladorConsignado === 'function' ? `<button class="btn" data-act="wa-simular" title="Simular INSS/SIAPE com os últimos documentos que o cliente mandou">🧮 Simular</button>` : ''}
        ${props.length ? `<select data-wa-prop aria-label="Proposta"><option value="">Proposta…</option>${props.map(p => `<option value="${esc(p.id)}"${p.id===c.proposta_id?' selected':''}>${esc((p.numero||p.id) + ' · ' + (p.banco||'') + ' · ' + (p.status||''))}</option>`).join('')}</select>` : ''}
        ${c.atendente === eu() ? '' : `<button class="btn" data-act="wa-assumir">${c.atendente ? 'Transferir para mim' : 'Assumir'}</button>`}
        ${WA.equipe.length ? `<button class="btn" data-act="wa-acao" data-v="transferir">Transferir</button>` : ''}${WA.equipe.length && 'participantes' in c ? `<button class="btn" data-act="wa-acao" data-v="participantes" title="Adicionar colega para ver e responder esta conversa">👥${(c.participantes||[]).length ? ' ' + c.participantes.length : ''}</button>` : ''}
        ${'bloqueado_em' in c && !c.bloqueado_em ? `<button class="btn ic" data-act="wa-acao" data-v="bloquear" title="Bloquear contato" aria-label="Bloquear contato">🚫</button>` : ''}
        ${c.bloqueado_em ? '' : c.status === 'encerrada' ? `<button class="btn" data-act="wa-status" data-v="aberta">Reabrir</button>` : (WA.motivos.length ? `<button class="btn" data-act="wa-acao" data-v="encerrar">Encerrar</button>` : `<button class="btn" data-act="wa-status" data-v="encerrada">Encerrar</button>`)}
      </div></header>
    ${c.bloqueado_em ? `<div class="wa-faixa ruim wa-faixa-rt"><span>🚫 Contato bloqueado por ${esc(nomeLogin(c.bloqueado_por))} em ${quando(c.bloqueado_em)}: <b>${esc(c.bloqueio_motivo || '')}</b></span><span><button class="lnk" data-act="wa-desbloquear">Desbloquear</button></span></div>` : ''}
    ${c.origem ? `<div class="wa-faixa cinza">📣 Veio de anúncio${c.origem.headline ? ': <b>' + esc(c.origem.headline) + '</b>' : ''}${c.origem.source_url ? ` · <a href="${esc(c.origem.source_url)}" target="_blank" rel="noopener">ver anúncio</a>` : ''}</div>` : ''}
    ${barraEtiquetas(c)}
    ${barraFunil(c)}
    ${proximasAtividades(c, cli)}
    ${WA.busca[c.id] != null ? `<div class="wa-buscabar"><input type="search" data-wa-busca value="${esc(WA.busca[c.id])}" placeholder="Buscar palavras nesta conversa"><small>${WA.busca[c.id].trim().length > 1 ? (WA.msgs[c.id]||[]).filter(m => achou(m, WA.busca[c.id])).length + ' encontradas' : ''}</small><button class="lnk" data-act="wa-busca">Fechar</button></div>` : ''}
    ${retornosDe(c.id).map(r => `<div class="wa-faixa ${vencido(r)?'ruim':'cinza'} wa-faixa-rt"><span>⏰ Retorno ${vencido(r)?'vencido desde':'em'} <b>${quando(r.quando)}</b> para ${esc(nomeLogin(r.dono))}${r.texto ? ': ' + esc(r.texto) : ''}</span>
      <span><button class="lnk" data-act="wa-rt-feito" data-id="${r.id}">Feito</button> · <button class="lnk" data-act="wa-rt-apagar" data-id="${r.id}">Apagar</button></span></div>`).join('')}
    ${c.optout_em ? `<div class="wa-faixa ruim">O cliente pediu para não receber mensagens em ${new Date(c.optout_em).toLocaleDateString('pt-BR')}. Envio bloqueado. <button class="lnk" data-act="wa-optin">Cliente pediu para voltar</button></div>` : ''}
    ${c.status === 'encerrada' && c.motivo_encerramento ? `<div class="wa-faixa cinza">Encerrada${c.encerrada_em ? ' em ' + new Date(c.encerrada_em).toLocaleDateString('pt-BR') : ''}${c.encerrada_por ? ' por ' + esc(c.encerrada_por.split('@')[0]) : ''}. Motivo: <b>${esc(c.motivo_encerramento)}</b></div>` : ''}
    ${progDe(c.id).map(faixaProg).join('')}
    <div class="wa-msgs">${!msgs ? '<p class="wa-vazio">Carregando…</p>' : linhaDoTempo(c.id) || '<p class="wa-vazio">Sem mensagens.</p>'}</div>
    <footer class="wa-rodape">${WA.acao ? painelAcao(c) : `${c.optout_em || c.bloqueado_em ? '' : aberta ? `
      <div class="wa-janela">Janela de conversa aberta por mais ${restaJanela(c)}</div>
      ${WA.resp[c.id] ? `<div class="wa-anexo wa-citando">↩ Respondendo a: <b>${esc(resumoMsg(WA.resp[c.id]))}</b><button class="lnk" data-act="wa-resp-tirar">Tirar</button></div>` : ''}
      ${painelEmoji()}
      ${WA.grav && WA.grav.conversa === c.id ? `<div class="wa-anexo wa-grav"><span class="rec">●</span> Gravando <b data-wa-rec-t>${fmtSeg(WA.grav.seg)}</b><button class="btn" data-act="wa-grav-cancelar">Cancelar</button><button class="btn pri" data-act="wa-grav-enviar">Parar e enviar</button></div>` : ''}
      ${barraSeq(c.id)}
      ${WA.subindo ? '<div class="wa-anexo">Enviando arquivo…</div>' : WA.anexo[c.id] ? `<div class="wa-anexo">${iconeArq(WA.anexo[c.id].mime)} <b>${esc(WA.anexo[c.id].nome)}</b> <small>${tamanhoArq(WA.anexo[c.id].tamanho)}${tipoMeta(WA.anexo[c.id].mime) === 'audio' ? ' · áudio vai sem legenda' : ' · o texto abaixo vai como legenda'}</small><button class="lnk" data-act="wa-anexo-rm" aria-label="Tirar anexo">Tirar</button></div>` : ''}
      <div class="wa-digitar"><div class="wa-sug" role="listbox" hidden></div>
      ${WA.temArq ? `<label class="btn wa-raio" title="Anexar foto, PDF, áudio ou vídeo" aria-label="Anexar arquivo">📎<input type="file" data-wa-file hidden></label><input type="file" accept="audio/*" capture data-wa-file data-wa-file-audio hidden>${podeGravar() ? `<button class="btn wa-raio" data-act="wa-gravar" title="Gravar áudio" aria-label="Gravar áudio">🎤</button>` : ''}` : ''}
      <button class="btn wa-raio" data-act="wa-rapidas" title="Mensagens rápidas (ou digite / na mensagem)" aria-label="Mensagens rápidas">/</button>
      <button class="btn wa-raio${assinaturaLigada() ? ' on' : ''}" data-act="wa-acao" data-v="assinatura" title="${assinaturaLigada() ? 'Assinatura ligada: vai *' + esc(nomeAssinatura()) + ':* antes do texto. Clique para mudar' : 'Assinatura desligada. Clique para ligar ou mudar o nome'}" aria-label="Assinatura das mensagens">✍</button>
      <button class="btn wa-raio wa-bt-emoji${WA.emoji ? ' on' : ''}" data-act="wa-emoji" title="${WA.temFig ? 'Emojis e figurinhas' : 'Emojis'}" aria-label="${WA.temFig ? 'Emojis e figurinhas' : 'Emojis'}"><svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 3.6 17.25L21 14.85A9 9 0 0 0 12 3z"/><path d="M15.6 20.25V17.4a2.55 2.55 0 0 1 2.55-2.55H21"/><path d="M8.2 13.6c.9 1.3 2.2 2 3.8 2"/><circle cx="9" cy="9.6" r="1"/><circle cx="15" cy="9.6" r="1"/></svg></button>
      ${WA.temCfg ? `<button class="btn wa-raio" data-act="wa-acao" data-v="contato" title="Enviar contato" aria-label="Enviar contato">👤</button><button class="btn wa-raio" data-act="wa-acao" data-v="botoes" title="Mensagem com botões" aria-label="Mensagem com botões">☰</button>` : ''}
      <button class="btn wa-raio" data-act="wa-ia-sugerir" title="Sugerir resposta com IA (você revisa antes de enviar)" aria-label="Sugerir resposta com IA"${WA.ia.sugerindo ? ' disabled' : ''}>${WA.ia.sugerindo ? '…' : '✨'}</button>
      <textarea rows="2" placeholder="Escreva a mensagem. Digite / para mensagens rápidas. Enter envia, Shift+Enter quebra linha" data-wa-txt>${esc(WA.rascunho[c.id]||'')}</textarea>
      <button class="btn pri" data-act="wa-enviar"${WA.enviando?' disabled':''}>Enviar</button></div>` : `
      <div class="wa-faixa">Passaram 24h desde a última mensagem do cliente. Pela regra da Meta, só dá para retomar com um modelo aprovado.</div>
      ${formModelo(c.conta_id)}`}
      <div class="wa-lnks"><button class="lnk wa-lnk-nota" data-act="wa-acao" data-v="nota">📝 Nota interna (o cliente não vê)</button><button class="lnk wa-lnk-nota" data-act="wa-ia-resumo">✨ Resumo da conversa</button><button class="lnk wa-lnk-nota" data-act="wa-acao" data-v="copiloto">✨ Copiloto</button>${WA.temTarefas ? `<button class="lnk wa-lnk-nota" data-act="wa-acao" data-v="cartao">📋 Tarefas, produtos e histórico${tarefasDe(c.id).length ? ` (${tarefasDe(c.id).length})` : ''}</button>` : ''}${WA.temProg && !c.optout_em ? `<button class="lnk wa-lnk-nota" data-act="wa-acao" data-v="programar">🕓 Programar mensagem</button>` : ''}</div>`}</footer>`;
}

/* ---------- notas internas, transferir e encerrar ---------- */
const semAcento = t => String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const achou = (m, q) => { q = semAcento(q).trim(); return q.length > 1 && semAcento(textoMsg(m) + ' ' + ((m.midia||{}).nome||'') + ' ' + ((m.midia||{}).transcricao||'')).includes(q); };
function linhaDoTempo(id){
  const q = WA.busca[id], rs = reacoesDe(id);
  const ms = (WA.msgs[id]||[]).filter(m => m.tipo !== 'reaction').filter(m => !q || q.trim().length < 2 || achou(m, q));
  const itens = ms.map(m => ({ t:m.criado_em, h:balao(m, rs, id) }))
    .concat(q && q.trim().length > 1 ? [] : (WA.notas[id]||[]).map(n => ({ t:n.criado_em, h:balaoNota(n) })));
  return itens.sort((a,b) => (a.t||'').localeCompare(b.t||'')).map(x => x.h).join('');
}
const quando = iso => new Date(iso).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
const nomeLogin = l => { const p = WA.equipe.find(x => x.login === l); return p ? p.nome : (l||'').split('@')[0]; };
const balaoNota = n => n.tipo === 'evento'
  ? `<div class="wa-evento">${esc(n.texto)} · ${esc(nomeLogin(n.autor))} · ${quando(n.criado_em)}</div>`
  : `<div class="wa-b nota"><small class="tag">📝 Nota interna de ${esc(nomeLogin(n.autor))}</small><p>${esc(n.texto).replace(/\n/g,'<br>')}</p><small class="h">${quando(n.criado_em)}</small></div>`;
function painelAcao(c){
  const f = WA.form;
  if(WA.acao === 'assinatura') return `<div class="wa-painel"><b>Assinatura das mensagens</b><small>Com a assinatura ligada, o cliente vê o nome antes do texto, assim: <b>*${esc(f.nome != null ? (f.nome.trim() || nomeLogin(eu())) : nomeAssinatura())}:*</b></small>
    <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" data-wa-assin-on${(f.on != null ? f.on : assinaturaLigada()) ? ' checked' : ''}> Assinar as minhas mensagens</label>
    <label>Nome que o cliente vê<input data-wa-assin-nome value="${esc(f.nome != null ? f.nome : nomeAssinatura())}" placeholder="${esc(nomeLogin(eu()))}" maxlength="40"></label>
    <small>Vale para você, neste aparelho. O master também pode definir a assinatura de cada pessoa em Empresa › Usuários.</small>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-assin-salvar">Salvar</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
  if(WA.acao === 'nota') return `<div class="wa-painel nota"><b>Nota interna</b><small>Só a equipe vê. Não vai para o WhatsApp.</small>
    <textarea rows="3" data-wa-nota placeholder="Ex.: cliente pediu retorno amanhã às 10h">${esc(WA.notaTxt[c.id]||'')}</textarea>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-salvar-nota">Salvar nota</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
  if(WA.acao === 'transferir') return `<div class="wa-painel"><b>Transferir conversa</b>
    <label>Para<select data-wa-f="para"><option value="">Fila (sem atendente)</option>${WA.equipe.filter(p => p.login !== c.atendente).map(p => `<option value="${esc(p.login)}"${f.para===p.login?' selected':''}>${esc(p.nome)}${p.login===eu()?' (eu)':''}</option>`).join('')}</select></label>
    <label>Recado para o colega (opcional)<input data-wa-f="obs" value="${esc(f.obs||'')}" placeholder="Ex.: já mandou o contracheque, falta o extrato"></label>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-transferir">Transferir</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
  if(WA.acao === 'participantes'){ const ps = c.participantes || [];
    return `<div class="wa-painel"><b>Participantes</b><small>Quem for adicionado vê a conversa, as mensagens e as notas, e pode responder. A atendente responsável continua sendo ${esc(c.atendente ? nomeLogin(c.atendente) : 'ninguém (fila)')}.</small>
    ${ps.length ? ps.map(l => `<div class="wa-qrlin"><span>${ponto(l)}${esc(nomeLogin(l))}</span><span class="wa-acoes"><button class="lnk" data-act="wa-part" data-l="${esc(l)}" data-on="">Tirar</button></span></div>`).join('') : '<small>Ninguém adicionado ainda.</small>'}
    <label>Adicionar<select data-wa-f="part"><option value="">Escolha um colega…</option>${WA.equipe.filter(p => p.login !== c.atendente && !ps.includes(p.login)).map(p => `<option value="${esc(p.login)}"${f.part===p.login?' selected':''}>${esc(p.nome)}${p.login===eu()?' (eu)':''}</option>`).join('')}</select></label>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-part" data-on="1">Adicionar</button><button class="btn" data-act="wa-acao" data-v="">Fechar</button></div></div>`; }
  if(WA.acao === 'encerrar') return `<div class="wa-painel"><b>Encerrar conversa</b>
    <label>Motivo<select data-wa-f="motivo"><option value="">Escolha…</option>${WA.motivos.map(m => `<option${f.motivo===m.nome?' selected':''}>${esc(m.nome)}</option>`).join('')}</select></label>
    <label>Observação (opcional)<input data-wa-f="obs" value="${esc(f.obs||'')}" placeholder="Ex.: pedir extrato atualizado em março"></label>
    ${c.cliente_id && st().clientes && st().clientes[c.cliente_id] && typeof gravar === 'function' ? blocoAtendCrm(c) : ''}
    ${janelaAberta(c) && !c.optout_em ? `<label class="wa-chk"><input type="checkbox" data-wa-aval${f.aval !== false ? ' checked' : ''}> Pedir nota de 0 a 10 ao cliente</label><small>Vai a mensagem: "${esc(preencher(TEXTO_AVAL))}"</small>` : ''}
    <div class="wa-acoes"><button class="btn pri" data-act="wa-encerrar">Encerrar</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
  if(WA.acao === 'programar') return painelProgramar(c);
  if(WA.acao === 'contato') return painelContato(c);
  if(WA.acao === 'botoes') return painelBotoes();
  if(WA.acao === 'encaminhar') return painelEncaminhar();
  if(WA.acao === 'bloquear') return painelBloquear(c);
  if(WA.acao === 'cliente') return painelCliente(c);
  if(WA.acao === 'dados') return painelDados(c);
  if(WA.acao === 'figurinhas') return painelFigurinhas();
  if(WA.acao === 'copiloto') return painelCopiloto();
  if(WA.acao === 'cartao') return painelCartao(c);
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
  const tps = WA.templates.filter(t => t.ativo !== false && (!t.conta_id || t.conta_id === c.conta_id));
  const t = tps.find(x => x.id === f.ptpl) || tps[0]; const n = t ? ((t.corpo||'').match(/\{\{\d+\}\}/g) || []).length : 0;
  const fecha = c.ultima_entrada_em ? new Date(new Date(c.ultima_entrada_em).getTime() + 24*3600e3) : null;
  const q = new Date(f.quando); const foraJanela = f.ptipo === 'text' && (!fecha || q > fecha);
  return `<div class="wa-painel"><b>Programar mensagem</b><small>Sai sozinha na data e hora escolhidas, em nome de quem programou.</small>
    <label>Quando<input type="datetime-local" data-wa-f="quando" data-wa-redraw value="${esc(f.quando)}"></label>
    <label>Tipo<select data-wa-f="ptipo"><option value="text"${f.ptipo==='text'?' selected':''}>Texto livre</option>${tps.length ? `<option value="template"${f.ptipo==='template'?' selected':''}>Modelo aprovado</option>` : ''}</select></label>
    ${f.ptipo === 'template' && t ? `<label>Modelo<select data-wa-f="ptpl">${tps.map(x => `<option value="${x.id}"${x.id===t.id?' selected':''}>${esc(x.descricao || x.nome)}</option>`).join('')}</select></label>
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
  const par = { p_de:de.toISOString(), p_ate:ate.toISOString() };
  const [r, x] = await Promise.all([sb.rpc('wa_relatorio', par), sb.rpc('wa_relatorio_extra', par)]);
  WA.rel.extra = x.error ? null : x.data;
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
      ${r.per === 'outro' ? `<input type="date" data-wa-rel="de" value="${esc(r.de)}" aria-label="De"><input type="date" data-wa-rel="ate" value="${esc(r.ate)}" aria-label="Até"><button class="btn pri" data-act="wa-rel-ir">Ver</button>` : ''}${d ? `<button class="btn" data-act="wa-rel-excel" title="Baixa os números do período numa planilha">Baixar para Excel</button>` : ''}</div>
    ${r.carregando ? '<p class="wa-vazio">Calculando…</p>' : r.erro ? `<p class="wa-vazio">${esc(r.erro)}</p>` : !d ? '' : `
    ${d.todos ? '' : '<p class="wa-nota">Você está vendo só os seus números. Quem edita o atendimento vê a equipe toda.</p>'}
    <div class="wa-nums">${num(d.novas, 'conversas novas')}${num(d.recebidas, 'mensagens recebidas')}${num(d.enviadas, 'mensagens enviadas')}${num(tempo(d.mediana_seg), 'tempo típico de resposta', 'Metade das respostas saiu mais rápido que isso (mediana).')}${num(d.sem_resposta, 'clientes sem resposta', 'O cliente escreveu e ninguém respondeu ainda.')}${num(media == null ? '—' : media.toFixed(1).replace('.', ','), nn ? `nota média (${nn} ${nn === 1 ? 'avaliação' : 'avaliações'})` : 'nota média')}</div>
    <h4>Por atendente</h4>
    ${d.atendentes.length ? `<div class="wa-tabwrap"><table class="wa-tab"><thead><tr><th>Atendente</th><th>Conversas</th><th>Mensagens enviadas</th><th>Tempo típico de resposta</th><th>Encerradas</th><th>Nota média</th></tr></thead><tbody>
      ${d.atendentes.map(a => `<tr><td>${esc(nomeLogin(a.login))}</td><td>${a.conversas}</td><td>${a.enviadas}</td><td>${tempo(a.mediana_seg)}${a.respondidas ? ` <small>(${a.respondidas})</small>` : ''}</td><td>${a.encerradas || ''}</td><td>${a.nota_media != null ? String(a.nota_media).replace('.', ',') + ` <small>(${a.notas})</small>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="wa-nota">Nenhum atendimento no período.</p>'}
    <div class="wa-rel-cols">
      <div><h4>Motivos de encerramento</h4>${d.motivos.length ? barras(d.motivos, x => x.motivo, () => 'var(--accent,#0B7F66)') : '<p class="wa-nota">Nenhuma conversa encerrada no período.</p>'}</div>
      <div><h4>Entraram em cada etapa do funil</h4>${d.etapas.length ? barras(d.etapas, x => x.etapa, x => x.cor) : '<p class="wa-nota">Nenhuma mudança de etapa no período.</p>'}</div>
      <div><h4>Avaliações (0 a 10)</h4>${nn ? `<p class="wa-nota">${Math.round(prom/nn*100)}% deram 9 ou 10 · ${Math.round(detr/nn*100)}% deram 6 ou menos</p>${barras(notas.slice().reverse(), x => 'Nota ' + x.nota, x => x.nota >= 9 ? '#16a34a' : x.nota >= 7 ? '#eab308' : '#dc2626')}` : '<p class="wa-nota">Nenhuma avaliação no período. Ao encerrar uma conversa, marque "Pedir nota de 0 a 10".</p>'}</div>
    </div>
    ${relExtra(r.extra)}`}</div>`;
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
      ${linhas.map(([l,p]) => `<tr><td><button class="lnk" data-act="wa-fatend" data-v="${esc(l || '-')}" title="Ver só as conversas ${l ? 'de ' + esc(nomeLogin(l)) : 'sem atendente'}">${l ? ponto(l) + ' ' + esc(nomeLogin(l)) : '<i>Sem atendente</i>'}</button></td><td>${p.ab}</td><td>${p.nl || ''}</td><td${p.esp ? ' class="esp"' : ''}>${p.esp || ''}</td><td>${p.enc || ''}</td></tr>`).join('')}</tbody></table>` : '<p class="wa-vazio">Nenhuma conversa aberta.</p>'}
    <h4>Retornos para hoje${rts.some(vencido) ? ' e atrasados' : ''}</h4>
    ${rts.length ? `<ul class="wa-rts">${rts.map(r => { const c = WA.conversas.find(x => x.id === r.conversa_id);
      return `<li class="${vencido(r)?'venc':''}"><button class="lnk" data-act="wa-abrir" data-id="${r.conversa_id}">${esc(c ? nomeConv(c) : 'Conversa')}</button> <small>${quando(r.quando)} · ${esc(nomeLogin(r.dono))}${r.texto ? ' · ' + esc(r.texto) : ''}</small></li>`; }).join('')}</ul>` : '<p class="wa-nota">Nenhum retorno para hoje.</p>'}
    <p class="wa-nota">Escolha uma conversa à esquerda para abrir. Clique no nome de um atendente para ver só as conversas dele. Na conversa, Esc fecha e volta para este painel.</p></div>`;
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
const tipoMeta = mime => { mime = (mime||'').toLowerCase(); return mime === 'image/webp' ? 'sticker' : /^image\/(jpeg|png)$/.test(mime) ? 'image' : /^video\/(mp4|3gpp)$/.test(mime) ? 'video' : /^audio\/(aac|mp4|mpeg|amr|ogg|x-m4a|mp3)$/.test(mime) ? 'audio' : 'document'; };
const LIMITE = { image:5, video:16, audio:16, document:50, sticker:0.5 };
const iconeArq = mime => ({ image:'🖼️', video:'🎬', audio:'🎵', document:'📄', sticker:'😀' })[tipoMeta(mime)];
const tamanhoArq = b => !b ? '' : b < 1048576 ? Math.max(1, Math.round(b/1024)) + ' KB' : (b/1048576).toFixed(1).replace('.', ',') + ' MB';
const nomeSeguro = n => String(n).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^\w.\-]+/g,'_').slice(-80);
const NORMAL = { 'audio/x-m4a':'audio/mp4', 'audio/m4a':'audio/mp4', 'audio/mp3':'audio/mpeg', 'audio/opus':'audio/ogg', 'audio/x-aac':'audio/aac' };
const mimeDe = f => NORMAL[(f.type||'').toLowerCase()] || f.type || ({ pdf:'application/pdf', jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', mp4:'video/mp4', mp3:'audio/mpeg', ogg:'audio/ogg', m4a:'audio/mp4', opus:'audio/ogg' })[(f.name.split('.').pop()||'').toLowerCase()] || 'application/octet-stream';
async function subirArquivo(f, pasta){
  const mime = mimeDe(f), t = tipoMeta(mime), emp = pasta === 'biblioteca' ? (WA.contas[0]||{}).empresa_id : (WA.conversas.find(x => x.id === WA.sel)||{}).empresa_id;
  if(f.size > LIMITE[t] * 1048576) { aviso(`${f.name}: grande demais. Limite da Meta para ${({image:'foto',video:'vídeo',audio:'áudio',document:'documento',sticker:'figurinha'})[t]}: ${LIMITE[t]} MB.`, true); return null; }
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
  if(WA.vel && WA.vel !== 1) document.querySelectorAll('.wa-b audio').forEach(a => { a.playbackRate = WA.vel; });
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
const autorMsg = m => m.enviado_por === 'robo' ? '🤖 Robô' : m.enviado_por === 'sistema' ? '⚙️ Automática' : m.enviado_por ? nomeLogin(m.enviado_por) : '';
// Formatação do WhatsApp: *negrito*, _itálico_, ~riscado~
const fmtZap = h => h.replace(/(^|[\s>])\*([^*\n<]+)\*(?=$|[\s<.,!?:;])/g, '$1<b>$2</b>').replace(/(^|[\s>])_([^_\n<]+)_(?=$|[\s<.,!?:;])/g, '$1<i>$2</i>').replace(/(^|[\s>])~([^~\n<]+)~(?=$|[\s<.,!?:;])/g, '$1<s>$2</s>');
const marca = (txt, q) => { const h = fmtZap(esc(txt).replace(/\n/g,'<br>')); if(!q || q.trim().length < 2) return h;
  const re = new RegExp('(' + q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'); return h.replace(re, '<mark>$1</mark>'); };
function extrasMsg(m){
  const d = m.midia || {};
  if(m.tipo === 'contacts' && d.contatos) return d.contatos.map(k => { const n = (k.name && (k.name.formatted_name || k.name.first_name)) || 'Contato', fs = (k.phones || []);
    return `<div class="wa-ctt"><b>👤 ${esc(n)}</b>${fs.map(f => `<small>${esc(f.phone || f.wa_id || '')}</small>`).join('')}${fs[0] && m.direcao === 'entrada' ? `<button class="btn" data-act="wa-ctt-iniciar" data-fone="${esc(fs[0].wa_id || fs[0].phone || '')}">Iniciar atendimento</button>` : ''}</div>`; }).join('');
  if(m.tipo === 'location' && d.latitude) return `<a class="wa-loc" href="https://maps.google.com/?q=${encodeURIComponent(d.latitude + ',' + d.longitude)}" target="_blank" rel="noopener">📍 Ver no mapa${d.name ? ': ' + esc(d.name) : ''}</a>`;
  if(m.tipo === 'interactive' && d.botoes) return `<div class="wa-bts">${d.botoes.map(b => `<span>${esc(b)}</span>`).join('')}</div>`;
  if(d.referral) return `<small class="tag">📣 Veio do anúncio${d.referral.headline ? ': ' + esc(d.referral.headline) : ''}</small>`;
  return '';
}
const balao = (m, rs, cid) => { rs = rs || {}; const q = cid && WA.busca[cid]; const cit = m.responde_a && cid ? porWamid(cid, m.responde_a) : null;
  const reac = m.wamid ? (rs[m.wamid] || []) : [];
  return `<div class="wa-b ${m.direcao}${m.status==='failed'?' falhou':''}" data-msg="${m.id}">
  ${m.direcao === 'saida' && autorMsg(m) ? `<small class="wa-autor">${esc(autorMsg(m))}</small>` : ''}
  ${cit ? `<div class="wa-cit"><small>${cit.direcao === 'entrada' ? 'Cliente' : esc(autorMsg(cit) || 'Nós')}</small>${esc(resumoMsg(cit))}</div>` : m.responde_a && m.tipo !== 'reaction' && cid ? '<div class="wa-cit">↩ resposta a uma mensagem antiga</div>' : ''}
  ${m.midia && m.midia.caminho && /^image\//.test(m.midia.mime||'') ? `<button class="wa-foto" data-act="wa-midia" data-id="${m.id}" aria-label="Abrir imagem"><img data-wa-img="${esc(m.midia.caminho)}" src="${esc(WA.urls[m.midia.caminho]||'')}" alt=""></button>` : ''}
  ${m.tipo === 'sticker' && m.direcao === 'entrada' && m.midia && m.midia.caminho && WA.temFig ? `<button class="lnk" data-act="wa-fig-guardar" data-id="${m.id}">⭐ Salvar nas figurinhas da equipe</button>` : ''}
  ${m.midia && m.midia.caminho && /^audio\//.test(m.midia.mime||'') ? `<span class="wa-audio"><audio controls preload="none" data-wa-img="${esc(m.midia.caminho)}" src="${esc(WA.urls[m.midia.caminho]||'')}"></audio><button class="wa-vel" data-act="wa-vel" title="Velocidade do áudio">${String(WA.vel).replace('.', ',')}x</button></span>${m.midia.transcricao ? `<small class="wa-transc">📝 ${marca(m.midia.transcricao, q)}</small>` : `<button class="lnk wa-transc-btn" data-act="wa-ia-transcrever" data-id="${m.id}"${WA.ia.transcrevendo[m.id] ? ' disabled' : ''}>${WA.ia.transcrevendo[m.id] ? 'Transcrevendo…' : '📝 Transcrever áudio'}</button>`}` : ''}
  ${m.midia && (m.midia.caminho || m.midia.id) && !(m.tipo === 'sticker' && m.midia.caminho) ? `<button class="lnk" data-act="wa-midia" data-id="${m.id}">${m.midia.caminho ? iconeArq(m.midia.mime) + ' ' + esc(m.midia.nome || 'Abrir arquivo') : 'Arquivo ainda baixando…'}</button>${m.midia.doc_id && m.midia.doc_id !== '-' ? '<small class="wa-doc-ok">✓ na pasta do cliente</small>' : ''}` : ''}
  ${extrasMsg(m)}
  ${m.template ? `<small class="tag">Modelo: ${esc(m.template.nome)}</small>` : ''}
  ${m.tipo === 'contacts' && m.midia && m.midia.contatos ? '' : `<p>${marca(textoMsg(m), q)}</p>`}
  <small class="h">${new Date(m.criado_em).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})} ${m.direcao==='saida' ? (ICONE_ST[m.status]||'') : ''}</small>
  ${m.apagada_em ? `<small class="wa-apagada">🚫 ${m.direcao === 'entrada' ? 'O cliente apagou esta mensagem no WhatsApp' : 'Apagada no WhatsApp'}</small>` : ''}
  ${m.status==='failed' ? `<small class="erro">${esc((m.erro && (m.erro[0]||m.erro).message) || 'Não enviada')}</small>` : ''}
  ${reac.length ? `<span class="wa-reac" title="Reação do cliente">${reac.map(r => esc(r.texto)).join('')}</span>` : ''}
  ${cid && m.wamid && WA.temCfg ? `<span class="wa-b-acts"><button data-act="wa-responder" data-id="${m.id}" title="Responder citando" aria-label="Responder citando">↩</button><button data-act="wa-reagir" data-id="${m.id}" title="Reagir" aria-label="Reagir">😀</button><button data-act="wa-encaminhar" data-id="${m.id}" title="Encaminhar" aria-label="Encaminhar">↪</button></span>` : ''}
  ${WA.reagir === m.id ? `<span class="wa-reagir">${REACOES.map(e => `<button data-act="wa-reagir-com" data-v="${e}">${e}</button>`).join('')}<button data-act="wa-reagir-com" data-v="" title="Tirar reação">✕</button></span>` : ''}</div>`; };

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
const preencher = t => { const c = WA.conversas.find(x => x.id === WA.sel) || {};
  return t.replace(/\{nome\}/gi, () => { const n = primeiroNome(); return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : ''; })
    .replace(/\{protocolo\}/gi, () => c.protocolo || '')
    .replace(/\{atendente\}/gi, () => nomeLogin(c.atendente || eu()).split(/\s+/)[0])
    .replace(/\{empresa\}/gi, () => (window.S && S.empresaNome) || 'Wisecred'); };
/* v0.9.41: assinatura por usuário. Ordem: escolha da pessoa neste aparelho > cadastro do usuário (Empresa › Usuários) > padrão da empresa */
const meuCad = () => Object.values(st().usuarios || {}).find(u => (u.login || '').toLowerCase() === eu()) || {};
const lerLocal = k => { try { return localStorage.getItem(k + ':' + eu()); } catch(_){ return null; } };
const gravarLocal = (k, v) => { try { v == null ? localStorage.removeItem(k + ':' + eu()) : localStorage.setItem(k + ':' + eu(), v); } catch(_){} };
const assinaturaLigada = () => { const v = lerLocal('wa-assinar'); if(v === '1') return true; if(v === '0') return false;
  const u = meuCad(); if(u.waAssinar === 'sim') return true; if(u.waAssinar === 'nao') return false; return !!(WA.cfg && WA.cfg.assinar); };
const nomeAssinatura = () => (lerLocal('wa-assinatura-nome') || '').trim() || (meuCad().waAssinaturaNome || '').trim() || nomeLogin(eu());
const assinado = t => assinaturaLigada() && t ? `*${nomeAssinatura()}:*\n${t}` : t;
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
  box.innerHTML = WA.sug.itens.map((r,i) => `<button type="button" role="option" class="${i===WA.sug.i?'on':''}" data-act="wa-rapida" data-i="${i}"><b>${esc(r.atalho)}</b>${r.tipo === 'sequencia' ? `<em>▶ sequência · ${resumoSeq(r.itens || [])}</em>` : r.arquivo_id ? '<em>📎 com arquivo</em>' : ''}${r.dono ? '<em>só minha</em>' : ''}<small>${esc(r.texto)}</small></button>`).join('');
  box.hidden = false; const on = box.querySelector('.on'); if(on) on.scrollIntoView({block:'nearest'});
}
function fecharSug(){ WA.sug = null; desenharSug(); }
function aplicarSug(i){
  const t = document.querySelector('[data-wa-txt]'); if(!t || !WA.sug) return;
  const r = WA.sug.itens[i]; const { ini, fim } = WA.sug;
  if(r.tipo === 'sequencia'){ t.value = t.value.slice(0, ini) + t.value.slice(fim); WA.rascunho[WA.sel] = t.value; fecharSug(); WA.seq[WA.sel] = r.id; redesenha(); return; }
  const txt = preencher(r.texto);
  t.value = t.value.slice(0, ini) + txt + t.value.slice(fim); WA.rascunho[WA.sel] = t.value;
  fecharSug(); const pos = ini + txt.length;
  const arq = r.arquivo_id && WA.arquivos.find(a => a.id === r.arquivo_id);
  if(arq){ WA.anexo[WA.sel] = { caminho:arq.caminho, mime:arq.mime, nome:arq.nome + (/\.[a-z0-9]{2,4}$/i.test(arq.nome) ? '' : '.' + (arq.caminho.split('.').pop()||'')), tamanho:arq.tamanho }; redesenha();
    return requestAnimationFrame(() => { const x = document.querySelector('[data-wa-txt]'); if(x){ x.focus(); x.setSelectionRange(pos, pos); } }); }
  t.focus(); t.setSelectionRange(pos, pos);
}

/* ---------- cadastro de etiquetas e mensagens rápidas ---------- */
const porPasta = l => { const g = {}; l.forEach(a => { (g[a.pasta || ''] = g[a.pasta || ''] || []).push(a); }); return Object.entries(g).sort((a,b) => !a[0] ? 1 : !b[0] ? -1 : a[0].localeCompare(b[0])); };
const podeEquipe = () => !!(window.pode && window.pode('atendimento','editar'));
// Mensagem rápida em sequência: rascunho do editor fica em WA.rpEd (a tela redesenha sozinha e não pode perder o que foi digitado)
const chaveRp = r => r.id || 'novo';
const edSeq = r => WA.rpEd[chaveRp(r)] || { tipo: r.tipo || 'unica', itens: (r.itens || []).map(x => ({ ...x })) };
const optsArq = sel => porPasta(WA.arquivos).map(([pa, l]) => { const o = l.map(a => `<option value="${a.id}"${a.id===sel?' selected':''}>${iconeArq(a.mime)} ${esc(a.nome)}</option>`).join(''); return pa ? `<optgroup label="${esc(pa)}">${o}</optgroup>` : o; }).join('');
const resumoSeq = itens => { const n = { t:0, a:0 }; itens.forEach(x => x.arquivo_id ? n.a++ : n.t++); return `${itens.length} ${itens.length === 1 ? 'mensagem' : 'mensagens'}` + (n.a ? ` (${n.t ? n.t + ' de texto, ' : ''}${n.a} com arquivo)` : ''); };
function editorSeq(r, sq, d){
  const k = chaveRp(r);
  return `<div class="wa-seq">${sq.itens.map((x, i) => { const a = x.arquivo_id && WA.arquivos.find(z => z.id === x.arquivo_id); const audio = a && tipoMeta(a.mime) === 'audio';
    return `<div class="wa-seq-i"><b>${i + 1}</b><div>
      ${'arquivo_id' in x ? `<div class="wa-seq-arq"><select data-wa-seq-a="${i}" data-k="${k}" aria-label="Arquivo"${d}><option value="">Escolha o arquivo…</option>${optsArq(x.arquivo_id)}</select>${d ? '' : `<label class="btn" title="Enviar um arquivo novo do computador ou celular">Enviar arquivo novo<input type="file" data-wa-seq-up="${i}" data-k="${k}" hidden></label>`}</div>` : ''}
      <textarea data-wa-seq-t="${i}" data-k="${k}" id="seqt-${k}-${i}" rows="2" placeholder="${'arquivo_id' in x ? (audio ? 'Texto depois do áudio (opcional)' : 'Legenda (opcional)') : 'Texto da mensagem. Use {nome} para o primeiro nome do cliente.'}"${d}>${esc(x.texto || '')}</textarea></div>
      ${d ? '' : `<span class="ord"><button class="btn" data-act="wa-seq-mover" data-k="${k}" data-i="${i}" data-d="-1" aria-label="Subir"${i === 0 ? ' disabled' : ''}>↑</button><button class="btn" data-act="wa-seq-mover" data-k="${k}" data-i="${i}" data-d="1" aria-label="Descer"${i === sq.itens.length - 1 ? ' disabled' : ''}>↓</button><button class="btn" data-act="wa-seq-rm" data-k="${k}" data-i="${i}" aria-label="Tirar">✕</button></span>`}</div>`; }).join('') || '<p class="wa-nota">Nenhuma mensagem na sequência ainda.</p>'}
    ${d ? '' : `<div class="wa-acoes"><button class="btn" data-act="wa-seq-add" data-k="${k}" data-v="texto">+ Texto</button>${WA.temArq ? `<button class="btn" data-act="wa-seq-add" data-k="${k}" data-v="arquivo">+ Foto, áudio, vídeo ou documento</button>` : ''}<small class="wa-nota">As mensagens saem nesta ordem, uma depois da outra.</small></div>`}</div>`;
}
const garantirEd = k => { if(!WA.rpEd[k]){ const r = WA.respostas.find(x => x.id === k) || {}; WA.rpEd[k] = edSeq(r); } return WA.rpEd[k]; };
// Ajustes do atendimento: cada seção vira um ícone na barra de cima (uma seção por vez, em vez de uma lista longa)
const SECOES_CAD = [
  ['et', 'Etiquetas', '<path d="M3 12V4h8l9 9-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>'],
  ['rp', 'Mensagens rápidas', '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 10h8"/>'],
  ['funil', 'Etapas do funil', '<path d="M3 4h18l-7 8v7l-4 2v-9z"/>'],
  ['motivos', 'Motivos de encerramento', '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>'],
  ['arq', 'Banco de arquivos', '<path d="M3 6h7l2 2h9v11H3z"/>', () => WA.temArq],
  ['horario', 'Horário e mensagens automáticas', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'],
  ['deps', 'Departamentos', '<circle cx="8" cy="9" r="3"/><circle cx="17" cy="9" r="3"/><path d="M2 20c1-4 4-5 6-5s5 1 6 5M13 15c3 0 6 1 8 5"/>', () => WA.temCfg],
  ['acesso', 'Horário de acesso por pessoa', '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', () => WA.temCfg],
  ['ia', 'Robô de IA', '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9 16h6"/>', () => WA.temCfg],
  ['modelos', 'Modelos aprovados', '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>', () => WA.temCfg && WA.templates.length && 'ativo' in WA.templates[0]],
];
const secoesCad = () => SECOES_CAD.filter(x => !x[3] || x[3]());
const secCad = () => { const l = secoesCad(); return l.some(x => x[0] === WA.cadSec) ? WA.cadSec : l[0][0]; };
const abasCad = () => `<nav class="wa-abascad" aria-label="Seções dos ajustes">${secoesCad().map(([k, t, ic]) => `<button class="btn${secCad() === k ? ' on' : ''}" data-act="wa-cad-sec" data-v="${k}" title="${t}" aria-label="${t}"${secCad() === k ? ' aria-current="true"' : ''}><svg viewBox="0 0 24 24">${ic}</svg></button>`).join('')}</nav>`;
function telaCad(){
  const ed = podeEquipe(); const dis = ed ? '' : ' disabled';
  const linhaEt = e => `<div class="wa-et" data-id="${e.id||''}"><input type="color" name="cor" value="${esc(e.cor||'#0B7F66')}" aria-label="Cor"${dis}>
    <input name="nome" value="${esc(e.nome||'')}" placeholder="Nome da etiqueta" maxlength="40"${dis}>
    ${ed ? `<button class="btn${e.id?'':' pri'}" data-act="wa-et-salvar">${e.id ? 'Salvar' : 'Adicionar'}</button>${e.id ? `<button class="btn" data-act="wa-et-apagar">Apagar</button>` : ''}` : ''}</div>`;
  const meu = r => r.dono && r.dono === eu();
  const editavel = r => !r.id || meu(r) || (!r.dono && ed) || souMaster();
  const linhaRp = r => { const d = editavel(r) ? '' : ' disabled'; const sq = edSeq(r); return `<div class="wa-rp${sq.tipo === 'sequencia' ? ' seq' : ''}" data-id="${r.id||''}">
    <div class="wa-rp-l"><input name="atalho" id="rpa-${chaveRp(r)}" value="${esc(sq.atalho ?? r.atalho ?? '/')}" placeholder="/atalho" aria-label="Atalho"${d}>
      <select name="dono" aria-label="Quem usa"${d}>${ed || souMaster() ? `<option value="equipe"${(sq.dono ? sq.dono === 'equipe' : !r.dono)?' selected':''}>Equipe toda</option>` : ''}<option value="eu"${(sq.dono ? sq.dono === 'eu' : r.dono)?' selected':''}>${r.dono && !meu(r) ? esc(r.dono.split('@')[0]) : 'Só para mim'}</option></select>
      ${WA.temSeq ? `<select data-wa-rp-tipo="${r.id||'novo'}" aria-label="Tipo"${d}><option value="unica"${sq.tipo !== 'sequencia' ? ' selected' : ''}>Mensagem única</option><option value="sequencia"${sq.tipo === 'sequencia' ? ' selected' : ''}>Sequência de mensagens</option></select>` : ''}</div>
    ${sq.tipo === 'sequencia' ? editorSeq(r, sq, d) : `<textarea name="texto" id="rpt-${chaveRp(r)}" rows="2" placeholder="Texto da mensagem. Use {nome} para o primeiro nome do cliente."${d}>${esc(sq.texto ?? r.texto ?? '')}</textarea>`}
    ${sq.tipo !== 'sequencia' && WA.temArq && (WA.arquivos.length || r.arquivo_id) ? `<label class="wa-rp-arq">Arquivo junto<select name="arquivo"${d}><option value="">Nenhum</option>${porPasta(WA.arquivos).map(([pa, l]) => { const o = l.map(a => `<option value="${a.id}"${a.id===r.arquivo_id?' selected':''}>${iconeArq(a.mime)} ${esc(a.nome)}</option>`).join(''); return pa ? `<optgroup label="${esc(pa)}">${o}</optgroup>` : o; }).join('')}</select></label>` : ''}
    ${d ? '' : `<div class="wa-acoes"><button class="btn${r.id?'':' pri'}" data-act="wa-rp-salvar">${r.id ? 'Salvar' : 'Adicionar'}</button>${r.id ? `<button class="btn" data-act="wa-rp-apagar">Apagar</button>` : ''}</div>`}</div>`; };
  return `<header class="wa-topo"><div><b>Ajustes do atendimento</b><small>${ed ? 'Valem para a equipe toda.' : 'Você pode criar mensagens rápidas só suas. As da equipe e as etiquetas, quem edita o atendimento cuida.'}</small></div>
    ${abasCad()}<div class="wa-acoes"><button class="btn" data-act="wa-cad">Voltar às conversas</button></div></header>
  <div class="wa-msgs wa-cfg" data-on="${secCad()}"><style>.wa-cfg[data-on="${secCad()}"]>[data-sec]:not([data-sec="${secCad()}"]){display:none}</style>
    <div class="wa-conta" data-sec="et"><h3>Etiquetas (${WA.etiquetas.length})</h3><p class="wa-nota">Aparecem na lista e no topo da conversa, e servem de filtro. Renomear ou apagar aqui muda em todas as conversas.</p>
      ${WA.etiquetas.map(linhaEt).join('')}${ed ? linhaEt({}) : ''}</div>
    <div class="wa-conta" data-sec="funil"><h3>Etapas do funil (${WA.etapas.length})</h3><p class="wa-nota">São as colunas do funil, na ordem em que aparecem. "Ganho" e "perdido" marcam o resultado. Conversa sem etapa entra na primeira coluna. Apagar uma etapa manda as conversas dela para a primeira.</p>
      ${WA.etapas.map((e,i) => linhaEtapa(e, i, ed)).join('')}${ed ? linhaEtapa({}, -1, ed) : ''}</div>
    <div class="wa-conta" data-sec="motivos"><h3>Motivos de encerramento (${WA.motivos.length})</h3><p class="wa-nota">Aparecem na hora de encerrar a conversa. O motivo é obrigatório e fica registrado.</p>
      ${WA.motivos.map(m => linhaMotivo(m, ed)).join('')}${ed ? linhaMotivo({}, ed) : ''}</div>
    ${cadMais(ed)}
    ${WA.temArq ? `<div class="wa-conta" data-sec="arq"><h3>Banco de arquivos (${WA.arquivos.length})</h3><p class="wa-nota">Vídeos de instrução, PDFs e imagens que a equipe manda sempre. Ligue um arquivo a uma mensagem rápida (abaixo) para ele ir junto quando alguém usar o atalho. Limites da Meta: foto 5 MB, vídeo e áudio 16 MB, documento 50 MB.</p>
      ${ed ? `<label class="btn pri wa-bib">Adicionar arquivos<input type="file" data-wa-bib multiple hidden></label>` : ''}
      ${porPasta(WA.arquivos).map(([pasta, lista]) => `<h4 class="wa-pasta">📁 ${esc(pasta || 'Sem pasta')} (${lista.length})</h4>` + lista.map(a => `<div class="wa-et wa-arq" data-id="${a.id}"><span>${iconeArq(a.mime)}</span><input name="nome" value="${esc(a.nome)}" maxlength="120" aria-label="Nome do arquivo"${ed?'':' disabled'}>${'pasta' in a ? `<input name="pasta" list="wa-pastas" value="${esc(a.pasta||'')}" placeholder="Pasta" maxlength="40" aria-label="Pasta"${ed?'':' disabled'}>` : ''}
        <button class="btn" data-act="wa-arq-ver">Abrir</button>${ed ? `<button class="btn" data-act="wa-arq-salvar">Salvar</button><button class="btn" data-act="wa-arq-apagar">Apagar</button>` : ''}</div>`).join('')).join('') || '<p class="wa-nota">Nenhum arquivo ainda.</p>'}
      <datalist id="wa-pastas">${[...new Set(WA.arquivos.map(a => a.pasta).filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>` : ''}
    <div class="wa-conta" data-sec="rp"><h3>Mensagens rápidas (${WA.respostas.length})</h3><p class="wa-nota">Na conversa, digite <b>/</b> e o começo do atalho (por exemplo <b>/docs</b>) e escolha com Enter ou clique. Use <b>{nome}</b> no texto para o primeiro nome do cliente.</p>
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
  const k = id || 'novo', sq = WA.rpEd[k] || edSeq(WA.respostas.find(r => r.id === id) || {});
  let texto, extra = {};
  if(sq.tipo === 'sequencia'){
    const itens = sq.itens.map(x => ({ ...('arquivo_id' in x ? { arquivo_id: x.arquivo_id || null } : {}), texto: (x.texto || '').trim() })).filter(x => x.arquivo_id || x.texto);
    if(atalho.length < 2 || !itens.length) return aviso('Preencha o atalho e pelo menos uma mensagem da sequência.', true);
    if(sq.itens.some(x => 'arquivo_id' in x && !x.arquivo_id)) return aviso('Escolha o arquivo de cada item (ou tire o item vazio).', true);
    texto = (itens.find(x => x.texto) || {}).texto || resumoSeq(itens); extra = { tipo:'sequencia', itens, arquivo_id:null };
  } else {
    texto = v('texto').trim(); if(atalho.length < 2 || !texto) return aviso('Preencha o atalho e o texto.', true);
    if(WA.temSeq) extra = { tipo:'unica', itens:[] };
  }
  const sa = box.querySelector('[name=arquivo]');
  const dados = { ...(sa ? { arquivo_id: sa.value || null } : {}), ...extra, atalho, texto, dono: v('dono') === 'equipe' ? null : (WA.respostas.find(r => r.id === id) || {}).dono || eu(), atualizado_em: new Date().toISOString() };
  const r = id ? await sb.from('wa_respostas').update(dados).eq('id', id) : await sb.from('wa_respostas').insert(dados);
  if(r.error) return aviso(/row-level|policy/i.test(r.error.message) ? 'Seu grupo de acesso não permite mudar mensagens da equipe. Marque "Só para mim".' : r.error.message, true);
  delete WA.rpEd[k]; await carregarListas(); aviso(id ? 'Mensagem salva.' : 'Mensagem criada.'); redesenha();
}

function formModelo(contaId){
  const tps = WA.templates.filter(t => t.ativo !== false && (!t.conta_id || t.conta_id === contaId));
  if(!tps.length) return `<p class="wa-vazio">Nenhum modelo aprovado cadastrado. Crie na Meta (Gerenciador do WhatsApp › Modelos) e sincronize.</p>`;
  const t = tps.find(x => x.id === WA.tpl.id) || tps[0]; const n = ((t.corpo||'').match(/\{\{\d+\}\}/g) || []).length;
  return `<div class="wa-modelo"><select data-wa-tpl aria-label="Modelo">${tps.map(x => `<option value="${x.id}"${x.id===t.id?' selected':''}>${esc(x.descricao || x.nome)} (${esc(x.categoria||'')})</option>`).join('')}</select>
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
  <footer class="wa-rodape">${ehQr(n.conta_id) ? `<div class="wa-modelo"><textarea data-wa-ntexto rows="3" placeholder="Mensagem (número por QR Code: não precisa de modelo)">${esc(n.texto||'')}</textarea><button class="btn pri" data-act="wa-nova-texto"${WA.enviando?' disabled':''}>Enviar</button></div>` : formModelo(n.conta_id)}</footer>`;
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
    ${WA.contas.filter(c => c.tipo !== 'qr').map(cartaoConta).join('')}${cartaoConta({nome:'WhatsApp'})}
    ${blocoQr()}
    <p class="wa-nota">O token vai direto para o cofre do servidor e não aparece mais em nenhuma tela. Não mande o token por chat ou e-mail.</p></div>`;
}
// Segundo WhatsApp (Business comum) ligado por QR Code, pelo servidor próprio (Evolution API)
function blocoQr(){
  if(!WA.cfg || !('evolution_url' in WA.cfg)) return `<div class="wa-conta"><h3>WhatsApp por QR Code</h3><p class="wa-nota">Falta rodar o SQL do QR Code no Supabase para liberar esta parte.</p></div>`;
  const E = WA.evo, qrs = WA.contas.filter(c => c.tipo === 'qr'), pronto = !!(WA.cfg.evolution_url && WA.cfg.evolution_secret_id);
  const ST = { open:['Conectado','#16a34a'], connecting:['Aguardando leitura do QR','#d97706'], close:['Desconectado','#b8322b'] };
  return `<div class="wa-conta wa-qrbox"><h3>WhatsApp por QR Code (número comum)</h3>
    <p class="wa-nota">Liga um WhatsApp Business de celular, sem a Meta. Serve para chamar clientes a qualquer hora, sem modelo. Não é oficial: use com moderação para não ser bloqueado pelo WhatsApp.</p>
    <div class="wa-grade"><label>Endereço do servidor<input data-wa-evo="url" value="${esc(E.url ?? WA.cfg.evolution_url ?? '')}" placeholder="https://123-45-67-89.sslip.io" autocomplete="off"></label>
    <label>Chave do servidor<input data-wa-evo="chave" type="password" value="${esc(E.chave||'')}" placeholder="${WA.cfg.evolution_secret_id ? 'gravada (deixe em branco para manter)' : 'a linha CHAVE= do script de instalação'}" autocomplete="new-password"></label></div>
    <div class="wa-acoes"><button class="btn" data-act="wa-evo-salvar">Salvar servidor</button>
    ${pronto ? `<input data-wa-evo="nome" value="${esc(E.nome||'')}" placeholder="Nome (ex.: Comercial 2)" style="max-width:200px"><button class="btn pri" data-act="wa-qr-novo"${E.ocupado?' disabled':''}>Conectar número por QR Code</button>` : ''}</div>
    ${qrs.map(c => { const s = ST[c.qr_status] || ['Sem informação','#6b7280']; return `<div class="wa-qrlin"><b>${esc(c.nome)}</b>${c.numero_exibicao ? ' · ' + esc(c.numero_exibicao) : ''} ${chipSt(s)}
      <span class="wa-acoes">${c.qr_status !== 'open' ? `<button class="btn" data-act="wa-qr-ver" data-id="${c.id}">Mostrar QR Code</button>` : ''}<button class="btn" data-act="wa-qr-hist" data-id="${c.id}" title="Traz para o CRM as conversas que já estavam no celular">Importar histórico do celular</button><button class="btn" data-act="wa-qr-reimp" data-id="${c.id}" title="Relê as mensagens que o servidor já recebeu do celular e traz as conversas que ficaram de fora">Buscar conversas que faltaram</button><button class="btn" data-act="wa-qr-sair" data-id="${c.id}">Desconectar</button><button class="lnk" data-act="wa-qr-apagar" data-id="${c.id}">Remover</button></span></div>`; }).join('')}
    ${E.qr ? `<div class="wa-qrimg"><img src="${E.qr.startsWith('data:') ? E.qr : 'data:image/png;base64,' + E.qr}" alt="QR Code"><p>No celular: WhatsApp Business › ⋮ › <b>Dispositivos conectados</b> › <b>Conectar dispositivo</b> e aponte para este código. Ele muda a cada poucos segundos.</p><button class="lnk" data-act="wa-qr-fechar">Fechar</button></div>` : ''}
  </div>`;
}
async function chamarQr(corpo){
  try { const { data, error } = await sb.functions.invoke('whatsapp-qr', { body: corpo });
    let msg = data && data.erro; if(error){ try { msg = (await error.context.json()).erro; } catch(_){ msg = error.message; } }
    if(msg){ aviso(msg, true); return null; } return data;
  } catch(e){ aviso(String(e.message || e), true); return null; }
}
// Mostra o QR e confere a cada 4 s até conectar (para depois de 3 minutos)
function vigiarQr(conta){
  clearInterval(WA._qrT); let n = 0;
  WA._qrT = setInterval(async () => { n++;
    if(n > 45 || !WA.evo.qr){ clearInterval(WA._qrT); return; }
    const d = await chamarQr({ acao: n % 5 ? 'estado' : 'qr', conta_id: conta });
    if(!d) return; const c = WA.contas.find(x => x.id === conta);
    if(d.estado === 'open'){ clearInterval(WA._qrT); WA.evo.qr = null; const ct = await lerContas(); if(!ct.error) WA.contas = ct.data; aviso('WhatsApp conectado! As mensagens desse número já aparecem nas conversas.'); redesenha(); return; }
    if(d.qr && d.qr !== WA.evo.qr){ WA.evo.qr = d.qr; redesenha(); }
    if(c && d.estado) c.qr_status = d.estado;
  }, 4000);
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
    sb.from('wa_templates').select('*').order('nome'),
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
    .map(c => ({ telefone:foneReal(c.wa_id), nome:nomeConv(c), cliente_id:c.cliente_id || null })).filter(x => x.telefone);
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
    ${souMaster() ? painelCustos() : ''}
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
  const n = WA.disp.novo, t = tplDisp(), tps = WA.templates.filter(x => x.ativo !== false && (!x.conta_id || x.conta_id === n.conta_id));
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
      <label>Modelo aprovado<select data-wa-d="tpl" data-wa-redraw>${tps.map(x => op(x.id, (x.descricao || x.nome) + (x.categoria ? ' (' + (x.categoria === 'MARKETING' ? 'marketing' : x.categoria === 'UTILITY' ? 'utilidade' : x.categoria) + ')' : ''), n.tpl)).join('')}</select></label>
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
function painelCustos(){
  const c = WA.disp.custos;
  if(!c) return `<div class="wa-disp-cab"><div><h3>Custos da Meta</h3><p class="wa-nota">Quanto a Meta cobrou pelos modelos enviados nos últimos 30 dias.</p></div><div class="wa-acoes"><button class="btn" data-act="wa-custos">Ver custos</button></div></div>`;
  if(c.carregando) return '<p class="wa-vazio">Buscando custos na Meta…</p>';
  const din = v => Number(v||0).toLocaleString('pt-BR', { style:'currency', currency:c.moeda || 'USD' });
  const CAT = { MARKETING:'Marketing', UTILITY:'Utilidade', AUTHENTICATION:'Autenticação', SERVICE:'Atendimento', marketing:'Marketing', utility:'Utilidade', service:'Atendimento', authentication:'Autenticação' };
  const porCat = {}; (c.pontos||[]).forEach(p => { const k = CAT[p.categoria] || p.categoria || 'Outros'; const x = porCat[k] = porCat[k] || { qtd:0, custo:0 }; x.qtd += Number(p.qtd)||0; x.custo += Number(p.custo)||0; });
  return `<div class="wa-disp-cab"><div><h3>Custos da Meta (30 dias): ${din(c.total)}</h3><p class="wa-nota">Valores informados pela Meta; podem levar algumas horas para aparecer.</p></div><div class="wa-acoes"><button class="btn" data-act="wa-custos">Atualizar</button></div></div>
    ${Object.keys(porCat).length ? `<div class="wa-tabwrap"><table class="wa-tab"><thead><tr><th>Categoria</th><th>Mensagens</th><th>Custo</th></tr></thead><tbody>${Object.entries(porCat).map(([k, x]) => `<tr><td>${esc(k)}</td><td>${x.qtd}</td><td>${din(x.custo)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="wa-nota">Nenhuma cobrança no período.</p>'}`;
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
    <h4>Botões (opcional)</h4><p class="wa-nota">"Resposta" vira um botão que o cliente toca e responde com aquele texto. "Link" abre um site. Até 10 botões, no máximo 2 de link.</p>
    ${(m.botoes || []).map((b, i) => `<div class="wa-grade"><label>Tipo<select data-wa-mbt="${i}:tipo"><option value="resposta"${b.tipo!=='link'?' selected':''}>Resposta</option><option value="link"${b.tipo==='link'?' selected':''}>Link</option></select></label>
      <label>Texto do botão<input data-wa-mbt="${i}:texto" value="${esc(b.texto||'')}" maxlength="25"></label>${b.tipo === 'link' ? `<label>Endereço<input data-wa-mbt="${i}:url" value="${esc(b.url||'')}" placeholder="https://"></label>` : ''}
      <button class="btn" data-act="wa-mbt-rm" data-i="${i}">Tirar</button></div>`).join('')}
    ${(m.botoes || []).length < 10 ? `<button class="btn" data-act="wa-mbt-add">+ Botão</button>` : ''}
    <div class="wa-acoes"><button class="btn pri" data-act="wa-mod-criar"${m.enviando ? ' disabled' : ''}>${m.enviando ? 'Enviando…' : 'Mandar para aprovação'}</button><button class="btn" data-act="wa-mod-cancelar">Cancelar</button></div></div>`;
}
async function chamarModelos(corpo){
  const { data, error } = await sb.functions.invoke('whatsapp-modelos', { body: corpo });
  let msg = data && data.erro; if(error){ try { msg = (await error.context.json()).erro; } catch(_){ msg = error.message; } }
  if(msg){ aviso(msg, true); return null; } return data;
}
async function recarregarModelos(){
  const tp = await sb.from('wa_templates').select('*').eq('status','APPROVED').order('nome');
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
  'wa-mbt-add': () => { const m = WA.disp.criar; m.botoes = [...(m.botoes || []), { tipo:'resposta', texto:'' }]; redesenha(); },
  'wa-mbt-rm': el => { const m = WA.disp.criar; m.botoes.splice(+el.dataset.i, 1); redesenha(); },
  'wa-custos': async el => { const D = WA.disp; const conta = (WA.contas[0]||{}).id; el.disabled = true; D.custos = { carregando:true }; redesenha();
    const r = await chamarModelos({ acao:'custos', conta_id:conta, de:new Date(Date.now() - 30*864e5).toISOString(), ate:new Date().toISOString() });
    D.custos = r || null; redesenha(); },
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
    const r = await chamarModelos({ acao:'criar', conta_id:m.conta_id, nome:m.nome, categoria:m.categoria, idioma:'pt_BR', corpo:m.corpo.trim(), exemplos:m.exemplos, rodape:m.rodape.trim(), botoes:(m.botoes || []).filter(b => (b.texto||'').trim()) });
    m.enviando = false; if(!r) return redesenha();
    aviso(r.status === 'APPROVED' ? 'Modelo aprovado pela Meta.' : 'Modelo enviado. A Meta está analisando; use "Atualizar status" daqui a pouco.');
    WA.disp.criar = null; recarregarModelos(); },
  'wa-mod-sync': async el => { el.disabled = true; let ok = true;
    for(const c of WA.contas.filter(k => k.tipo !== 'qr')) if(!(await chamarModelos({ conta_id:c.id }))) ok = false;
    el.disabled = false; if(ok) aviso('Status dos modelos atualizado.'); recarregarModelos(); },
  'wa-mod-apagar': async el => { const m = (WA.disp.modelos||[]).find(x => x.id === el.dataset.id); if(!m) return;
    if(!confirm(`Apagar o modelo "${m.nome}" na Meta? Não dá para desfazer, e o mesmo nome só pode ser usado de novo depois de 30 dias.`)) return;
    if(await chamarModelos({ acao:'apagar', conta_id:m.conta_id, nome:m.nome })){ aviso('Modelo apagado.'); recarregarModelos(); } },
};

/* ---------- cliques ---------- */
window.WA_ACTS = {
  'wa-config': () => { WA.config = !WA.config; WA.cad = false; WA.nova = null; redesenha(); },
  'wa-cad-sec': el => { WA.cadSec = el.dataset.v; redesenha(); const m = document.querySelector('.wa-cfg'); if(m) m.scrollTop = 0; },
  'wa-cad': () => { WA.cad = !WA.cad; WA.config = false; WA.nova = null; redesenha(); },
  'wa-et-salvar': el => salvarEt(el.closest('.wa-et')),
  'wa-et-apagar': async el => { const box = el.closest('.wa-et'); const e = WA.etiquetas.find(x => x.id === box.dataset.id); if(!e) return;
    const n = WA.conversas.filter(c => (c.etiquetas||[]).includes(e.nome)).length;
    if(!confirm(`Apagar a etiqueta "${e.nome}"?${n ? ` Ela sai de ${n} ${n===1?'conversa':'conversas'}.` : ''}`)) return;
    const r = await sb.from('wa_etiquetas').delete().eq('id', e.id); if(r.error) return aviso(r.error.message, true);
    WA.conversas.forEach(c => { c.etiquetas = (c.etiquetas||[]).filter(x => x !== e.nome); }); if(WA.fTag === e.nome) WA.fTag = '';
    await carregarListas(); aviso('Etiqueta apagada.'); redesenha(); },
  'wa-rp-salvar': el => salvarRp(el.closest('.wa-rp')),
  'wa-seq-enviar': () => enviarSeq(WA.sel),
  'wa-seq-cancelar': () => { delete WA.seq[WA.sel]; redesenha(); },
  'wa-seq-add': el => { const e = garantirEd(el.dataset.k); e.itens.push(el.dataset.v === 'arquivo' ? { arquivo_id:'', texto:'' } : { texto:'' }); redesenha(); },
  'wa-seq-rm': el => { const e = garantirEd(el.dataset.k); e.itens.splice(+el.dataset.i, 1); redesenha(); },
  'wa-seq-mover': el => { const e = garantirEd(el.dataset.k), i = +el.dataset.i, j = i + +el.dataset.d; if(j < 0 || j >= e.itens.length) return; [e.itens[i], e.itens[j]] = [e.itens[j], e.itens[i]]; redesenha(); },
  'wa-ver': el => { WA.pop = false; WA.modo = el.dataset.v; WA.cad = false; WA.config = false; WA.nova = null; if(WA.modo === 'rel' && !WA.rel.dados) carregarRel(); if(WA.modo === 'disp') carregarDisp(); if(WA.modo === 'recados'){ WA.form = {}; sb.rpc('wa_recados_lidos').then(() => { WA.recados.forEach(r => { if(r.de !== eu() && !(r.lido_por||[]).includes(eu())) r.lido_por = [...(r.lido_por||[]), eu()]; }); redesenha(); }); requestAnimationFrame(() => { const l = document.querySelector('.wa-rec-lista'); if(l) l.scrollTop = l.scrollHeight; }); } if(WA.modo === 'tarefas') WA.form = {}; redesenha(); },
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
  // Simulador INSS/SIAPE (fica no CRM): leva as últimas fotos/PDFs que o cliente mandou nesta conversa
  'wa-simular': async el => { const id = WA.sel, c = WA.conversas.find(x => x.id === id); if(!c) return;
    const cli = c.cliente_id && st().clientes && st().clientes[c.cliente_id];
    const docs = (WA.msgs[id]||[]).filter(m => m.direcao === 'entrada' && m.midia && m.midia.caminho && /^(image\/(jpe?g|png|webp)|application\/pdf)/.test(m.midia.mime||'')).slice(-4);
    el.disabled = true; const arquivos = [];
    for(const m of docs){ try { const r = await sb.storage.from('whatsapp').download(m.midia.caminho);
      if(!r.error && r.data){ const ext = (m.midia.mime.split('/')[1]||'bin').replace('jpeg','jpg');
        arquivos.push(new File([r.data], m.midia.nome || `documento-${m.id.slice(0,6)}.${ext}`, { type:m.midia.mime })); } } catch(_){} }
    el.disabled = false;
    const conv = String((cli && cli.convenio) || '').toUpperCase();
    window.abrirSimuladorConsignado({ convenio: conv.includes('SIAPE') ? 'SIAPE' : conv.includes('INSS') ? 'INSS' : undefined,
      nome: nomeConv(c), telefone: foneReal(c.wa_id), clienteId: c.cliente_id || null, conversaId: id, arquivos,
      enviar: async texto => { const ok = await enviar({ conversa_id:id, texto }); if(ok) await abrir(id); return !!ok; } }); },
  'wa-evo-salvar': async el => { const E = WA.evo; const url = (E.url ?? WA.cfg.evolution_url ?? '').trim().toLowerCase().replace(/\/+$/, '');
    if(url && !/^https:\/\/[a-z0-9.-]+$/.test(url)) return aviso('Endereço inválido. Use algo como https://123-45-67-89.sslip.io', true);
    if(!WA.cfg.evolution_secret_id && !(E.chave||'').trim()) return aviso('Cole a chave do servidor.', true);
    el.disabled = true; const r = await sb.rpc('wa_evolution_definir', { p_url:url, p_chave:(E.chave||'').trim() || null }); el.disabled = false;
    if(r.error) return aviso(r.error.message, true);
    const cf = await sb.from('wa_config').select('*').maybeSingle(); if(!cf.error && cf.data) WA.cfg = cf.data;
    E.chave = ''; E.url = undefined; aviso('Servidor do QR Code salvo.'); redesenha(); },
  'wa-qr-novo': async () => { const E = WA.evo; E.ocupado = true; redesenha();
    const d = await chamarQr({ acao:'criar', nome:(E.nome||'').trim() || 'WhatsApp (QR Code)' }); E.ocupado = false;
    if(!d){ redesenha(); return; }
    WA.contas.push(d.conta); E.nome = ''; E.qr = d.qr || null;
    if(!E.qr){ const q = await chamarQr({ acao:'qr', conta_id:d.conta.id }); if(q && q.qr) E.qr = q.qr; }
    redesenha(); if(E.qr) vigiarQr(d.conta.id); },
  'wa-qr-ver': async el => { const id = el.dataset.id; el.disabled = true; const d = await chamarQr({ acao:'qr', conta_id:id }); el.disabled = false;
    if(!d) return; const c = WA.contas.find(x => x.id === id);
    if(d.estado === 'open'){ if(c) c.qr_status = 'open'; aviso('Esse número já está conectado.'); redesenha(); return; }
    if(!d.qr) return aviso('O servidor ainda não gerou o QR Code. Tente de novo em alguns segundos.', true);
    WA.evo.qr = d.qr; redesenha(); vigiarQr(id); },
  'wa-qr-hist': async el => {
    if(!confirm('Importar as conversas que já estão no celular?\n\nO número será desconectado e aparece um QR Code novo. Leia com o mesmo celular (WhatsApp Business › Dispositivos conectados). Depois o histórico vai entrando sozinho em alguns minutos, como conversas encerradas, sem enviar nada aos clientes.')) return;
    const id = el.dataset.id; el.disabled = true; const r = await chamarQr({ acao:'historico', conta_id:id }); el.disabled = false; if(!r) return;
    const c = WA.contas.find(x => x.id === id); if(c) c.qr_status = 'close';
    await new Promise(ok => setTimeout(ok, 2500));
    const d = await chamarQr({ acao:'qr', conta_id:id });
    if(d && d.qr){ WA.evo.qr = d.qr; redesenha(); vigiarQr(id); aviso('Leia o QR Code. O histórico chega em alguns minutos depois de conectar.'); }
    else { redesenha(); aviso('Desconectado. Clique em "Mostrar QR Code" para ler de novo.'); } },
  'wa-qr-reimp': async el => {
    if(!confirm('Buscar no servidor as conversas do celular que ainda não entraram no CRM?\n\nEntram como conversas encerradas, sem enviar nada aos clientes. Pode levar alguns minutos.')) return;
    const id = el.dataset.id; el.disabled = true; let pagina = 1, novas = 0, voltas = 0, sinc = null;
    try {
      while(pagina && voltas++ < 100){
        el.textContent = `Buscando… ${novas} mensagens novas`;
        const d = await chamarQr({ acao:'reimportar', conta_id:id, pagina }); if(!d) break;
        novas += d.novas || 0; pagina = d.proxima; if(d.sinc) sinc = d.sinc;
      }
    } finally { el.disabled = false; el.textContent = 'Buscar conversas que faltaram'; }
    aviso((novas ? `${novas} mensagens antigas entraram no CRM (conversas encerradas).` : 'Nada novo: todas as conversas guardadas no servidor já estão no CRM.')
      + (sinc ? ` Etiquetas do WhatsApp: ${sinc.etiquetas}. Nomes atualizados: ${sinc.nomes}.` : ''));
    WA.carregado = false; redesenha(); },
  'wa-qr-fechar': () => { WA.evo.qr = null; clearInterval(WA._qrT); redesenha(); },
  'wa-qr-sair': async el => { if(!confirm('Desconectar este WhatsApp do CRM? Para voltar, é só escanear o QR Code de novo.')) return;
    const id = el.dataset.id; if(await chamarQr({ acao:'sair', conta_id:id })){ const c = WA.contas.find(x => x.id === id); if(c) c.qr_status = 'close'; aviso('Desconectado.'); redesenha(); } },
  'wa-qr-apagar': async el => { if(!confirm('Remover este número do CRM? As conversas antigas continuam guardadas.')) return;
    const id = el.dataset.id; if(await chamarQr({ acao:'apagar', conta_id:id })){ WA.contas = WA.contas.filter(c => c.id !== id); aviso('Número removido.'); redesenha(); } },
  'wa-nova-texto': async () => { const n = WA.nova; const texto = (n.texto||'').trim(); if(!texto) return aviso('Escreva a mensagem.', true);
    const ok = await enviar({ conta_id:n.conta_id, telefone:n.telefone, cliente_id:n.cliente_id, texto }); if(!ok) return;
    WA.nova = null; await carregar(); WA.carregado = true; abrir(ok.conversa_id); },
  'wa-buscar-modelos': async el => { const id = el.closest('.wa-conta').dataset.id; el.disabled = true;
    try { const { data, error } = await sb.functions.invoke('whatsapp-modelos', { body: { conta_id: id } });
      let msg = data && data.erro; if(error){ try { msg = (await error.context.json()).erro; } catch(_){ msg = error.message; } }
      if(msg) return aviso(msg, true);
      const tp = await sb.from('wa_templates').select('*').eq('status','APPROVED').order('nome');
      if(!tp.error) WA.templates = tp.data;
      aviso(`${data.webhook_ligado ? 'Conta ligada ao CRM. ' : 'Atenção: não consegui ligar os avisos da conta ao app (confira o token). '}${data.total} modelos encontrados, ${data.aprovados} aprovados.`, !data.webhook_ligado); redesenha();
    } finally { el.disabled = false; } },
  'wa-filtro': el => { WA.filtro = el.dataset.v; if(['encerradas','bloqueados'].includes(WA.filtro)) WA.abaConv = ''; redesenha(); },
  'wa-assin-salvar': () => { const on = !!(document.querySelector('[data-wa-assin-on]')||{}).checked; const nome = ((document.querySelector('[data-wa-assin-nome]')||{}).value || '').trim().replace(/[*_~]/g, '').slice(0, 40);
    gravarLocal('wa-assinar', on ? '1' : '0'); gravarLocal('wa-assinatura-nome', nome && nome !== ((meuCad().waAssinaturaNome || '').trim() || nomeLogin(eu())) ? nome : null);
    WA.acao = null; WA.form = {}; aviso(on ? `Assinatura ligada: as mensagens vão com *${nomeAssinatura()}:*` : 'Assinatura desligada.'); redesenha(); },
  'wa-abaconv': el => { WA.abaConv = WA.abaConv === el.dataset.v ? '' : el.dataset.v; if(WA.abaConv && WA.filtro === 'encerradas') WA.filtro = 'todas'; redesenha(); },
  'wa-fatend': el => { WA.fAtend = el.dataset.v || ''; if(WA.filtro === 'minhas' || WA.filtro === 'fila') WA.filtro = 'todas'; redesenha(); },
  'wa-fconta': el => { WA.fConta = el.dataset.v || ''; redesenha(); },
  'wa-abrir': el => { WA.cad = false; WA.config = false; WA.sug = null; WA.acao = null; abrir(el.dataset.id); },
  'wa-nova': () => { WA.nova = { conta_id: WA.fConta || WA.contas[0].id, telefone:'', cliente_id:null }; WA.sel = null; redesenha(); },
  // Chamar da ficha do cliente: WA_ACTS['wa-nova-cliente']({dataset:{cli:id, fone:numero}})
  'wa-nova-cliente': el => { const ex = WA.conversas.find(c => c.cliente_id === el.dataset.cli);
    if(location.hash !== '#conversas') location.hash = '#conversas';
    if(ex) return abrir(ex.id);
    WA.nova = { conta_id: (WA.contas[0]||{}).id, telefone: el.dataset.fone || '', cliente_id: el.dataset.cli }; WA.sel = null; redesenha(); },
  'wa-cancelar-nova': () => { WA.nova = null; redesenha(); },
  'wa-enviar': async () => { const c = WA.sel; const t0 = (WA.rascunho[c]||'').trim(); const a = WA.anexo[c]; if(!t0 && !a) return; if(WA.subindo) return;
    const t = assinado(t0); const resp = WA.resp[c] && WA.resp[c].wamid ? { responde_a:WA.resp[c].wamid } : {};
    if(!a){ const ok = await enviar({ conversa_id:c, texto:t, ...resp }); if(ok){ WA.rascunho[c] = ''; delete WA.resp[c]; redesenha(); } return; }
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
    const ip = box.querySelector('[name=pasta]'); const dados = ip ? { nome, pasta: ip.value.trim() || null } : { nome };
    const r = await sb.from('wa_arquivos').update(dados).eq('id', box.dataset.id); if(r.error) return aviso(r.error.message, true); await carregarListas(); aviso('Arquivo salvo.'); redesenha(); },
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
    if(linha.tipo === 'template'){ const tps = WA.templates.filter(t => t.ativo !== false && (!t.conta_id || t.conta_id === c.conta_id)); const t = tps.find(x => x.id === f.ptpl) || tps[0];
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
  'wa-part': async el => { const id = WA.sel, on = !!el.dataset.on;
    const l = on ? (WA.form.part || (document.querySelector('[data-wa-f=part]')||{}).value || '') : el.dataset.l;
    if(!l) return aviso('Escolha o colega.', true); el.disabled = true;
    const r = await sb.rpc('wa_participante', { p_conversa:id, p_login:l, p_incluir:on }); el.disabled = false;
    if(r.error) return aviso(r.error.message, true);
    const c = WA.conversas.find(x => x.id === id); if(c) c.participantes = r.data || [];
    WA.form.part = ''; aviso(on ? nomeLogin(l) + ' agora participa desta conversa.' : nomeLogin(l) + ' saiu da conversa.'); await recarregarConversa(id); },
  'wa-transferir': async el => { const id = WA.sel; const f = WA.form; el.disabled = true;
    const para = f.para !== undefined ? f.para : (document.querySelector('[data-wa-f=para]')||{}).value || '';
    if(await rpc('wa_transferir', { p_conversa:id, p_para:para, p_nota:f.obs||null }, para ? 'Conversa transferida para ' + nomeLogin(para) + '.' : 'Conversa devolvida para a fila.')){ WA.acao = null; await recarregarConversa(id); } else el.disabled = false; },
  'wa-encerrar': async el => { const id = WA.sel; const f = WA.form; if(!f.motivo) return aviso('Escolha o motivo do encerramento.', true); el.disabled = true;
    const cb = document.querySelector('[data-wa-aval]');
    if(cb && cb.checked){ if(await rpc('wa_pedir_avaliacao', { p_conversa:id })) await enviar({ conversa_id:id, texto:preencher(TEXTO_AVAL) }); }
    if(await rpc('wa_encerrar', { p_conversa:id, p_motivo:f.motivo, p_obs:f.obs||null }, 'Conversa encerrada.')){ await registrarAtendCrm(id); WA.acao = null; await recarregarConversa(id); } else el.disabled = false; },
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

/* =====================================================================
   Funções que faltavam em relação ao Megazap (07/12/2026)
   ===================================================================== */
const DIAS = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
const FORA_PADRAO = 'Olá, obrigado por seu contato. Deixe sua mensagem que responderemos assim que retornarmos no próximo expediente. 😊💚\n\nFuncionamento de segunda a sexta, das 8 às 17.';
const cfgPadrao = () => ({ horario:{ 1:[['08:00','17:00']], 2:[['08:00','17:00']], 3:[['08:00','17:00']], 4:[['08:00','17:00']], 5:[['08:00','17:00']] },
  fora_ativo:false, fora_msg:FORA_PADRAO, fora_intervalo_h:12, assinar:false, distribuir:false, triagem_ativa:false, triagem_msg:'', acesso:{}, ia_auto:false, ia_instrucoes:'', ia_max_respostas:6, _novo:true });
const depDe = c => c && c.departamento_id ? WA.deps.find(d => d.id === c.departamento_id) : null;
const online = l => WA.presenca.some(p => p.login === l && p.status === 'online' && Date.now() - new Date(p.visto_em).getTime() < 180e3);
const statusDe = l => { const p = WA.presenca.find(x => x.login === l); if(!p || Date.now() - new Date(p.visto_em).getTime() > 180e3) return 'offline'; return p.status; };
const ponto = l => { const s = statusDe(l); return `<i class="wa-pt ${s}" title="${s === 'online' ? 'Online' : s === 'ausente' ? 'Ausente' : 'Offline'}"></i>`; };

/* ---------- aviso de mensagem nova (som e notificação do navegador) ---------- */
let audioCtx = null;
function bip(){
  if(!WA.som) return;
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime; [0, 0.16].forEach((d, k) => { const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = k ? 1046 : 784; g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.25, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.14);
      o.connect(g).connect(audioCtx.destination); o.start(t + d); o.stop(t + d + 0.15); }); } catch(_){}
}
function notificar(c){
  if(c.status === 'encerrada' || c.bloqueado_em) return;
  if(c.atendente && c.atendente !== eu()) return;               // conversa de um colega: não avisa
  const vendo = c.id === WA.sel && document.hasFocus() && location.hash === '#conversas';
  if(vendo) return;
  bip();
  if(WA.som && 'Notification' in window && Notification.permission === 'granted' && (document.hidden || !document.hasFocus())){
    try { const n = new Notification(nomeConv(c), { body:(c.ultima_msg_texto || 'Nova mensagem').slice(0, 140), tag:'wa-' + c.id, icon:'/marca/simbolo.png' });
      n.onclick = () => { window.focus(); if(location.hash !== '#conversas') location.hash = '#conversas'; abrir(c.id); n.close(); }; } catch(_){}
  }
}

/* ---------- tarefas e recados ---------- */
async function recarregarTarefas(){
  const r = await sb.from('wa_tarefas').select('*').is('feita_em', null).order('prazo', { nullsFirst:false }).limit(500);
  if(!r.error){ WA.tarefas = r.data || []; redesenha(); }
}
function avisarTarefas(){
  WA.tarefas.filter(t => t.responsavel === eu() && t.prazo && new Date(t.prazo) <= new Date() && !WA.avisados['t' + t.id]).slice(0, 3).forEach(t => {
    WA.avisados['t' + t.id] = true; aviso(`📋 Tarefa vencida: ${t.titulo}`); });
}
const tarefasDe = id => WA.tarefas.filter(t => t.conversa_id === id);
const recadosNaoLidos = () => WA.recados.filter(r => r.de !== eu() && (!r.para || r.para === eu()) && !(r.lido_por || []).includes(eu())).length;

function telaTarefas(){
  const f = WA.form, minhas = WA.filtroTar !== 'todas';
  const lista = WA.tarefas.filter(t => !minhas || t.responsavel === eu());
  const conv = id => WA.conversas.find(c => c.id === id);
  return `<div class="wa-rel">
    <div class="wa-disp-cab"><div><h3>Tarefas</h3><p class="wa-nota">Coisas para fazer, com prazo e responsável. Quem é responsável recebe aviso quando vence.</p></div>
      <div class="wa-filtros wa-rel-per"><button class="${minhas?'on':''}" data-act="wa-tar-filtro" data-v="minhas">Minhas</button><button class="${!minhas?'on':''}" data-act="wa-tar-filtro" data-v="todas">Da equipe</button></div></div>
    ${formTarefa(null)}
    ${lista.length ? `<div class="wa-tabwrap"><table class="wa-tab"><thead><tr><th></th><th>Tarefa</th><th>Prazo</th><th>Responsável</th><th>Conversa</th><th></th></tr></thead><tbody>
      ${lista.map(t => { const c = conv(t.conversa_id), venc = t.prazo && new Date(t.prazo) <= new Date();
        return `<tr><td><input type="checkbox" data-act="wa-tar-feita" data-id="${t.id}" aria-label="Concluir"></td><td><b>${esc(t.titulo)}</b>${t.descricao ? `<br><small>${esc(t.descricao)}</small>` : ''}</td>
        <td class="${venc ? 'venc' : ''}">${t.prazo ? quando(t.prazo) : '—'}</td><td>${esc(nomeLogin(t.responsavel))}</td>
        <td>${c ? `<button class="lnk" data-act="wa-abrir-lista" data-id="${c.id}">${esc(nomeConv(c))}</button>` : ''}</td><td><button class="lnk" data-act="wa-tar-apagar" data-id="${t.id}">Apagar</button></td></tr>`; }).join('')}</tbody></table></div>`
      : '<p class="wa-nota">Nenhuma tarefa pendente.</p>'}</div>`;
}
function formTarefa(convId){
  const f = WA.form;
  return `<div class="wa-grade wa-tar-nova">
    <label>Nova tarefa<input data-wa-f="ttitulo" value="${esc(f.ttitulo||'')}" maxlength="120" placeholder="Ex.: conferir averbação no banco"></label>
    <label>Prazo<input type="datetime-local" data-wa-f="tprazo" value="${esc(f.tprazo||'')}"></label>
    ${WA.equipe.length > 1 ? `<label>Responsável<select data-wa-f="tresp">${WA.equipe.map(p => `<option value="${esc(p.login)}"${(f.tresp||eu())===p.login?' selected':''}>${esc(p.nome)}${p.login===eu()?' (eu)':''}</option>`).join('')}</select></label>` : ''}
    <label>Detalhes (opcional)<input data-wa-f="tdesc" value="${esc(f.tdesc||'')}" maxlength="300"></label>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-tar-salvar"${convId ? ` data-conv="${convId}"` : ''}>Adicionar tarefa</button></div></div>`;
}
function telaRecados(){
  const ms = WA.recados.slice(-150);
  return `<div class="wa-rel wa-recados">
    <div class="wa-disp-cab"><div><h3>Recados da equipe</h3><p class="wa-nota">Chat interno: o cliente não vê. Mande para todos ou para uma pessoa.</p></div>
      <div class="wa-online">${WA.equipe.map(p => `<span>${ponto(p.login)} ${esc(p.nome)}</span>`).join('')}</div></div>
    <div class="wa-msgs wa-rec-lista">${ms.length ? ms.map(r => `<div class="wa-b ${r.de === eu() ? 'saida' : 'entrada'}"><small class="tag">${esc(nomeLogin(r.de))} → ${r.para ? esc(nomeLogin(r.para)) : 'todos'}</small><p>${esc(r.texto).replace(/\n/g,'<br>')}</p><small class="h">${quando(r.criado_em)}</small></div>`).join('') : '<p class="wa-vazio">Nenhum recado ainda.</p>'}</div>
    <div class="wa-digitar"><select data-wa-f="rpara" aria-label="Para"><option value="">Para todos</option>${WA.equipe.filter(p => p.login !== eu()).map(p => `<option value="${esc(p.login)}"${WA.form.rpara===p.login?' selected':''}>${esc(p.nome)}</option>`).join('')}</select>
      <textarea rows="2" data-wa-f="rtexto" placeholder="Escreva o recado">${esc(WA.form.rtexto||'')}</textarea><button class="btn pri" data-act="wa-rec-enviar">Enviar</button></div></div>`;
}

/* ---------- emoji, reagir, responder, encaminhar, contato, botões ---------- */
const EMOJIS = '😀 😃 😄 😁 😊 🙂 😉 😍 🥰 😘 😅 😂 🤣 😇 🤗 🤔 😐 😕 😢 😭 😡 🙏 👍 👎 👏 🙌 💪 👊 🤝 👋 ✌️ 👌 ☝️ 👉 👀 ❤️ 💚 💙 💛 🧡 💜 ✅ ❌ ⚠️ ❗ ❓ ⭐ 🔥 🎉 🎁 💰 💵 💳 🏦 📄 📎 📷 📞 📲 ⏰ 📅 🕗 🏠 🚗 ✍️'.split(' ');
const REACOES = ['👍','❤️','😂','😮','😢','🙏'];
// Janela de emojis e figurinhas, no formato do WhatsApp Web: categorias no topo, busca, Recentes, emojis maiores
const EMO_CAT = [
  ['rec', 'Recentes', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', ''],
  ['smi', 'Smileys e pessoas', '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8"/><path d="M9 9.5h.01M15 9.5h.01"/>',
    '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 ☺️ 😚 😙 🥲 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 🥸 😎 🤓 🧐 😕 😟 🙁 ☹️ 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖 😺 😸 😹 😻 😼 😽 🙀 😿 😾 🙈 🙉 🙊 💋 💌 💘 💝 💖 💗 💓 💞 💕 💟 ❣️ 💔 ❤️ 🧡 💛 💚 💙 💜 🤎 🖤 🤍 💯 💢 💥 💫 💦 💨 💬 💭 💤 👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 🖕 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 🧠 👀 👁️ 👄 👶 🧒 👦 👧 🧑 👱 👨 🧔 👩 🧓 👴 👵 🙍 🙎 🙅 🙆 💁 🙋 🙇 🤦 🤷 🧑‍💼 👨‍💼 👩‍💼 🧑‍⚕️ 👮 🕵️ 💂 👷 🤴 👸 👰 🤵 🤰 🎅 🤶 🦸 🧙 🧚 💆 💇 🚶 🏃 💃 🕺 👯 🧘 👪 👫 👬 👭 💏 💑 🗣️ 👤 👥'],
  ['ani', 'Animais e natureza', '<path d="M6 11a2 2 0 1 0 0-.01M10 7a2 2 0 1 0 0-.01M14 7a2 2 0 1 0 0-.01M18 11a2 2 0 1 0 0-.01"/><path d="M8 18c0-3 2-5 4-5s4 2 4 5c0 1.5-2 2-4 1-2 1-4 .5-4-1z"/>',
    '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🐤 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐜 🐢 🐍 🦎 🐙 🦑 🦀 🐠 🐟 🐬 🐳 🐋 🦈 🐊 🐅 🐆 🦓 🦍 🐘 🦛 🦏 🐪 🦒 🦘 🐃 🐄 🐎 🐖 🐏 🐑 🐐 🦌 🐕 🐩 🐈 🐓 🦃 🦚 🦜 🕊️ 🐇 🦝 🦨 🦡 🐿️ 🦔 🐾 🌵 🎄 🌲 🌳 🌴 🌱 🌿 ☘️ 🍀 🍃 🍂 🍁 🍄 🌾 💐 🌷 🌹 🥀 🌺 🌸 🌼 🌻 🌞 🌝 🌛 🌚 🌕 🌙 🌎 🪐 💫 ⭐ 🌟 ✨ ⚡ ☄️ 💥 🔥 🌪️ 🌈 ☀️ 🌤️ ⛅ 🌥️ ☁️ 🌦️ 🌧️ ⛈️ 🌩️ 🌨️ ❄️ ☃️ ⛄ 🌬️ 💨 💧 💦 ☔ 🌊'],
  ['com', 'Comidas e bebidas', '<path d="M5 10h12v4a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z"/><path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H16M9 4v3M12 3v4"/>',
    '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑 🥦 🥬 🥒 🌶️ 🌽 🥕 🧄 🧅 🥔 🍠 🥐 🥯 🍞 🥖 🥨 🧀 🥚 🍳 🧈 🥞 🧇 🥓 🥩 🍗 🍖 🌭 🍔 🍟 🍕 🥪 🥙 🧆 🌮 🌯 🥗 🥘 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🍤 🍙 🍚 🍘 🍥 🥠 🍢 🍡 🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🌰 🥜 🍯 🥛 🍼 ☕ 🍵 🧃 🥤 🍶 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🧉 🍾 🧊 🥄 🍴 🍽️'],
  ['ati', 'Atividades', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3v18M5.6 5.6c3.5 3.5 3.5 9.3 0 12.8M18.4 5.6c-3.5 3.5-3.5 9.3 0 12.8"/>',
    '⚽ 🏀 🏈 ⚾ 🥎 🎾 🏐 🏉 🥏 🎱 🏓 🏸 🏒 🏑 🥍 🏏 🥅 ⛳ 🏹 🎣 🥊 🥋 🎽 🛹 ⛸️ 🥌 🎿 ⛷️ 🏂 🏋️ 🤼 🤸 ⛹️ 🤺 🤾 🏌️ 🏇 🧘 🏄 🏊 🤽 🚣 🧗 🚵 🚴 🏆 🥇 🥈 🥉 🏅 🎖️ 🎗️ 🎫 🎟️ 🎪 🤹 🎭 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🎷 🎺 🎸 🎻 🎲 ♟️ 🎯 🎳 🎮 🎰 🧩 🎉 🎊 🎈 🎁 🎀 🎄 🎃 🎆 🎇'],
  ['via', 'Viagens e lugares', '<path d="M5 16V9l2-4h10l2 4v7"/><path d="M3 16h18v3H3zM7 19v2M17 19v2M5 11h14"/>',
    '🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🛻 🚚 🚛 🚜 🛵 🏍️ 🚲 🛴 🚨 🚔 🚍 🚘 🚖 🚡 🚠 🚟 🚃 🚋 🚞 🚝 🚄 🚅 🚈 🚂 🚆 🚇 🚊 🚉 ✈️ 🛫 🛬 💺 🚁 🚀 🛸 ⛵ 🚤 🛥️ 🛳️ ⛴️ 🚢 ⚓ ⛽ 🚧 🚦 🚥 🗺️ 🗿 🗽 🗼 🏰 🏯 🏟️ 🎡 🎢 🎠 ⛲ ⛱️ 🏖️ 🏝️ 🏜️ 🌋 ⛰️ 🏔️ 🏕️ ⛺ 🏠 🏡 🏘️ 🏚️ 🏗️ 🏭 🏢 🏬 🏣 🏤 🏥 🏦 🏨 🏪 🏫 🏩 💒 🏛️ ⛪ 🕌 🕍 🌅 🌄 🌠 🎇 🎆 🌇 🌆 🏙️ 🌃 🌌 🌉 🌁'],
  ['obj', 'Objetos', '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>',
    '⌚ 📱 📲 💻 ⌨️ 🖥️ 🖨️ 🖱️ 💽 💾 💿 📀 📷 📸 📹 🎥 📞 ☎️ 📟 📠 📺 📻 🎙️ ⏰ ⏱️ ⏲️ 🕰️ ⌛ ⏳ 📡 🔋 🔌 💡 🔦 🕯️ 🧯 💸 💵 💴 💶 💷 🪙 💰 💳 🧾 💎 ⚖️ 🧰 🔧 🔨 ⚒️ 🛠️ ⛏️ 🔩 ⚙️ 🧱 ⛓️ 🧲 🔫 💣 🔪 🗡️ ⚔️ 🛡️ 🔮 💈 💊 💉 🩸 🧬 🌡️ 🧹 🧺 🧻 🚽 🚿 🛁 🧼 🔑 🗝️ 🚪 🛋️ 🛏️ 🧸 🖼️ 🛍️ 🛒 🎁 🎈 🎏 🎀 ✉️ 📩 📨 📧 💌 📥 📤 📦 🏷️ 📪 📫 📬 📭 📮 📜 📃 📄 📑 🧾 📊 📈 📉 🗒️ 🗓️ 📆 📅 🗑️ 📇 🗃️ 🗳️ 🗄️ 📋 📁 📂 🗂️ 🗞️ 📰 📓 📔 📒 📕 📗 📘 📙 📚 📖 🔖 🧷 🔗 📎 🖇️ 📐 📏 🧮 📌 📍 ✂️ 🖊️ 🖋️ ✒️ 🖌️ 🖍️ 📝 ✏️ 🔍 🔎 🔏 🔐 🔒 🔓'],
  ['sim', 'Símbolos', '<path d="M5 5l6 6M11 5l-6 6M14 8h6M17 5v6M5 16h6M5 19h6M14 14l6 6M20 14l-6 6"/>',
    '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 ☮️ ✝️ ☪️ 🕉️ ☸️ ✡️ 🔯 ☯️ ☦️ 🛐 ⛎ ♈ ♉ ♊ ♋ ♌ ♍ ♎ ♏ ♐ ♑ ♒ ♓ 🆔 ⚛️ 🉑 ☢️ ☣️ 📴 📳 🈶 🆚 💮 🉐 ㊙️ ㊗️ 🅰️ 🅱️ 🆎 🆑 🅾️ 🆘 ❌ ⭕ 🛑 ⛔ 📛 🚫 💯 💢 ♨️ 🚷 🚯 🚳 🚱 🔞 📵 🚭 ❗ ❕ ❓ ❔ ‼️ ⁉️ 🔅 🔆 〽️ ⚠️ 🚸 🔱 ⚜️ 🔰 ♻️ ✅ 🈯 💹 ❇️ ✳️ ❎ 🌐 💠 Ⓜ️ 🌀 💤 🏧 🚾 ♿ 🅿️ 🛗 🚹 🚺 🚼 🚻 🚮 🎦 📶 🈁 🔣 ℹ️ 🔤 🔡 🔠 🆖 🆗 🆙 🆒 🆕 🆓 0️⃣ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣ 9️⃣ 🔟 🔢 #️⃣ *️⃣ ▶️ ⏸️ ⏯️ ⏹️ ⏺️ ⏭️ ⏮️ ⏩ ⏪ ⏫ ⏬ ◀️ 🔼 🔽 ➡️ ⬅️ ⬆️ ⬇️ ↗️ ↘️ ↙️ ↖️ ↕️ ↔️ ↪️ ↩️ ⤴️ ⤵️ 🔀 🔁 🔂 🔄 🔃 🎵 🎶 ➕ ➖ ➗ ✖️ 💲 💱 ™️ ©️ ®️ 〰️ ➰ ➿ 🔚 🔙 🔛 🔝 🔜 ✔️ ☑️ 🔘 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟤 🔺 🔻 🔸 🔹 🔶 🔷 🔳 🔲 ▪️ ▫️ ◾ ◽ ◼️ ◻️ 🟥 🟧 🟨 🟩 🟦 🟪 ⬛ ⬜ 🟫 🔈 🔇 🔉 🔊 🔔 🔕 📣 📢 💬 💭 🗯️ ♠️ ♣️ ♥️ ♦️ 🃏 🎴 🀄 🕐 🕑 🕒 🕓 🕔 🕕 🕖 🕗 🕘 🕙 🕚 🕛'],
  ['ban', 'Bandeiras', '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>',
    '🏁 🚩 🎌 🏴 🏳️ 🏳️‍🌈 🇧🇷 🇵🇹 🇦🇷 🇺🇾 🇵🇾 🇨🇱 🇧🇴 🇵🇪 🇨🇴 🇻🇪 🇲🇽 🇺🇸 🇨🇦 🇬🇧 🇪🇸 🇫🇷 🇮🇹 🇩🇪 🇳🇱 🇧🇪 🇨🇭 🇯🇵 🇨🇳 🇰🇷 🇮🇳 🇦🇴 🇲🇿 🇿🇦 🇮🇱 🇦🇺 🇪🇺 🇺🇳'],
];
// Palavras para a busca (português)
const EMO_PAL = {'😀':'feliz sorriso','😃':'feliz sorriso','😄':'feliz sorriso','😁':'sorriso dentes','😆':'risada rindo','😅':'suor ufa','🤣':'rindo risada kkk','😂':'rindo chorando risada kkk','🙂':'sorriso','😉':'piscada','😊':'feliz corado','😇':'anjo','🥰':'amor apaixonado','😍':'amor apaixonado olhos coração','🤩':'estrela uau','😘':'beijo','😋':'delicia gostoso','😜':'brincadeira lingua','🤑':'dinheiro','🤗':'abraço','🤭':'ops','🤫':'silencio','🤔':'pensando duvida','😐':'serio neutro','😏':'malicia','😒':'chateado','🙄':'revirando olhos','😬':'nervoso','😌':'aliviado','😔':'triste pensativo','😴':'dormindo sono','😷':'doente mascara','🤒':'doente febre','🤢':'enjoado','🥵':'calor','🥶':'frio','🤯':'cabeça explodindo chocado','🥳':'festa aniversario','😎':'legal oculos','🤓':'nerd','😕':'confuso','😟':'preocupado','😮':'surpreso uau','😳':'vergonha','🥺':'por favor pidão','😢':'triste chorando','😭':'chorando muito triste','😱':'medo grito','😞':'decepcionado','😩':'cansado','😤':'bravo','😡':'raiva bravo','🤬':'xingando raiva','👋':'tchau oi aceno','👌':'ok perfeito','✌️':'paz vitoria','🤞':'sorte dedos cruzados','👉':'apontar direita','👇':'baixo','☝️':'atenção um','👍':'joinha legal positivo ok','👎':'negativo ruim','👏':'palmas parabens','🙌':'aleluia comemorar','🤝':'acordo aperto de mão negocio','🙏':'por favor obrigado reza amém','💪':'força forte','👀':'olhos olhando','❤️':'coração amor vermelho','💔':'coração partido','💯':'cem perfeito','🔥':'fogo top','🎉':'festa parabens comemoração','🎂':'bolo aniversario','🎁':'presente','💰':'dinheiro saco','💵':'dinheiro nota','💸':'dinheiro voando gasto','💳':'cartão credito','🏦':'banco','📄':'documento','📎':'anexo clipe','📷':'foto camera','📞':'telefone ligar','📲':'celular','⏰':'despertador hora','📅':'calendario data','✅':'certo ok feito','❌':'errado não','⚠️':'atenção aviso','❗':'importante exclamação','❓':'pergunta duvida','⭐':'estrela','✨':'brilho','🏠':'casa','🚗':'carro','✍️':'escrevendo assinar','🤦':'facepalm','🤷':'sei lá','☕':'cafe','🍺':'cerveja','🇧🇷':'brasil','📝':'anotar escrever','🔒':'cadeado seguro','🔑':'chave','📈':'grafico subindo','📊':'grafico','🕗':'relogio hora','👶':'bebê','👴':'idoso avô','👵':'idosa avó','💼':'trabalho'};
const emoRecentes = () => { try { return JSON.parse(localStorage.getItem('wa-emo-rec') || '[]'); } catch(_){ return []; } };
const emoGuardar = e => { try { localStorage.setItem('wa-emo-rec', JSON.stringify([e, ...emoRecentes().filter(x => x !== e)].slice(0, 36))); } catch(_){} };
const emoBotoes = l => l.map(e => `<button type="button" data-act="wa-emoji-por" data-v="${e}" title="${esc(EMO_PAL[e] || '')}">${e}</button>`).join('');
function emoGrade(q){
  q = semAcento((q || '').trim().toLowerCase());
  if(q){ const vistos = new Set(), l = []; EMO_CAT.slice(1).forEach(c => c[3].split(' ').forEach(e => { if(!vistos.has(e) && (semAcento(EMO_PAL[e] || '').includes(q) || semAcento(c[1].toLowerCase()).includes(q))){ vistos.add(e); l.push(e); } }));
    return l.length ? `<div class="wa-emo-g">${emoBotoes(l)}</div>` : '<p class="wa-nota" style="padding:12px">Nenhum emoji encontrado.</p>'; }
  const rec = emoRecentes();
  return EMO_CAT.map(([k, t, , l]) => { const lista = k === 'rec' ? rec : l.split(' '); if(!lista.length) return '';
    return `<h4 id="wa-emo-${k}">${t}</h4><div class="wa-emo-g">${emoBotoes(lista)}</div>`; }).join('');
}
const painelEmoji = () => { if(!WA.emoji) return ''; const fig = WA.temFig && WA.emojiAba === 'fig';
  const rodape = WA.temFig ? `<div class="wa-emo-rod" role="tablist"><button role="tab" class="${fig ? '' : 'on'}" aria-selected="${!fig}" data-act="wa-emoji-aba" data-v="emoji" title="Emojis">😊</button><button role="tab" class="${fig ? 'on' : ''}" aria-selected="${fig}" data-act="wa-emoji-aba" data-v="fig" title="Figurinhas"><svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 3.6 17.25L21 14.85A9 9 0 0 0 12 3z"/><path d="M15.6 20.25V17.4a2.55 2.55 0 0 1 2.55-2.55H21"/></svg></button></div>` : '';
  if(fig){ const fs = WA.figurinhas || []; requestAnimationFrame(carregarImgs);
    return `<div class="wa-emo-pop fig" role="dialog" aria-label="Figurinhas"><div class="wa-emo-topo"><b>Figurinhas da equipe</b><button class="lnk" data-act="wa-emoji" aria-label="Fechar">✕</button></div>
      <div class="wa-emo-corpo"><div class="wa-figs2"><label class="wa-fig-nova" title="Salvar uma imagem como figurinha"><span>+</span><small>Nova figurinha</small><input type="file" accept="image/*" data-wa-fig-nova hidden></label>${fs.map(f => `<span class="wa-fig"><button data-act="wa-fig-enviar" data-id="${f.id}" title="${esc(f.nome || 'Enviar figurinha')}"${WA.enviando ? ' disabled' : ''}><img data-wa-img="${esc(f.caminho)}" src="${esc(WA.urls[f.caminho]||'')}" alt="${esc(f.nome||'figurinha')}"></button>${f.criado_por === eu() || podeEquipe() ? `<button class="wa-fig-x" data-act="wa-fig-apagar" data-id="${f.id}" aria-label="Apagar figurinha" title="Apagar">×</button>` : ''}</span>`).join('')}</div>
      ${fs.length ? '' : '<p class="wa-nota" style="padding:8px 4px">Nenhuma figurinha salva ainda. Use "+ Nova figurinha" ou a ⭐ numa figurinha que o cliente mandou.</p>'}</div>${rodape}</div>`; }
  return `<div class="wa-emo-pop" role="dialog" aria-label="Emojis"><nav class="wa-emo-cats">${EMO_CAT.map(([k, t, ic]) => `<button type="button" data-act="wa-emo-cat" data-v="${k}" title="${t}" aria-label="${t}"><svg viewBox="0 0 24 24">${ic}</svg></button>`).join('')}</nav>
    <div class="wa-emo-busca"><input type="search" id="wa-emo-q" data-wa-emo-q placeholder="Pesquisar emoji" value="${esc(WA.emoQ || '')}" autocomplete="off"></div>
    <div class="wa-emo-corpo" data-wa-emo-corpo>${emoGrade(WA.emoQ)}</div>${rodape}</div>`; };
const reacoesDe = id => { const m = {}; (WA.msgs[id]||[]).filter(x => x.tipo === 'reaction' && x.responde_a && x.texto).forEach(x => { (m[x.responde_a] = m[x.responde_a] || []).push(x); }); return m; };
const porWamid = (id, w) => w ? (WA.msgs[id]||[]).find(x => x.wamid === w) : null;
const resumoMsg = m => !m ? 'mensagem' : m.midia && m.midia.nome ? '📎 ' + m.midia.nome : (textoMsg(m) || '').slice(0, 120) || ({ image:'📷 Imagem', audio:'🎤 Áudio', video:'🎬 Vídeo', document:'📄 Documento' })[m.tipo] || 'mensagem';
function inserirNoTexto(txt){
  const t = document.querySelector('[data-wa-txt]'); if(!t) return;
  const p = t.selectionStart ?? t.value.length; t.value = t.value.slice(0, p) + txt + t.value.slice(t.selectionEnd ?? p);
  WA.rascunho[WA.sel] = t.value; t.focus(); t.setSelectionRange(p + txt.length, p + txt.length);
}
function painelContato(c){
  const f = WA.form, q = (f.cq || '').trim().toLowerCase(), qd = q.replace(/\D/g,'');
  const cs = q.length < 2 ? [] : Object.values(st().clientes || {}).filter(x => (x.nome||'').toLowerCase().includes(q) || (qd.length >= 4 && foneCliente(x).includes(qd))).slice(0, 8);
  return `<div class="wa-painel"><b>Enviar contato</b><small>Vai como cartão de contato no WhatsApp do cliente.</small>
    <label>Buscar cliente do CRM<input data-wa-f="cq" data-wa-redraw value="${esc(f.cq||'')}" placeholder="nome ou telefone"></label>
    ${cs.map(x => `<button class="lnk" data-act="wa-ctt-escolher" data-nome="${esc(x.nome||'')}" data-fone="${esc(foneCliente(x))}">${esc(x.nome||'')} · ${esc(fone(foneCliente(x)))}</button>`).join('')}
    <div class="wa-grade"><label>Nome<input data-wa-f="cnome" value="${esc(f.cnome||'')}"></label><label>Telefone<input data-wa-f="cfone" value="${esc(f.cfone||'')}" placeholder="(35) 99999-9999"></label></div>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-ctt-enviar">Enviar contato</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
}
function painelBotoes(){
  const f = WA.form; const bs = f.botoes || ['', ''];
  return `<div class="wa-painel"><b>Mensagem com botões</b><small>Até 3 opções viram botões; de 4 a 10 viram uma lista. A resposta do cliente chega como texto. Só dentro da janela de 24h.</small>
    <textarea rows="2" data-wa-f="btexto" placeholder="Ex.: Qual é o seu convênio?">${esc(f.btexto||'')}</textarea>
    <div class="wa-grade">${bs.map((b, i) => `<label>Opção ${i+1}<input data-wa-bt="${i}" value="${esc(b)}" maxlength="${bs.length > 3 ? 24 : 20}"></label>`).join('')}</div>
    <div class="wa-acoes">${bs.length < 10 ? `<button class="btn" data-act="wa-bt-mais">+ Opção</button>` : ''}<button class="btn pri" data-act="wa-bt-enviar">Enviar</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
}
function painelEncaminhar(){
  const f = WA.form, q = (f.eq || '').trim().toLowerCase(), m = (WA.msgs[WA.sel]||[]).find(x => x.id === f.msg);
  const cs = WA.conversas.filter(c => c.id !== WA.sel && c.status !== 'encerrada' && !c.bloqueado_em && (!q || nomeConv(c).toLowerCase().includes(q) || c.wa_id.includes(q.replace(/\D/g,'') || '#'))).slice(0, 12);
  return `<div class="wa-painel"><b>Encaminhar mensagem</b><small>${esc(resumoMsg(m))}</small>
    <label>Para qual conversa<input data-wa-f="eq" data-wa-redraw value="${esc(f.eq||'')}" placeholder="buscar nome ou telefone"></label>
    <div class="wa-enc">${cs.map(c => `<button class="btn${f.para===c.id?' pri':''}" data-act="wa-enc-para" data-id="${c.id}" title="${janelaAberta(c) ? '' : 'Janela de 24h fechada: só modelo'}">${esc(nomeConv(c))}${janelaAberta(c) ? '' : ' 🔒'}</button>`).join('') || '<small>Nenhuma conversa aberta com esse nome.</small>'}</div>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-enc-enviar"${f.para ? '' : ' disabled'}>Encaminhar</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
}
/* ---------- ligar a conversa a um cliente do CRM e retomar as atividades dele ---------- */
const soDig = x => String(x || '').replace(/\D/g, '');
const cpfCurto = c => { const d = soDig(c); return d.length === 11 ? `***.${d.slice(3,6)}.${d.slice(6,9)}-**` : ''; };
function buscarClientes(q){
  const t = (q || '').trim().toLowerCase(), d = soDig(q); if(t.length < 2) return [];
  return Object.values(st().clientes || {}).filter(c => (c.nome || '').toLowerCase().includes(t)
    || (d.length >= 4 && (soDig(c.cpf).includes(d) || soDig(foneCliente(c)).includes(d)))).slice(0, 10);
}
function painelCliente(c){
  const f = WA.form, atual = c.cliente_id && (st().clientes || {})[c.cliente_id];
  const pelo = buscarClientes(f.cliq == null ? fone(c.wa_id) : f.cliq);
  return `<div class="wa-painel"><b>${atual ? 'Trocar o cliente desta conversa' : 'Ligar a um cliente do CRM'}</b>
    <small>Depois de ligado, a conversa mostra as propostas, o retorno agendado e as tarefas do cliente, e as próximas conversas deste número já chegam ligadas a ele.</small>
    ${atual ? `<div class="wa-faixa cinza wa-faixa-rt"><span>Ligada a <b>${esc(atual.nome || '')}</b> ${cpfCurto(atual.cpf)}</span><span><button class="lnk" data-act="wa-cli-desligar">Desligar</button></span></div>` : ''}
    <label>Buscar por nome, CPF ou telefone<input data-wa-f="cliq" data-wa-redraw value="${esc(f.cliq == null ? (foneReal(c.wa_id) ? fone(c.wa_id) : '') : f.cliq)}" placeholder="Ex.: Maria, 123.456 ou 35 99999"></label>
    <div class="wa-enc">${pelo.map(x => `<button class="btn${x.id === c.cliente_id ? ' pri' : ''}" data-act="wa-cli-escolher" data-id="${esc(x.id)}">${esc(x.nome || 'Sem nome')} <small>${cpfCurto(x.cpf)} ${esc(fone(foneCliente(x)))}</small></button>`).join('') || '<small>Nenhum cliente encontrado. Digite pelo menos 2 letras do nome ou 4 números do CPF ou telefone.</small>'}</div>
    <div class="wa-acoes">${typeof gravar === 'function' ? `<button class="btn" data-act="wa-acao" data-v="dados">+ Cadastrar cliente novo</button>` : ''}<button class="btn" data-act="wa-acao" data-v="">Fechar</button></div></div>`;
}
// Figurinhas salvas pela equipe (todo mundo vê; clique envia)
function painelFigurinhas(junto){
  const fs = WA.figurinhas || [];
  requestAnimationFrame(carregarImgs);
  return `<div class="wa-painel"><b>Figurinhas da equipe</b><small>Clique para enviar. Para salvar uma nova, escolha uma imagem (ela vira figurinha quadrada) ou use ⭐ numa figurinha que o cliente mandou.</small>
    <div class="wa-figs">${fs.map(f => `<span class="wa-fig"><button data-act="wa-fig-enviar" data-id="${f.id}" title="${esc(f.nome || 'Enviar figurinha')}"${WA.enviando ? ' disabled' : ''}><img data-wa-img="${esc(f.caminho)}" src="${esc(WA.urls[f.caminho]||'')}" alt="${esc(f.nome||'figurinha')}"></button>${f.criado_por === eu() || podeEquipe() ? `<button class="wa-fig-x" data-act="wa-fig-apagar" data-id="${f.id}" title="Apagar figurinha" aria-label="Apagar figurinha">×</button>` : ''}</span>`).join('') || '<small>Nenhuma figurinha salva ainda.</small>'}</div>
    <div class="wa-acoes"><label class="btn">+ Nova figurinha<input type="file" accept="image/*" data-wa-fig-nova hidden></label><button class="btn" data-act="${junto ? 'wa-emoji' : 'wa-acao'}" data-v="">Fechar</button></div></div>`;
}
// Qualquer imagem vira WebP 512x512 (transparente nas bordas), como o WhatsApp exige; tenta caber em 100 KB
async function paraFigurinha(blob){
  const img = await new Promise((ok, erro) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => erro(new Error('Imagem inválida.')); i.src = URL.createObjectURL(blob); });
  const cv = document.createElement('canvas'); cv.width = cv.height = 512; const g = cv.getContext('2d');
  const k = Math.min(512 / img.width, 512 / img.height), w = img.width * k, h = img.height * k;
  g.drawImage(img, (512 - w) / 2, (512 - h) / 2, w, h); URL.revokeObjectURL(img.src);
  for(const q of [0.9, 0.75, 0.6, 0.45, 0.3]){
    const b = await new Promise(ok => cv.toBlob(ok, 'image/webp', q));
    if(!b || b.type !== 'image/webp') throw new Error('Este navegador não gera figurinhas. Use o Chrome.');
    if(b.size <= 100 * 1024 || q === 0.3) return b;
  }
}
async function salvarFigurinha(blob, nome){
  const emp = (WA.contas[0]||{}).empresa_id; if(!emp) return aviso('Recarregue a página.', true);
  let webp; try { webp = blob.type === 'image/webp' && blob.size <= 500 * 1024 ? blob : await paraFigurinha(blob); } catch(e){ return aviso(e.message, true); }
  const caminho = `${emp}/figurinhas/${Date.now()}-${Math.random().toString(36).slice(2,8)}.webp`;
  const up = await sb.storage.from('whatsapp').upload(caminho, webp, { contentType:'image/webp', upsert:false });
  if(up.error) return aviso('Não foi possível salvar: ' + up.error.message, true);
  const r = await sb.from('wa_figurinhas').insert({ caminho, nome: (nome || '').slice(0, 80) || null }).select().single();
  if(r.error){ sb.storage.from('whatsapp').remove([caminho]); return aviso(r.error.message, true); }
  WA.figurinhas = [r.data, ...(WA.figurinhas || [])]; aviso('Figurinha salva para a equipe.'); redesenha();
}
// Editar (ou cadastrar) o cliente sem sair da conversa: nome, CPF, nascimento, convênio, e-mail, telefones e anotações
function painelDados(c){
  const cli = c.cliente_id && (st().clientes || {})[c.cliente_id], f = WA.form;
  if(!('nome' in f)){ const x = cli || {};
    Object.assign(f, { nome: x.nome || (/^[\d()\s+-]*$/.test(c.nome_contato || '') ? '' : c.nome_contato || ''), cpf: x.cpf || '', nascimento: x.nascimento || '', convenio: x.convenio || '', email: x.email || '',
      fones: (Array.isArray(x.contatos) && x.contatos.length ? x.contatos.map(t => t.numero) : (x.telefones || [])).filter(Boolean).map(n => fone(n)).join(', ') || fone(c.wa_id), obs: x.obs || '' }); }
  const convs = (typeof cad === 'function' && cad().convenios) || ['INSS','SIAPE'];
  const nomeConv = v => typeof v === 'string' ? v : (v && (v.nome || v.id)) || '';
  return `<div class="wa-painel"><b>${cli ? 'Dados do cliente' : 'Cadastrar cliente novo'}</b><small>${cli ? 'Salva direto na ficha do cliente no CRM. Os outros campos da ficha continuam como estão.' : 'O cliente é criado no CRM e já fica ligado a esta conversa.'}</small>
    <div class="wa-grade"><label>Nome<input data-wa-f="nome" value="${esc(f.nome)}"></label><label>CPF<input data-wa-f="cpf" inputmode="numeric" value="${esc(f.cpf)}" placeholder="000.000.000-00"></label>
    <label>Nascimento<input type="date" data-wa-f="nascimento" value="${esc(f.nascimento)}"></label>
    <label>Convênio<select data-wa-f="convenio"><option value="">Selecione</option>${convs.map(nomeConv).filter(Boolean).map(v => `<option${v === f.convenio ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
    <label>E-mail<input type="email" data-wa-f="email" value="${esc(f.email)}"></label><label>Telefones (separe por vírgula)<input data-wa-f="fones" value="${esc(f.fones)}"></label></div>
    <label>Anotações<textarea rows="3" data-wa-f="obs" placeholder="Observações da ficha do cliente">${esc(f.obs)}</textarea></label>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-dados-salvar">${cli ? 'Salvar' : 'Cadastrar e ligar'}</button>${cli ? `<button class="btn" data-act="wa-ver-cliente" data-id="${esc(cli.id)}">Abrir ficha completa</button>` : ''}<button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
}
async function salvarDados(el){
  const c = WA.conversas.find(x => x.id === WA.sel); if(!c || typeof gravar !== 'function') return;
  const f = WA.form, todos = st().clientes || {}, antigo = (c.cliente_id && todos[c.cliente_id]) || null;
  const nome = (f.nome || '').trim(), cpf = (f.cpf || '').replace(/\D/g, '');
  if(!nome) return aviso('Informe o nome do cliente.', true);
  const valido = cpf.length === 14 ? (typeof cnpjValido !== 'function' || cnpjValido(cpf)) : cpf.length === 11 && (typeof cpfValido !== 'function' || cpfValido(cpf));
  if(cpf && !valido) return aviso('CPF inválido. Confira os 11 dígitos.', true);
  if(!cpf && !antigo) return aviso('Informe o CPF para cadastrar o cliente.', true);
  const dup = cpf && Object.values(todos).find(x => x.id !== (antigo && antigo.id) && String(x.cpf || '').replace(/\D/g, '') === cpf);
  if(dup) return aviso('Já existe um cliente com este CPF: ' + dup.nome + '. Use "Ligar a um cliente" para escolher ele.', true);
  const nums = String(f.fones || '').split(/[,;\n]/).map(x => x.replace(/\D/g, '')).filter(x => x.length >= 10).map(x => x.length > 11 && x.startsWith('55') ? x.slice(2) : x);
  const velhos = antigo && Array.isArray(antigo.contatos) ? antigo.contatos : [];
  const contatos = [...new Set(nums)].map(n => velhos.find(t => String(t.numero).replace(/\D/g, '') === n) || { numero:n, tipo:'Celular (WhatsApp)' });
  const id = antigo ? antigo.id : (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)), agora = new Date().toISOString();
  const novo = Object.assign(JSON.parse(JSON.stringify(antigo || {})), { id, nome, cpf, nascimento:f.nascimento || '', convenio:f.convenio || (antigo && antigo.convenio) || '',
    email:(f.email || '').trim(), contatos, telefones:contatos.map(t => t.numero), obs:(f.obs || '').trim(), criadoEm:(antigo && antigo.criadoEm) || agora, atualizadoEm:agora });
  if(!antigo){ novo.origem = 'WhatsApp'; novo.beneficios = []; novo.referencias = []; }
  el.disabled = true;
  try { await gravar('clientes', id, novo); } catch(e){ el.disabled = false; return aviso('Não foi possível salvar: ' + (e.message || e), true); }
  if(!antigo){ await ligarCliente(id); aviso('Cliente cadastrado e ligado à conversa.'); }
  else { WA.acao = null; WA.form = {}; aviso('Dados do cliente salvos.'); redesenha(); }
}
// Último atendimento do CRM com retorno agendado
const retornoCrm = cid => { const l = Object.values(st().atendimentos || {}).filter(a => a.clienteId === cid).sort((a, b) => (b.em || '').localeCompare(a.em || '')); return l[0] && l[0].retorno ? l[0] : null; };
const propAberta = p => { try { return typeof catDe === 'function' ? !['averbada', 'cancelada', 'paga'].includes(catDe(p.status)) : true; } catch(_){ return true; } };
function proximasAtividades(c, cli){
  if(!cli) return '';
  const convs = WA.conversas.filter(x => x.cliente_id === cli.id).map(x => x.id);
  const props = Object.values(st().propostas || {}).filter(p => p.clienteId === cli.id && propAberta(p));
  const tars = WA.tarefas.filter(t => convs.includes(t.conversa_id));
  const rcrm = retornoCrm(cli.id);
  const rts = WA.retornos.filter(r => convs.includes(r.conversa_id) && r.conversa_id !== c.id);
  const itens = [
    ...(rcrm ? [`<span class="${rcrm.retorno < new Date().toISOString() ? 'venc' : ''}">📅 Retorno no CRM ${quando(rcrm.retorno)} <small>(${esc(rcrm.status || '')}${rcrm.obs ? ': ' + esc(rcrm.obs.slice(0, 60)) : ''})</small></span>`] : []),
    ...props.slice(0, 3).map(p => `<span>📄 Proposta ${esc(String(p.numero || p.codigo || ''))} ${esc(p.banco || '')} · <b>${esc(p.status || '')}</b></span>`),
    ...(props.length > 3 ? [`<span>+${props.length - 3} propostas</span>`] : []),
    ...tars.slice(0, 3).map(t => `<span class="${t.prazo && t.prazo < new Date().toISOString() ? 'venc' : ''}">☑️ ${esc(t.titulo)}${t.prazo ? ' · ' + quando(t.prazo) : ''}</span>`),
    ...rts.slice(0, 2).map(r => `<span>⏰ Retorno ${quando(r.quando)}${r.texto ? ': ' + esc(r.texto) : ''}</span>`),
  ];
  if(!itens.length) return '';
  return `<div class="wa-proximas"><b>Próximas atividades de ${esc((cli.nome || '').split(' ')[0])}</b>${itens.join('')}</div>`;
}
function blocoAtendCrm(c){
  const f = WA.form, C = typeof cad === 'function' ? cad() : {}, sts = (C.statusAtend || []).map(x => x.nome);
  const rt = WA.retornos.find(r => r.conversa_id === c.id);
  return `<fieldset class="wa-crm-at"><label class="wa-chk"><input type="checkbox" data-wa-f="crmAt" data-wa-chk${f.crmAt !== false ? ' checked' : ''}> Registrar atendimento na ficha do cliente</label>
    ${f.crmAt !== false ? `<div class="wa-grade"><label>Status do atendimento<select data-wa-f="crmSt"><option value="">Escolha…</option>${sts.map(x => `<option${f.crmSt === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
    <label>Próximo contato (opcional)<input type="datetime-local" data-wa-f="crmRet" value="${esc(f.crmRet != null ? f.crmRet : (rt ? new Date(new Date(rt.quando).getTime() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : ''))}"></label></div>` : ''}</fieldset>`;
}
async function registrarAtendCrm(id){
  const f = WA.form, c = WA.conversas.find(x => x.id === id);
  if(!c || !c.cliente_id || f.crmAt === false || typeof gravar !== 'function') return;
  const C = typeof cad === 'function' ? cad() : {};
  const status = f.crmSt || ((C.statusAtend || []).find(x => x.nome === f.motivo) || {}).nome || f.motivo;
  const ret = f.crmRet != null ? f.crmRet : (() => { const r = WA.retornos.find(x => x.conversa_id === id); return r ? r.quando : ''; })();
  const a = { clienteId:c.cliente_id, campanhaId:'', status, forma:'WhatsApp',
    obs:[`Conversa no WhatsApp${c.protocolo ? ' (protocolo ' + c.protocolo + ')' : ''} encerrada: ${f.motivo}`, f.obs].filter(Boolean).join('. '),
    retorno: ret ? new Date(ret).toISOString() : '', por: typeof meuNome === 'function' ? meuNome() : nomeLogin(eu()), porId: typeof autor === 'function' ? autor() : eu(), em:new Date().toISOString() };
  try { await gravar('atendimentos', typeof novoId === 'function' ? novoId() : Date.now().toString(36), a); aviso('Atendimento registrado na ficha do cliente.'); } catch(e){ aviso('Conversa encerrada, mas não consegui registrar o atendimento na ficha: ' + (e.message || e), true); }
}
async function ligarCliente(cid){
  const id = WA.sel, c = WA.conversas.find(x => x.id === id); if(!c) return;
  const r = await sb.rpc('wa_ligar_cliente', { p_conversa:id, p_cliente:cid || null });
  if(r.error && /function|does not exist|schema cache/i.test(r.error.message)) return atualizar(id, { cliente_id: cid || null }).then(() => { WA.acao = null; WA.form = {}; redesenha(); });
  if(r.error) return aviso(r.error.message, true);
  WA.conversas.forEach(x => { if(x.id === id || (cid && !x.cliente_id && x.wa_id === c.wa_id)) x.cliente_id = cid || null; });
  WA.acao = null; WA.form = {}; aviso(cid ? 'Conversa ligada ao cliente.' : 'Cliente desligado da conversa.'); redesenha();
}
Object.assign(window.WA_ACTS, {
  'wa-cli-escolher': el => ligarCliente(el.dataset.id),
  'wa-dados-salvar': el => salvarDados(el),
  'wa-fig-enviar': async el => { const f = (WA.figurinhas||[]).find(x => x.id === el.dataset.id); if(!f) return;
    const ok = await enviar({ conversa_id:WA.sel, midia:{ caminho:f.caminho, mime:'image/webp', nome:'figurinha.webp' } }); if(ok){ WA.acao = null; redesenha(); } },
  'wa-fig-apagar': async el => { const f = (WA.figurinhas||[]).find(x => x.id === el.dataset.id); if(!f || !confirm('Apagar esta figurinha para toda a equipe?')) return;
    const r = await sb.from('wa_figurinhas').delete().eq('id', f.id); if(r.error) return aviso(r.error.message, true);
    sb.storage.from('whatsapp').remove([f.caminho]); WA.figurinhas = WA.figurinhas.filter(x => x.id !== f.id); redesenha(); },
  'wa-fig-guardar': async el => { const m = (WA.msgs[WA.sel]||[]).find(x => x.id === el.dataset.id); if(!m || !m.midia || !m.midia.caminho) return;
    el.disabled = true; const r = await sb.storage.from('whatsapp').download(m.midia.caminho); el.disabled = false;
    if(r.error || !r.data) return aviso('Não foi possível baixar a figurinha.', true); salvarFigurinha(r.data, ''); },
  'wa-cli-desligar': () => { if(confirm('Desligar esta conversa do cliente?')) ligarCliente(null); },
});
function painelBloquear(c){
  return `<div class="wa-painel"><b>Bloquear contato</b><small>A conversa é encerrada e mensagens novas deste número ficam guardadas, mas não abrem atendimento nem avisam ninguém.</small>
    <label>Motivo<input data-wa-f="bmotivo" value="${esc(WA.form.bmotivo||'')}" placeholder="Ex.: ofensivo, spam, pediu para não ser contatado"></label>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-bloquear">Bloquear</button><button class="btn" data-act="wa-acao" data-v="">Cancelar</button></div></div>`;
}

/* ---------- copiloto (14 ações) ---------- */
const COPILOTO = [['corrigir','✏️ Corrigir texto','r'],['formal','👔 Mais formal','r'],['amigavel','🤝 Mais amigável','r'],['curto','✂️ Mais curto','r'],['traduzir','🌐 Traduzir','r'],
  ['acalmar','🕊️ Acalmar cliente','s'],['contraproposta','💬 Contraproposta','s'],['objecao','🛡️ Contornar objeção','s'],['followup','🔁 Retomar contato','s'],['documentos','📄 Pedir documentos','s'],['proximo','➡️ Próximo passo','s'],
  ['previsao','📈 Previsão de fechamento','a'],['qualificar','🎯 Qualificar lead','a'],['sentimento','🌡️ Humor do cliente','a']];
function painelCopiloto(){
  const r = WA.ia.copiloto;
  return `<div class="wa-painel nota"><b>✨ Copiloto</b><small>As de cima reescrevem o que está na caixa de texto. As do meio sugerem uma resposta. As de baixo são só para você.</small>
    ${['r','s','a'].map(g => `<div class="wa-cop">${COPILOTO.filter(x => x[2] === g).map(([k, t]) => `<button class="btn${r && r.modo === k ? ' pri' : ''}" data-act="wa-cop" data-v="${k}"${r && r.carregando ? ' disabled' : ''}>${t}</button>`).join('')}</div>`).join('')}
    ${r ? r.carregando ? '<p class="prev">Pensando…</p>' : r.texto ? `<p class="prev">${esc(r.texto)}</p>${r.tipo !== 'analisar' ? `<div class="wa-acoes"><button class="btn pri" data-act="wa-cop-usar">Usar na mensagem</button></div>` : `<div class="wa-acoes"><button class="btn" data-act="wa-cop-nota">Salvar como nota interna</button></div>`}` : '' : ''}
    <div class="wa-acoes"><button class="btn" data-act="wa-acao" data-v="">Fechar</button></div></div>`;
}

/* ---------- cartão do funil: tarefas, produtos, observações, histórico ---------- */
function painelCartao(c){
  const aba = WA.form.aba || 'tarefas', prods = c.produtos || [];
  const abas = [['tarefas', `📋 Tarefas (${tarefasDe(c.id).length})`], ['produtos', `📦 Produtos (${prods.length})`], ['obs', '🗒️ Observações'], ['hist', '🕑 Histórico']];
  let corpo = '';
  if(aba === 'tarefas') corpo = `${tarefasDe(c.id).map(t => `<label class="wa-chk"><input type="checkbox" data-act="wa-tar-feita" data-id="${t.id}"> <span>${esc(t.titulo)}${t.prazo ? ` <small class="${new Date(t.prazo) <= new Date() ? 'venc' : ''}">até ${quando(t.prazo)}</small>` : ''} <small>· ${esc(nomeLogin(t.responsavel))}</small></span></label>`).join('') || '<small>Nenhuma tarefa pendente.</small>'}${formTarefa(c.id)}`;
  else if(aba === 'produtos') corpo = `${prods.map((p, i) => `<div class="wa-prod"><span>${esc(p.nome)}</span><b>${dinheiro(p.valor) || ''}</b><button class="lnk" data-act="wa-prod-rm" data-i="${i}">Tirar</button></div>`).join('') || '<small>Nenhum produto.</small>'}
    <div class="wa-grade"><label>Produto<input data-wa-f="pnome" list="wa-prods" value="${esc(WA.form.pnome||'')}" placeholder="Ex.: Portabilidade INSS"></label><label>Valor<input data-wa-f="pvalor" inputmode="decimal" value="${esc(WA.form.pvalor||'')}" placeholder="R$ 0"></label></div>
    <datalist id="wa-prods">${['Empréstimo novo','Portabilidade','Refinanciamento','Portabilidade + refin','Cartão consignado (RMC)','Cartão benefício (RCC)','Saque-aniversário FGTS'].map(x => `<option value="${x}">`).join('')}</datalist>
    <div class="wa-acoes"><button class="btn pri" data-act="wa-prod-add">Adicionar produto</button></div>`;
  else if(aba === 'obs') corpo = `<textarea rows="4" data-wa-f="obs" placeholder="Anotações do lead (o cliente não vê)">${esc(WA.form.obs ?? c.obs ?? '')}</textarea><div class="wa-acoes"><button class="btn pri" data-act="wa-obs-salvar">Salvar observações</button></div>`;
  else corpo = (WA.notas[c.id]||[]).filter(n => n.tipo === 'evento').slice().reverse().map(n => `<div class="wa-hist"><b>${esc(n.texto)}</b><small>${esc(nomeLogin(n.autor) || 'sistema')} · ${quando(n.criado_em)}</small></div>`).join('') || '<small>Nada registrado ainda.</small>';
  return `<div class="wa-painel"><div class="wa-filtros wa-rel-per">${abas.map(([k, t]) => `<button class="${aba===k?'on':''}" data-act="wa-aba" data-v="${k}">${t}</button>`).join('')}</div>${corpo}
    <div class="wa-acoes"><button class="btn" data-act="wa-acao" data-v="">Fechar</button></div></div>`;
}

/* ---------- ajustes novos: horário, automáticos, departamentos, acesso, robô, modelos ---------- */
function blocoHorario(h, pre){
  return `<div class="wa-horario">${DIAS.map((d, i) => { const f = (h[i] || h[String(i)] || [])[0];
    return `<label class="wa-chk"><input type="checkbox" data-wa-h="${pre}:${i}:on"${f ? ' checked' : ''}> <span>${d}</span>
      <input type="time" data-wa-h="${pre}:${i}:ini" value="${esc(f ? f[0] : '08:00')}"${f ? '' : ' disabled'}> às <input type="time" data-wa-h="${pre}:${i}:fim" value="${esc(f ? f[1] : '18:00')}"${f ? '' : ' disabled'}></label>`; }).join('')}</div>`;
}
const lerHorario = pre => { const h = {}; for(let i = 0; i < 7; i++){ const on = document.querySelector(`[data-wa-h="${pre}:${i}:on"]`);
  if(on && on.checked){ const a = document.querySelector(`[data-wa-h="${pre}:${i}:ini"]`).value, b = document.querySelector(`[data-wa-h="${pre}:${i}:fim"]`).value; if(a && b && a < b) h[i] = [[a, b]]; } } return h; };
function cadMais(ed){
  if(!WA.temCfg) return `<div class="wa-conta" data-sec="horario"><h3>Horário, automáticos e departamentos</h3><p class="wa-nota">Falta rodar o SQL novo no banco para ligar estas opções.</p></div>`;
  const c = WA.cfg, dis = ed ? '' : ' disabled', chk = (k, t, dica) => `<label class="wa-chk"><input type="checkbox" data-wa-cfg="${k}"${c[k] ? ' checked' : ''}${dis}> <span>${t}${dica ? `<small> ${dica}</small>` : ''}</span></label>`;
  const tps = WA.templates;
  return `<div class="wa-conta" data-sec="horario"><h3>Horário de funcionamento e mensagens automáticas</h3>
      <p class="wa-nota">Fora deste horário o cliente recebe a mensagem automática (uma vez a cada ${c.fora_intervalo_h || 12}h). Use {nome} e {protocolo}.</p>
      ${blocoHorario(c.horario || {}, 'func')}
      ${chk('fora_ativo', 'Mandar mensagem fora do horário')}
      <label>Mensagem fora do horário<textarea rows="3" data-wa-cfgt="fora_msg"${dis}>${esc(c.fora_msg || '')}</textarea></label>
      <label>Repetir o aviso para o mesmo cliente depois de (horas)<input type="number" min="1" max="72" data-wa-cfgt="fora_intervalo_h" value="${esc(c.fora_intervalo_h || 12)}"${dis}></label>
      ${chk('assinar', 'Mandar o nome do atendente junto com as mensagens', '(o cliente vê "*Ana:*" antes do texto)')}
      ${chk('distribuir', 'Distribuir conversas novas automaticamente', '(para quem está online, com menos conversas abertas; respeita o departamento)')}
      ${chk('triagem_ativa', 'Perguntar o assunto antes de distribuir (menu com os departamentos)')}
      <label>Texto do menu de triagem<input data-wa-cfgt="triagem_msg" value="${esc(c.triagem_msg || '')}" placeholder="Olá {nome}! Para agilizar, responda com o número do assunto:"${dis}></label>
      ${ed ? `<div class="wa-acoes"><button class="btn pri" data-act="wa-cfg-salvar">Salvar</button></div>` : ''}</div>
    <div class="wa-conta" data-sec="deps"><h3>Departamentos (${WA.deps.length})</h3><p class="wa-nota">Cada conversa pode ter um departamento. A triagem e a distribuição usam os membros de cada um.</p>
      ${WA.deps.map(d => linhaDep(d, ed)).join('')}${ed ? linhaDep({}, ed) : ''}</div>
    <div class="wa-conta" data-sec="acesso"><h3>Horário de acesso por pessoa</h3><p class="wa-nota">Fora do horário, a pessoa não consegue abrir a tela de Conversas. Quem edita o atendimento não é bloqueado.</p>
      ${WA.equipe.map(p => { const a = (c.acesso || {})[p.login]; return `<details class="wa-acesso"${a ? ' open' : ''}><summary>${esc(p.nome)} <small>${a ? 'horário próprio' : 'livre'}</small></summary>
        ${blocoHorario(a || {}, 'ac-' + p.login)}${ed ? `<div class="wa-acoes"><button class="btn pri" data-act="wa-acesso-salvar" data-l="${esc(p.login)}">Salvar</button>${a ? `<button class="btn" data-act="wa-acesso-livre" data-l="${esc(p.login)}">Deixar livre</button>` : ''}</div>` : ''}</details>`; }).join('')}</div>
    <div class="wa-conta" data-sec="ia"><h3>Robô de IA</h3><p class="wa-nota">Responde sozinho as conversas que ainda não têm atendente, até alguém assumir ou o cliente pedir uma pessoa. Usa a chave da OpenAI (gasta créditos). Fica desligado até você ligar.</p>
      ${chk('ia_auto', 'Ligar o robô de IA')}
      <label>Instruções para o robô<textarea rows="4" data-wa-cfgt="ia_instrucoes" placeholder="Ex.: Pergunte o convênio (INSS, SIAPE...), se quer empréstimo novo ou portabilidade, e peça o contracheque ou extrato. Não fale de taxas."${dis}>${esc(c.ia_instrucoes || '')}</textarea></label>
      <label>Máximo de respostas do robô por atendimento<input type="number" min="1" max="30" data-wa-cfgt="ia_max_respostas" value="${esc(c.ia_max_respostas || 6)}"${dis}></label>
      ${ed ? `<div class="wa-acoes"><button class="btn pri" data-act="wa-cfg-salvar">Salvar</button></div>` : ''}</div>
    ${tps.length && 'ativo' in tps[0] ? `<div class="wa-conta" data-sec="modelos"><h3>Modelos aprovados (${tps.length})</h3><p class="wa-nota">Desativar esconde o modelo da equipe sem apagar na Meta. A descrição aparece na hora de escolher.</p>
      ${tps.map(t => `<div class="wa-et wa-tpl" data-id="${t.id}"><input type="checkbox" name="ativo"${t.ativo !== false ? ' checked' : ''} aria-label="Ativo"${dis}><span><b>${esc(t.nome)}</b><small>${esc((t.corpo||'').slice(0, 90))}</small></span>
        <input name="descricao" value="${esc(t.descricao || '')}" placeholder="Quando usar" maxlength="120"${dis}>${ed ? `<button class="btn" data-act="wa-tpl-salvar">Salvar</button>` : ''}</div>`).join('')}</div>` : ''}`;
}
const linhaDep = (d, ed) => `<div class="wa-dep" data-id="${d.id||''}"><div class="wa-et"><input type="color" name="cor" value="${esc(d.cor||'#0B7F66')}"${ed?'':' disabled'}>
  <input name="nome" value="${esc(d.nome||'')}" placeholder="Novo departamento" maxlength="40"${ed?'':' disabled'}>
  ${ed ? `<button class="btn${d.id?'':' pri'}" data-act="wa-dep-salvar">${d.id ? 'Salvar' : 'Adicionar'}</button>${d.id ? `<button class="btn" data-act="wa-dep-apagar">Apagar</button>` : '<span></span>'}` : ''}</div>
  ${d.id ? `<div class="wa-dep-membros">${WA.equipe.map(p => `<label class="wa-chk"><input type="checkbox" name="membro" value="${esc(p.login)}"${(d.membros||[]).includes(p.login) ? ' checked' : ''}${ed?'':' disabled'}> ${esc(p.nome)}</label>`).join('')}</div>` : ''}</div>`;

// Horário de acesso desta pessoa (quem edita o atendimento não é bloqueado)
function foraDoAcesso(){
  const a = WA.cfg && WA.cfg.acesso && WA.cfg.acesso[eu()]; if(!a || podeEquipe() || souMaster()) return false;
  const d = new Date(), f = (a[d.getDay()] || a[String(d.getDay())] || [])[0]; if(!f) return true;
  const hm = String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0'); return hm < f[0] || hm >= f[1];
}

/* ---------- planilha para o Excel (relatórios) ---------- */
function baixarCsv(nome, linhas){
  const cel = v => { v = v == null ? '' : String(v); return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const txt = '﻿' + linhas.map(l => l.map(cel).join(';')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type:'text/csv;charset=utf-8' })); a.download = nome; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function exportarRel(){
  const d = WA.rel.dados, x = WA.rel.extra; if(!d) return;
  const [de, ate] = periodoRel(), dt = v => v.toLocaleDateString('pt-BR');
  const L = [['Relatório de atendimento', `${dt(de)} a ${dt(new Date(ate.getTime() - 1))}`], [],
    ['Conversas novas', d.novas], ['Mensagens recebidas', d.recebidas], ['Mensagens enviadas', d.enviadas], ['Tempo típico de resposta', tempo(d.mediana_seg)], ['Clientes sem resposta', d.sem_resposta], [],
    ['Atendente','Conversas','Mensagens enviadas','Tempo típico de resposta','Respondidas','Encerradas','Nota média','Avaliações'],
    ...d.atendentes.map(a => [nomeLogin(a.login), a.conversas, a.enviadas, tempo(a.mediana_seg), a.respondidas, a.encerradas, a.nota_media != null ? String(a.nota_media).replace('.', ',') : '', a.notas]), [],
    ['Motivo de encerramento','Quantidade'], ...d.motivos.map(m => [m.motivo, m.qtd]), [],
    ['Etapa do funil','Entraram'], ...d.etapas.map(e => [e.etapa, e.qtd]), [],
    ['Nota','Quantidade'], ...d.notas.map(n => [n.nota, n.qtd])];
  if(x){ L.push([], ['Tempo até o primeiro atendimento', tempo(x.espera_mediana_seg)], ['Duração típica do atendimento', tempo(x.duracao_mediana_seg)], [],
    ['Hora do dia','Mensagens recebidas'], ...x.horas.map(h => [h.h + 'h', h.qtd]), [], ['Dia da semana','Mensagens recebidas'], ...x.dias.map(h => [DIAS[h.d], h.qtd]), [],
    ['Origem do contato','Conversas'], ...x.origens.map(o => [o.origem, o.qtd]), [], ['Departamento','Atendimentos','Encerrados'], ...x.departamentos.map(o => [o.nome, o.abertas, o.encerradas])); }
  baixarCsv(`atendimento-${de.toISOString().slice(0,10)}.csv`, L);
}
function relExtra(x){
  if(!x) return '';
  const barras = (itens, rot) => { const max = Math.max(1, ...itens.map(i => i.qtd)); return itens.map(i => `<div class="wa-barra"><span>${esc(rot(i))}</span><i style="width:${Math.max(3, i.qtd/max*100)}%;background:var(--accent,#0B7F66)"></i><b>${i.qtd}</b></div>`).join(''); };
  const horas = Array.from({ length:24 }, (_, h) => ({ h, qtd:(x.horas.find(i => i.h === h) || {}).qtd || 0 })).filter(i => i.qtd || (i.h >= 7 && i.h <= 21));
  return `<div class="wa-nums">${[[tempo(x.espera_mediana_seg), 'até o primeiro atendimento', 'Mediana entre o cliente chegar e um atendente responder (sem contar mensagens automáticas).'], [tempo(x.duracao_mediana_seg), 'duração típica do atendimento', 'Mediana entre abrir e encerrar.']].map(([v, t, d]) => `<div class="wa-num" title="${esc(d)}"><b>${v}</b><small>${t}</small></div>`).join('')}</div>
    <div class="wa-rel-cols">
      <div><h4>Horários de pico (mensagens recebidas)</h4>${barras(horas, i => i.h + 'h')}</div>
      <div><h4>Dias da semana</h4>${barras(Array.from({ length:7 }, (_, d) => ({ d, qtd:(x.dias.find(i => i.d === d) || {}).qtd || 0 })), i => DIAS[i.d])}</div>
      <div><h4>De onde vieram os contatos</h4>${x.origens.length ? barras(x.origens, i => i.origem) : '<p class="wa-nota">Nenhuma conversa nova.</p>'}</div>
      <div><h4>Por departamento</h4>${x.departamentos.length ? barras(x.departamentos.map(i => ({ ...i, qtd:i.abertas })), i => i.nome) : '<p class="wa-nota">Sem atendimentos.</p>'}</div>
      <div><h4>Equipe agora</h4>${x.online.length ? x.online.map(p => `<div>${ponto(p.login)} ${esc(nomeLogin(p.login))}</div>`).join('') : '<p class="wa-nota">Ninguém registrou presença ainda.</p>'}</div>
    </div>`;
}

const ACTS_MAIS = {
  'wa-som': async () => { WA.som = !WA.som; try { localStorage.setItem('wa-som', WA.som ? '1' : '0'); } catch(_){}
    if(WA.som && 'Notification' in window && Notification.permission === 'default'){ try { await Notification.requestPermission(); } catch(_){} }
    if(WA.som) bip(); aviso(WA.som ? 'Avisos de mensagem nova ligados.' : 'Avisos desligados.'); redesenha(); },
  'wa-meu-status': el => { WA.meuStatus = el.dataset.v; try { localStorage.setItem('wa-status', WA.meuStatus); } catch(_){}
    sb.rpc('wa_presenca_marcar', { p_status: WA.meuStatus }).then(r => { if(r.error) aviso(r.error.message, true); }); redesenha(); },
  'wa-emoji': () => { WA.emoji = !WA.emoji; if(WA.acao === 'figurinhas') WA.acao = null; redesenha(); },
  'wa-emoji-aba': el => { WA.emojiAba = el.dataset.v; redesenha(); },
  'wa-emoji-por': el => { emoGuardar(el.dataset.v); inserirNoTexto(el.dataset.v); },
  'wa-emo-cat': el => { WA.emoQ = ''; const q = document.querySelector('[data-wa-emo-q]'); const corpo = document.querySelector('[data-wa-emo-corpo]'); if(!corpo) return;
    if(q && q.value){ q.value = ''; corpo.innerHTML = emoGrade(''); } const h = document.getElementById('wa-emo-' + el.dataset.v); corpo.scrollTop = h ? h.offsetTop - corpo.offsetTop : 0; },
  'wa-reagir': el => { WA.reagir = WA.reagir === el.dataset.id ? null : el.dataset.id; redesenha(); },
  'wa-reagir-com': async el => { const m = (WA.msgs[WA.sel]||[]).find(x => x.id === WA.reagir); WA.reagir = null; redesenha(); if(!m) return;
    if(!m.wamid) return aviso('Esta mensagem ainda não tem confirmação da Meta. Tente daqui a pouco.', true);
    await enviar({ conversa_id:WA.sel, reacao:{ wamid:m.wamid, emoji:el.dataset.v } }); },
  'wa-responder': el => { const m = (WA.msgs[WA.sel]||[]).find(x => x.id === el.dataset.id); if(!m || !m.wamid) return aviso('Esta mensagem não pode ser citada.', true);
    WA.resp[WA.sel] = m; redesenha(); requestAnimationFrame(() => { const t = document.querySelector('[data-wa-txt]'); if(t) t.focus(); }); },
  'wa-resp-tirar': () => { delete WA.resp[WA.sel]; redesenha(); },
  'wa-encaminhar': el => { WA.acao = 'encaminhar'; WA.form = { msg:el.dataset.id }; redesenha(); },
  'wa-enc-para': el => { WA.form.para = el.dataset.id; redesenha(); },
  'wa-enc-enviar': async el => { const f = WA.form, m = (WA.msgs[WA.sel]||[]).find(x => x.id === f.msg), alvo = WA.conversas.find(c => c.id === f.para); if(!m || !alvo) return;
    if(!janelaAberta(alvo)) return aviso('A janela de 24h dessa conversa está fechada. Só dá para mandar modelo aprovado.', true);
    el.disabled = true; let ok;
    if(m.midia && m.midia.caminho) ok = await enviar({ conversa_id:alvo.id, midia:{ caminho:m.midia.caminho, mime:m.midia.mime, nome:m.midia.nome }, texto:m.texto && !/^(📷|🎬|🎤|📄)/.test(m.texto) ? m.texto : null });
    else ok = await enviar({ conversa_id:alvo.id, texto:textoMsg(m) });
    if(ok){ aviso('Mensagem encaminhada para ' + nomeConv(alvo) + '.'); WA.acao = null; WA.form = {}; redesenha(); } else el.disabled = false; },
  'wa-ctt-iniciar': async el => { const f = el.dataset.fone.replace(/\D/g,''); const chave = x => x.replace(/\D/g,'').replace(/^55/, '').replace(/^(\d\d)9(\d{8})$/, '$1$2');
    const ex = WA.conversas.find(c => chave(c.wa_id) === chave(f)); WA.pop = false; WA.modo = 'lista';
    if(ex) return abrir(ex.id); WA.nova = { conta_id:(WA.contas[0]||{}).id, telefone:f, cliente_id:null }; WA.sel = null; redesenha(); },
  'wa-ctt-escolher': el => { WA.form.cnome = el.dataset.nome; WA.form.cfone = el.dataset.fone; WA.form.cq = ''; redesenha(); },
  'wa-ctt-enviar': async el => { const f = WA.form; if(!(f.cnome||'').trim() || (f.cfone||'').replace(/\D/g,'').length < 10) return aviso('Preencha nome e telefone com DDD.', true);
    el.disabled = true; if(await enviar({ conversa_id:WA.sel, contato:{ nome:f.cnome.trim(), telefone:f.cfone } })){ WA.acao = null; WA.form = {}; redesenha(); } else el.disabled = false; },
  'wa-bt-mais': () => { const f = WA.form; f.botoes = [...(f.botoes || ['', '']), '']; redesenha(); },
  'wa-bt-enviar': async el => { const f = WA.form, bs = (f.botoes || []).map(x => x.trim()).filter(Boolean);
    if(!(f.btexto||'').trim() || !bs.length) return aviso('Escreva o texto e pelo menos uma opção.', true);
    el.disabled = true; if(await enviar({ conversa_id:WA.sel, texto:f.btexto.trim(), botoes:bs })){ WA.acao = null; WA.form = {}; redesenha(); } else el.disabled = false; },
  'wa-bloquear': async el => { const m = (WA.form.bmotivo||'').trim(); if(!m) return aviso('Escreva o motivo.', true); el.disabled = true;
    if(await rpc('wa_bloquear', { p_conversa:WA.sel, p_motivo:m, p_bloquear:true }, 'Contato bloqueado.')){ WA.acao = null; await recarregarConversa(WA.sel); } else el.disabled = false; },
  'wa-desbloquear': async () => { if(!confirm('Desbloquear este contato?')) return; if(await rpc('wa_bloquear', { p_conversa:WA.sel, p_motivo:null, p_bloquear:false }, 'Contato desbloqueado.')) await recarregarConversa(WA.sel); },
  'wa-busca': () => { const id = WA.sel; if(WA.busca[id] != null) delete WA.busca[id]; else WA.busca[id] = ''; redesenha(); requestAnimationFrame(() => { const i = document.querySelector('[data-wa-busca]'); if(i) i.focus(); }); },
  'wa-vel': () => { WA.vel = WA.vel === 1 ? 1.5 : WA.vel === 1.5 ? 2 : 1; document.querySelectorAll('.wa-b audio').forEach(a => { a.playbackRate = WA.vel; }); redesenha(); },
  'wa-dep': () => {},
  'wa-cop': async el => { const id = WA.sel, modo = el.dataset.v; const g = (COPILOTO.find(x => x[0] === modo) || [])[2];
    WA.ia.copiloto = { modo, carregando:true }; redesenha();
    const r = await chamarIA({ acao:'copiloto', conversa_id:id, modo, rascunho: g === 'r' ? (WA.rascunho[id]||'') : undefined });
    WA.ia.copiloto = r ? { modo, texto:r.texto, tipo:r.tipo } : null; redesenha(); },
  'wa-cop-usar': () => { const r = WA.ia.copiloto; if(!r) return; WA.rascunho[WA.sel] = r.texto; WA.acao = null; WA.ia.copiloto = null; redesenha();
    requestAnimationFrame(() => { const t = document.querySelector('[data-wa-txt]'); if(t){ t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }); },
  'wa-cop-nota': async () => { const r = WA.ia.copiloto; if(!r) return; const t = (COPILOTO.find(x => x[0] === r.modo) || [])[1] || 'Copiloto';
    if(await rpc('wa_nota', { p_conversa:WA.sel, p_texto:t.replace(/^\S+\s/, '') + ': ' + r.texto }, 'Salvo como nota.')){ WA.acao = null; WA.ia.copiloto = null; await recarregarConversa(WA.sel); } },
  'wa-aba': el => { WA.form = { aba:el.dataset.v }; redesenha(); },
  'wa-tar-filtro': el => { WA.filtroTar = el.dataset.v; redesenha(); },
  'wa-tar-salvar': async el => { const f = WA.form, titulo = (f.ttitulo||'').trim(); if(!titulo) return aviso('Escreva a tarefa.', true);
    const prazo = f.tprazo ? new Date(f.tprazo) : null; el.disabled = true;
    const r = await sb.from('wa_tarefas').insert({ titulo, descricao:(f.tdesc||'').trim() || null, prazo: prazo && !isNaN(prazo) ? prazo.toISOString() : null, responsavel:f.tresp || eu(), conversa_id:el.dataset.conv || null });
    if(r.error){ el.disabled = false; return aviso(r.error.message, true); }
    aviso('Tarefa criada.'); WA.form = { aba:f.aba }; await recarregarTarefas(); },
  'wa-tar-feita': async el => { const r = await sb.from('wa_tarefas').update({ feita_em:new Date().toISOString() }).eq('id', el.dataset.id);
    if(r.error) return aviso(r.error.message, true); WA.tarefas = WA.tarefas.filter(t => t.id !== el.dataset.id); aviso('Tarefa concluída.'); redesenha(); },
  'wa-tar-apagar': async el => { if(!confirm('Apagar esta tarefa?')) return; const r = await sb.from('wa_tarefas').delete().eq('id', el.dataset.id);
    if(r.error) return aviso(r.error.message, true); WA.tarefas = WA.tarefas.filter(t => t.id !== el.dataset.id); redesenha(); },
  'wa-abrir-lista': el => { WA.modo = 'lista'; WA.cad = false; abrir(el.dataset.id); },
  'wa-rec-enviar': async el => { const f = WA.form, texto = (f.rtexto||'').trim(); if(!texto) return; el.disabled = true;
    const r = await sb.from('wa_recados').insert({ texto, para:f.rpara || null }).select().single(); el.disabled = false;
    if(r.error) return aviso(r.error.message, true); if(!WA.recados.some(x => x.id === r.data.id)) WA.recados.push(r.data); f.rtexto = ''; redesenha();
    requestAnimationFrame(() => { const l = document.querySelector('.wa-rec-lista'); if(l) l.scrollTop = l.scrollHeight; }); },
  'wa-prod-add': async () => { const c = WA.conversas.find(x => x.id === WA.sel), f = WA.form; const nome = (f.pnome||'').trim(); if(!c || !nome) return aviso('Escreva o produto.', true);
    const s = (f.pvalor||'').replace(/[^\d,.-]/g,''); const valor = s ? Number(s.replace(/\./g,'').replace(',','.')) : null;
    await salvarCartao(c, { produtos:[...(c.produtos||[]), { nome, valor: isFinite(valor) ? valor : null }] }); WA.form = { aba:'produtos' }; redesenha(); },
  'wa-prod-rm': async el => { const c = WA.conversas.find(x => x.id === WA.sel); if(!c) return; const p = (c.produtos||[]).slice(); p.splice(+el.dataset.i, 1); await salvarCartao(c, { produtos:p }); redesenha(); },
  'wa-obs-salvar': async () => { const c = WA.conversas.find(x => x.id === WA.sel); if(!c) return; await salvarCartao(c, { obs:(WA.form.obs ?? c.obs ?? '').trim() || null }); aviso('Observações salvas.'); redesenha(); },
  'wa-cfg-salvar': async el => { const c = { ...WA.cfg }; delete c._novo; delete c.atualizado_em;
    document.querySelectorAll('[data-wa-cfg]').forEach(i => { c[i.dataset.waCfg] = i.checked; });
    document.querySelectorAll('[data-wa-cfgt]').forEach(i => { const k = i.dataset.waCfgt; c[k] = i.type === 'number' ? (+i.value || null) : (i.value.trim() || null); });
    if(document.querySelector('[data-wa-h^="func:"]')) c.horario = lerHorario('func');
    if(c.fora_ativo && !c.fora_msg) return aviso('Escreva a mensagem de fora do horário.', true);
    if(c.triagem_ativa && !WA.deps.length) return aviso('Crie pelo menos um departamento antes de ligar a triagem.', true);
    el.disabled = true; const r = await sb.from('wa_config').upsert({ ...c, empresa_id:c.empresa_id || (WA.contas[0]||{}).empresa_id, atualizado_em:new Date().toISOString() }).select().single(); el.disabled = false;
    if(r.error) return aviso(r.error.message, true); WA.cfg = r.data; aviso('Ajustes salvos.'); redesenha(); },
  'wa-acesso-salvar': async el => { const l = el.dataset.l, h = lerHorario('ac-' + l); const ac = { ...(WA.cfg.acesso || {}), [l]: h };
    const r = await sb.from('wa_config').upsert({ ...semExtras(WA.cfg), empresa_id:WA.cfg.empresa_id || (WA.contas[0]||{}).empresa_id, acesso:ac }).select().single();
    if(r.error) return aviso(r.error.message, true); WA.cfg = r.data; aviso('Horário de acesso salvo.'); redesenha(); },
  'wa-acesso-livre': async el => { const ac = { ...(WA.cfg.acesso || {}) }; delete ac[el.dataset.l];
    const r = await sb.from('wa_config').upsert({ ...semExtras(WA.cfg), empresa_id:WA.cfg.empresa_id || (WA.contas[0]||{}).empresa_id, acesso:ac }).select().single();
    if(r.error) return aviso(r.error.message, true); WA.cfg = r.data; aviso('Acesso livre.'); redesenha(); },
  'wa-dep-salvar': async el => { const box = el.closest('.wa-dep'), id = box.dataset.id, nome = box.querySelector('[name=nome]').value.trim(), cor = box.querySelector('[name=cor]').value;
    if(!nome) return aviso('Dê um nome ao departamento.', true);
    const membros = [...box.querySelectorAll('[name=membro]:checked')].map(i => i.value);
    const r = id ? await sb.from('wa_departamentos').update({ nome, cor, membros }).eq('id', id) : await sb.from('wa_departamentos').insert({ nome, cor, ordem:WA.deps.length });
    if(r.error) return aviso(r.error.message, true); await carregarListas(); aviso('Departamento salvo.'); redesenha(); },
  'wa-dep-apagar': async el => { const id = el.closest('.wa-dep').dataset.id; const d = WA.deps.find(x => x.id === id); if(!d || !confirm(`Apagar o departamento "${d.nome}"?`)) return;
    const r = await sb.from('wa_departamentos').delete().eq('id', id); if(r.error) return aviso(r.error.message, true); await carregarListas(); redesenha(); },
  'wa-tpl-salvar': async el => { const box = el.closest('.wa-tpl'), id = box.dataset.id;
    if(await rpc('wa_modelo_ajustar', { p_id:id, p_ativo:box.querySelector('[name=ativo]').checked, p_descricao:box.querySelector('[name=descricao]').value.trim() || null }, 'Modelo salvo.')){
      const t = WA.templates.find(x => x.id === id); if(t){ t.ativo = box.querySelector('[name=ativo]').checked; t.descricao = box.querySelector('[name=descricao]').value.trim() || null; } redesenha(); } },
  'wa-rel-excel': () => exportarRel(),
};
const semExtras = c => { const x = { ...c }; delete x._novo; return x; };
async function salvarCartao(c, campos){
  const novo = { obs:c.obs ?? null, produtos:c.produtos || [], valor_recorrente:c.valor_recorrente ?? null, ...campos };
  const r = await sb.rpc('wa_cartao', { p_conversa:c.id, p_obs:novo.obs, p_produtos:novo.produtos, p_valor_recorrente:novo.valor_recorrente });
  if(r.error) return aviso(r.error.message, true); Object.assign(c, novo);
}

Object.assign(window.WA_ACTS, ACTS_DISP, ACTS_IA, ACTS_MAIS);

/* ---------- digitação (sem perder o texto ao redesenhar) ---------- */
// Redesenha e devolve o foco/cursor ao campo em que a pessoa estava digitando
const redesenhaFoco = (sel, ms) => { clearTimeout(WA._tf); WA._tf = setTimeout(() => { const a = document.activeElement, p = a && a.selectionStart;
  redesenha(); const i = document.querySelector(sel); if(i){ i.focus(); try { if(p != null) i.setSelectionRange(p, p); } catch(_){} } }, ms ?? 300); };
document.addEventListener('input', ev => { const t = ev.target, n = WA.disp.novo, m = WA.disp.criar;
  if(t.matches('[data-wa-d]') && n && t.tagName !== 'SELECT'){ n[t.dataset.waD] = t.value; if(['q','colar','semNome'].includes(t.dataset.waD)) redesenhaFoco(`[data-wa-d="${t.dataset.waD}"]`); }
  else if(t.matches('[data-wa-dvar]') && n){ n.vars[+t.dataset.waDvar] = t.value; redesenhaFoco(`[data-wa-dvar="${t.dataset.waDvar}"]`, 500); }
  else if(t.matches('[data-wa-m]') && m && t.tagName !== 'SELECT'){ m[t.dataset.waM] = t.value; if(t.dataset.waM === 'corpo') redesenhaFoco('[data-wa-m="corpo"]', 600); }
  else if(t.matches('[data-wa-mex]') && m) m.exemplos[+t.dataset.waMex] = t.value;
  else if(t.matches('input[data-wa-mbt]') && m){ const [i, k] = t.dataset.waMbt.split(':'); m.botoes[+i][k] = t.value; } });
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
  else if(t.matches('select[data-wa-m]') && m) m[t.dataset.waM] = t.value;
  else if(t.matches('select[data-wa-mbt]') && m){ const [i, k] = t.dataset.waMbt.split(':'); m.botoes[+i][k] = t.value; redesenha(); } });
document.addEventListener('input', ev => { const t = ev.target;
  if(t.matches && t.matches('[data-wa-assin-nome]')){ WA.form.nome = t.value; return; }
  if(t.matches('[data-wa-txt]')){ WA.rascunho[WA.sel] = t.value; buscarSug(t); }
  else if(t.matches('[data-wa-nota]')) WA.notaTxt[WA.sel] = t.value;
  else if(t.matches('input[data-wa-f][data-wa-redraw]') && ['contato','encaminhar','cliente'].includes(WA.acao)){ WA.form[t.dataset.waF] = t.value; redesenhaFoco(`[data-wa-f="${t.dataset.waF}"]`); }
  else if(t.matches('[data-wa-f]:not([type=checkbox])')) WA.form[t.dataset.waF] = t.value;
  else if(t.matches('[data-wa-busca]')){ WA.busca[WA.sel] = t.value; redesenhaFoco('[data-wa-busca]'); }
  else if(t.matches('[data-wa-bt]')){ const b = WA.form.botoes = WA.form.botoes || ['', '']; b[+t.dataset.waBt] = t.value; }
  else if(t.matches('[data-wa-q]')){ WA.q = t.value; clearTimeout(WA._t); WA._t = setTimeout(() => { redesenha(); const i = document.querySelector('[data-wa-q]'); if(i){ i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); }
  else if(t.matches('[data-wa-var]')){ (WA.tpl.vars = WA.tpl.vars || [])[+t.dataset.waVar] = t.value; }
  else if(t.matches('[data-wa-nfone]')) WA.nova.telefone = t.value;
  else if(t.matches('[data-wa-ntexto]')) WA.nova.texto = t.value;
  else if(t.matches('[data-wa-evo]')) WA.evo[t.dataset.waEvo] = t.value;
  else if(t.matches('[data-wa-emo-q]')){ WA.emoQ = t.value; const c = document.querySelector('[data-wa-emo-corpo]'); if(c){ c.innerHTML = emoGrade(t.value); c.scrollTop = 0; } }
  else if(t.matches('[data-wa-seq-t]')) garantirEd(t.dataset.k).itens[+t.dataset.waSeqT].texto = t.value;
  else if(t.matches('.wa-rp [name=atalho], .wa-rp [name=texto], .wa-rp [name=dono]')){ const box = t.closest('.wa-rp'); garantirEd(box.dataset.id || 'novo')[t.name] = t.value; } });
document.addEventListener('change', async ev => { const t = ev.target;
  if(t.matches('[data-wa-chk]')){ WA.form[t.dataset.waF] = t.checked; redesenha(); return; }
  if(t.matches('[data-wa-aval]')){ WA.form.aval = t.checked; return; }
  if(t.matches('[data-wa-fig-nova]')){ const f = t.files[0]; t.value = ''; if(f) salvarFigurinha(f, f.name.replace(/\.[^.]+$/, '')); return; }
  if(t.matches('[data-wa-file]')){ const f = t.files[0]; if(!f) return; const id = WA.sel; WA.subindo = true;
    let a = null; try { const p = subirArquivo(f, 'saida'); redesenha(); a = await p; } catch(e){ aviso(e.message || String(e), true); } WA.subindo = false; if(a) WA.anexo[id] = a; redesenha(); requestAnimationFrame(() => { const x = document.querySelector('[data-wa-txt]'); if(x) x.focus(); }); return; }
  if(t.matches('[data-wa-rp-tipo]')){ const e = garantirEd(t.dataset.waRpTipo); e.tipo = t.value;
    if(e.tipo === 'sequencia' && !e.itens.length){ const box = t.closest('.wa-rp'), tx = box && box.querySelector('[name=texto]'), ar = box && box.querySelector('[name=arquivo]');
      if(ar && ar.value) e.itens.push({ arquivo_id: ar.value, texto:'' }); e.itens.push({ texto: tx ? tx.value : '' }); }
    redesenha(); return; }
  if(t.matches('[data-wa-seq-a]')){ garantirEd(t.dataset.k).itens[+t.dataset.waSeqA].arquivo_id = t.value; redesenha(); return; }
  if(t.matches('[data-wa-seq-up]')){ const f = t.files[0], k = t.dataset.k, i = +t.dataset.waSeqUp; t.value = ''; if(!f) return; aviso(`Enviando ${f.name}…`);
    const a = await subirArquivo(f, 'biblioteca'); if(!a) return;
    const r = await sb.from('wa_arquivos').insert({ nome: f.name.replace(/\.[^.]+$/, '').slice(0,120) || f.name, caminho:a.caminho, mime:a.mime, tamanho:a.tamanho, pasta:'Sequências' }).select().single();
    if(r.error){ sb.storage.from('whatsapp').remove([a.caminho]); return aviso(r.error.message, true); }
    await carregarListas(); const e = garantirEd(k); if(e.itens[i]) e.itens[i].arquivo_id = r.data.id; aviso('Arquivo adicionado. Lembre de salvar a mensagem.'); redesenha(); return; }
  if(t.matches('[data-wa-bib]')){ const fs = [...t.files]; let ok = 0;
    for(const f of fs){ aviso(`Enviando ${f.name}…`); const a = await subirArquivo(f, 'biblioteca'); if(!a) continue;
      const r = await sb.from('wa_arquivos').insert({ nome: f.name.replace(/\.[^.]+$/, '').slice(0,120) || f.name, caminho:a.caminho, mime:a.mime, tamanho:a.tamanho });
      if(r.error){ sb.storage.from('whatsapp').remove([a.caminho]); aviso(r.error.message, true); } else ok++; }
    if(ok){ await carregarListas(); aviso(`${ok} ${ok === 1 ? 'arquivo adicionado' : 'arquivos adicionados'} ao banco.`); redesenha(); } return; }
  if(t.matches('[data-wa-tpl]')){ WA.tpl = { id:t.value, vars:[] }; redesenha(); }
  else if(t.matches('[data-wa-nconta]')){ WA.nova.conta_id = t.value; redesenha(); }
  else if(t.matches('[data-wa-prop]')) atualizar(WA.sel, { proposta_id: t.value || null });
  else if(t.matches('[data-wa-ftag]')){ WA.fTag = t.value; redesenha(); }
  else if(t.matches('[data-wa-fdep]')){ WA.fDep = t.value; redesenha(); }
  else if(t.matches('[data-wa-fatend]')){ WA.fAtend = t.value; redesenha(); }
  else if(t.matches('[data-wa-assin-on]')){ WA.form.on = t.checked; }
  else if(t.matches('[data-wa-fconta]')){ WA.fConta = t.value; redesenha(); }
  else if(t.matches('[data-wa-ordf]')){ WA.ordFunil = t.value; redesenha(); }
  else if(t.matches('[data-wa-status]')){ t.dataset.v = t.value; WA_ACTS['wa-meu-status'](t); }
  else if(t.matches('[data-wa-dep]')){ const id = WA.sel, c = WA.conversas.find(x => x.id === id);
    const r = await sb.rpc('wa_mudar_departamento', { p_conversa:id, p_dep:t.value || null }); if(r.error) return aviso(r.error.message, true);
    if(c) c.departamento_id = t.value || null; aviso('Departamento alterado.'); redesenha(); }
  else if(t.matches('[data-wa-h$=":on"]')){ const pre = t.dataset.waH.replace(/:on$/, ''); document.querySelectorAll(`[data-wa-h="${pre}:ini"], [data-wa-h="${pre}:fim"]`).forEach(x => { x.disabled = !t.checked; }); }
  else if(t.matches('[data-wa-vrec]')){ const s = t.value.replace(/[^\d,.-]/g,''); const v = s ? Number(s.replace(/\./g,'').replace(',','.')) : null;
    if(s && !isFinite(v)) return aviso('Valor inválido.', true); const c = WA.conversas.find(x => x.id === WA.sel); if(c){ await salvarCartao(c, { valor_recorrente:v }); redesenha(); } }
  else if(t.matches('select[data-wa-f], [data-wa-redraw]')){ WA.form[t.dataset.waF] = t.value; if(WA.acao === 'programar') redesenha(); }
  else if(t.matches('[data-wa-etapa]')) atualizar(WA.sel, { etapa_id: t.value });
  else if(t.matches('[data-wa-qualif]')) atualizar(WA.sel, { qualificacao: t.value || null });
  else if(t.matches('[data-wa-valor]')){ const s = t.value.replace(/[^\d,.-]/g,''); const v = s ? Number(s.replace(/\./g,'').replace(',','.')) : null;
    if(s && !isFinite(v)) return aviso('Valor inválido.', true); atualizar(WA.sel, { valor_estimado: v }); }
  else if(t.matches('[data-wa-addtag]') && t.value){ const c = WA.conversas.find(x => x.id === WA.sel); if(c) atualizar(c.id, { etiquetas: [...(c.etiquetas||[]), t.value] }); } });
/* v0.9.41: Esc na conversa fecha e mostra o painel do atendimento (mini relatório, como no Megazap) */
window.addEventListener('keydown', ev => { if(ev.key !== 'Escape' || ev.defaultPrevented || WA.pop || WA.sug || WA.emoji || !WA.sel || WA.modo !== 'lista' || WA.config || WA.cad || WA.nova) return;
  if(!document.querySelector('.wa .wa-chat .wa-topo')) return; const dr = document.getElementById('drawer'); if(dr && !dr.hidden) return;
  if(document.querySelector('.lightbox, .rowmenu, .wa-pop')) return;
  ev.preventDefault(); if(WA.acao){ WA.acao = null; WA.form = {}; redesenha(); return; }
  WA.sel = null; WA.acao = null; redesenha(); });
document.addEventListener('paste', async ev => { const t = ev.target; if(!(t && t.matches && t.matches('[data-wa-txt]'))) return; const cd = ev.clipboardData; if(!cd) return;
  if((cd.getData('text/plain') || '').trim()) return;   // texto colado segue normal
  const img = [...(cd.files || [])].find(f => /^image\//.test(f.type)) || [...(cd.items || [])].filter(i => i.kind === 'file' && /^image\//.test(i.type)).map(i => i.getAsFile()).find(Boolean);
  if(!img || !WA.temArq || !WA.sel) return; ev.preventDefault();
  const ext = (img.type.split('/')[1] || 'png').replace('jpeg','jpg'); const agora = new Date(); const p2 = n => String(n).padStart(2,'0');
  const f = new File([img], `imagem-colada-${agora.getFullYear()}${p2(agora.getMonth()+1)}${p2(agora.getDate())}-${p2(agora.getHours())}${p2(agora.getMinutes())}${p2(agora.getSeconds())}.${ext}`, { type: img.type });
  const id = WA.sel; WA.subindo = true; let a = null; try { const p = subirArquivo(f, 'saida'); redesenha(); a = await p; } catch(e){ aviso(e.message || String(e), true); }
  WA.subindo = false; if(a){ WA.anexo[id] = a; aviso('Imagem colada. Escreva uma legenda se quiser e clique em Enviar.'); } redesenha(); requestAnimationFrame(() => { const x = document.querySelector('[data-wa-txt]'); if(x) x.focus(); }); });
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
html.modo-wa .wa-acts{display:none}html.modo-wa .wa{height:calc(100vh - var(--wa-top, 96px) - 16px);min-height:360px}@media (max-width:760px){html.modo-wa .wa{height:auto}}
html.modo-wa .wa-cab{display:flex;align-items:center;gap:6px 18px;flex-wrap:wrap}html.modo-wa .wa-cab .head{margin:0;flex:none}html.modo-wa .wa-cab .head>div:first-child{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}html.modo-wa .wa-cab h1{font-size:20px;margin:0}html.modo-wa .wa-cab .head p{margin:0}html.modo-wa .wa-cab .wa-barra-eu{margin:0}
.wa{display:grid;grid-template-columns:320px minmax(0,1fr);height:calc(100vh - 170px);min-height:460px;border:1px solid var(--line,#dce1e9);border-radius:10px;overflow:hidden;background:var(--surface,#fff)}
.wa-lista{display:flex;flex-direction:column;border-right:1px solid var(--line,#dce1e9);min-height:0}
.wa-lista input[type=search]{margin:10px;width:calc(100% - 20px)}
.wa-filtros{display:flex;gap:4px;flex-wrap:wrap;padding:0 10px 8px}
.wa-abas{display:flex;gap:0;margin:0 10px 8px;border:1px solid var(--line,#dce1e9);border-radius:8px;overflow:hidden}
.wa-abas button{flex:1;border:0;background:none;padding:6px 4px;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--muted,#566771);display:flex;gap:6px;align-items:center;justify-content:center;border-right:1px solid var(--line,#dce1e9)}
.wa-abas button:last-child{border-right:0}
.wa-abas button b{font-size:11px;min-width:18px;padding:0 5px;border-radius:999px;background:var(--surface-2,#eef2f6);color:inherit}
.wa-abas button.on{background:var(--accent,#2747b8);color:var(--accent-ink,#fff)}.wa-abas button.on b{background:rgba(255,255,255,.25)}
.wa-abas button.pendentes:not(.on) b{background:var(--warn-soft,#fbf0dc);color:var(--warn,#9a6410)}
.wa-funil-filtros .wa-abas{margin:0;min-width:300px}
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
.wa-seq{display:flex;flex-direction:column;gap:8px}.wa-seq-i{display:grid;grid-template-columns:22px 1fr auto;gap:8px;align-items:start;border:1px solid var(--line,#dce1e9);border-radius:8px;padding:8px;background:var(--surface,#fff)}.wa-seq-i>b{font-size:12px;color:var(--muted,#5a6576);padding-top:6px}.wa-seq-i>div{display:flex;flex-direction:column;gap:6px}.wa-seq-arq{display:flex;gap:6px;flex-wrap:wrap}.wa-seq-arq select{flex:1;min-width:180px}.wa-seq-i .ord{display:flex;gap:4px}.wa-seqbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.wa-seqbar small{margin-right:auto}
.wa-abascad{display:flex;gap:4px;flex-wrap:wrap;margin-right:auto}.wa-abascad .btn{padding:6px 8px;line-height:0}.wa-abascad svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.wa-abascad .btn.on{background:var(--accent,#0B7F66);border-color:var(--accent,#0B7F66);color:#fff}
.wa-acoes{display:flex;gap:6px;flex-wrap:wrap}.wa-acoes select{width:auto}
.wa-msgs{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:6px;background:var(--surface-2,#f3f5f8)}
.wa-msgs label{display:flex;flex-direction:column;gap:4px;max-width:360px;font-size:13px}
.wa-b{max-width:72%;padding:7px 10px;border-radius:10px;background:var(--surface,#fff);border:1px solid var(--line,#e3e7ee);align-self:flex-start}
.wa-b.saida{align-self:flex-end;background:#dcf8c6;border-color:#c9e9b0;color:#17202c}
.wa-b.falhou{border-color:var(--bad,#b8322b)}
.wa-b p{margin:0;white-space:normal;overflow-wrap:anywhere}.wa-b .h{display:block;text-align:right;font-size:11px;opacity:.7;margin-top:2px}
.wa-b .tag{display:block;font-size:11px;opacity:.7}.wa-b .erro{display:block;color:var(--bad,#b8322b);font-size:12px}
.wa-rodape{border-top:1px solid var(--line,#dce1e9);padding:10px 14px;display:flex;flex-direction:column;gap:8px;position:relative}
.wa-emo-pop{position:absolute;bottom:calc(100% - 4px);left:12px;z-index:30;width:min(560px,calc(100% - 24px));height:min(440px,62vh);display:flex;flex-direction:column;background:var(--surface,#fff);border:1px solid var(--line,#dce1e9);border-radius:16px;box-shadow:0 10px 32px rgba(0,0,0,.22);overflow:hidden}
.wa-emo-cats{display:flex;justify-content:space-between;padding:8px 12px 0;border-bottom:1px solid var(--line,#dce1e9)}.wa-emo-cats button{border:0;background:none;padding:6px 6px 8px;cursor:pointer;color:var(--muted,#5a6576);border-bottom:3px solid transparent}.wa-emo-cats button:hover{color:var(--accent,#0B7F66);border-bottom-color:var(--accent,#0B7F66)}
.wa-emo-pop svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;display:block}
.wa-emo-busca{padding:10px 12px 4px}.wa-emo-busca input{width:100%;border-radius:20px;background:var(--surface-2,#f3f5f8);border:0;padding:8px 14px}
.wa-emo-corpo{flex:1;overflow:auto;padding:0 12px 8px}.wa-emo-corpo h4{margin:12px 2px 6px;font-size:13px;font-weight:600;color:var(--muted,#5a6576)}
.wa-emo-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(42px,1fr));gap:2px}.wa-emo-g button{border:0;background:none;font-size:28px;line-height:1;padding:6px 0;border-radius:8px;cursor:pointer;font-family:"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif}.wa-emo-g button:hover{background:var(--surface-2,#eef1f5)}
.wa-emo-rod{display:flex;justify-content:center;padding:6px;border-top:1px solid var(--line,#dce1e9)}.wa-emo-rod button{border:1px solid var(--line,#dce1e9);background:var(--surface,#fff);padding:4px 22px;font-size:18px;cursor:pointer;color:var(--text,#1b2330)}.wa-emo-rod button:first-child{border-radius:16px 0 0 16px}.wa-emo-rod button:last-child{border-radius:0 16px 16px 0;border-left:0}.wa-emo-rod button.on{background:var(--surface-2,#e6ebf1)}
.wa-emo-topo{display:flex;justify-content:space-between;align-items:center;padding:12px 14px 4px}
.wa-figs2{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:8px;padding-top:6px}.wa-figs2 .wa-fig>button:first-child{width:100%;border:0;background:none;border-radius:10px;padding:4px;cursor:pointer}.wa-figs2 .wa-fig>button:first-child:hover{background:var(--surface-2,#eef1f5)}.wa-figs2 .wa-fig img{width:100%;height:96px;object-fit:contain;display:block}
.wa-fig-nova{display:flex;flex-direction:column;align-items:center;justify-content:center;height:104px;border:2px dashed var(--line,#dce1e9);border-radius:10px;cursor:pointer;color:var(--muted,#5a6576)}.wa-fig-nova span{font-size:30px;line-height:1}.wa-fig-nova small{font-size:11px}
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
.wa-qrlin{display:flex;flex-wrap:wrap;align-items:center;gap:8px;border-top:1px solid var(--line,#dce1e9);padding-top:8px}.wa-qrlin .wa-acoes{margin-left:auto}
.wa-qrimg{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center}.wa-qrimg img{width:260px;height:260px;background:#fff;padding:8px;border-radius:8px}
.wa-figs{display:flex;flex-wrap:wrap;gap:6px;max-height:260px;overflow:auto}.wa-fig{position:relative}.wa-fig>button:first-child{border:1px solid var(--line,#dce1e9);background:var(--surface,#fff);border-radius:8px;padding:2px;cursor:pointer}.wa-fig img{width:72px;height:72px;object-fit:contain;display:block}.wa-fig-x{position:absolute;top:-4px;right:-4px;width:18px;height:18px;border-radius:50%;border:0;background:#b8322b;color:#fff;font-size:12px;line-height:18px;padding:0;cursor:pointer}
.wa-conta{background:var(--surface,#fff);border:1px solid var(--line,#dce1e9);border-radius:10px;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.wa-conta h3{margin:0;font-size:15px}.wa-grade{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px}
.wa-grade label{display:flex;flex-direction:column;gap:4px;font-size:13px;max-width:none}.wa-conta .wa-acoes{align-items:center}.wa-nota{font-size:12px;color:var(--muted,#5a6576);margin:0}
.wa-apagada{display:block;font-size:11.5px;font-style:italic;color:#b42318;margin-top:2px}.wa-transc{display:block;font-size:12.5px;font-style:italic;opacity:.85;margin:0 0 4px;max-width:300px}.wa-transc-btn{font-size:12px;display:block;margin-bottom:4px}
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
.wa-barra-eu{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:-4px 0 10px;font-size:13px}
.wa-eu{display:inline-flex;align-items:center;gap:6px}.wa-eu select{width:auto;padding:2px 6px;font-size:13px}
.wa-pt{display:inline-block;width:9px;height:9px;border-radius:50%;background:#a3aab5;flex:none;vertical-align:middle}.wa-pt.online{background:#16a34a}.wa-pt.ausente{background:#eab308}
.wa-online{display:flex;gap:10px;flex-wrap:wrap;color:var(--muted,#5a6576)}.wa-online span{display:inline-flex;align-items:center;gap:4px}
.wa-raio.on{background:var(--accent,#0B7F66);color:var(--accent-ink,#fff)}
.wa-bolha{display:inline-block;min-width:18px;padding:0 5px;border-radius:999px;background:#25d366;color:#fff;font-size:11px;text-align:center}
.wa-abasnum{display:flex;gap:0;margin:0 10px 8px;border:1px solid var(--line,#dce1e9);border-radius:8px;overflow:hidden}
.wa-abasnum button{flex:1;border:0;background:none;padding:6px 8px;font:inherit;font-size:13px;cursor:pointer;color:inherit;border-right:1px solid var(--line,#dce1e9)}.wa-abasnum button:last-child{border-right:0}
.wa-abasnum button.on{background:#25d366;color:#fff;font-weight:600}.wa-abasnum button.qr.on{background:#2f80ed}.wa-abasnum button:not(.on).qr{color:#1a5fb4}
.wa-abasnum i{font-style:normal;background:#fff;color:#128c4b;border-radius:999px;font-size:11px;padding:0 6px;font-weight:700;margin-left:2px}.wa-abasnum button:not(.on) i{background:#25d366;color:#fff}.wa-abasnum button.qr:not(.on) i{background:#2f80ed}.wa-abasnum button.qr.on i{color:#1a5fb4}
.wa-funil-filtros .wa-abasnum{margin:0;min-width:260px}
.wa-item .av,.wa-card .av,.wa-topo-av{overflow:hidden}.wa-item .av img,.wa-card .av img,.wa-topo-av img{width:100%;height:100%;object-fit:cover;display:block}
.wa-topo-q{display:flex;gap:10px;align-items:center;min-width:0}.wa-topo-av{width:38px;height:38px;border-radius:50%;flex:none;display:grid;place-items:center;background:#25d36633}
.wa-item.qr .av,.wa-card.qr .av{background:#2f80ed2e;color:#1a5fb4}.wa-item.qr .mt i,.wa-card.qr .dir i{background:#2f80ed}.wa-item.qr .mt small.esp{color:#1a5fb4}.wa-item.qr.sel{background:#e3eefc}
.wa-card.qr{border-left:3px solid #2f80ed}
.wa-chat.qr .wa-msgs{background:#e9f1fc}.wa-chat.qr .wa-b.saida{background:#d3e5ff;border-color:#b3d0f7}.wa-chat.qr .wa-topo{border-bottom:2px solid #2f80ed}.wa-chat.qr .wa-topo-av{background:#2f80ed2e}
.wa-chat.qr .btn.pri{background:#2f80ed;border-color:#2f80ed;color:#fff}
.wa-dep-l{display:flex;align-items:center;gap:4px;font-size:11px}.wa-num-l{display:inline-block;font-size:10px;font-weight:600;padding:0 6px;border-radius:999px;background:#e3f6ef;color:#0b7f66;margin-left:4px;vertical-align:middle}.wa-num-l.qr{background:#e3eefc;color:#1a5fb4}.wa-dep-l i{width:8px;height:8px;border-radius:2px;display:inline-block}
.wa-buscabar{display:flex;gap:8px;align-items:center;padding:6px 14px;border-bottom:1px solid var(--line,#dce1e9)}.wa-buscabar input{flex:1}.wa-buscabar small{color:var(--muted,#5a6576);white-space:nowrap}
.wa-b mark{background:#fde047;color:inherit;border-radius:2px;padding:0 1px}
.wa-citando{border-left:3px solid var(--accent,#0B7F66)}
.wa-cit{border-left:3px solid var(--accent,#0B7F66);background:#0000000d;border-radius:6px;padding:4px 8px;margin-bottom:4px;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical}
.wa-cit small{display:block;font-weight:600;color:var(--accent,#0B7F66)}
.wa-autor{display:block;font-size:11px;font-weight:600;opacity:.75;margin-bottom:2px}
.wa-b{position:relative}
.wa-audio{display:flex;align-items:center;gap:6px}.wa-audio audio{max-width:240px}
.wa-vel{border:1px solid var(--line,#dce1e9);background:var(--surface,#fff);border-radius:999px;font-size:11px;padding:1px 7px;cursor:pointer;color:inherit}
.wa-ctt{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border:1px solid var(--line,#dce1e9);border-radius:8px;background:var(--surface,#fff);margin:2px 0}
.wa-loc{display:block;padding:4px 0}
.wa-bts{display:flex;flex-direction:column;gap:4px;margin-top:6px}.wa-bts span{border:1px solid var(--line,#dce1e9);border-radius:6px;padding:4px 8px;text-align:center;color:#0a7cbd;background:var(--surface,#fff);font-size:13px}
.wa-reac{position:absolute;bottom:-11px;right:8px;background:var(--surface,#fff);border:1px solid var(--line,#dce1e9);border-radius:999px;padding:0 5px;font-size:13px;line-height:20px}
.wa-b-acts{position:absolute;top:-14px;right:6px;display:none;gap:2px;background:var(--surface,#fff);border:1px solid var(--line,#dce1e9);border-radius:999px;padding:1px 4px;box-shadow:0 2px 6px #0002}
.wa-b:hover .wa-b-acts,.wa-b:focus-within .wa-b-acts{display:flex}
.wa-b-acts button,.wa-reagir button,.wa-emojis button{border:0;background:none;cursor:pointer;font-size:15px;padding:2px 4px;border-radius:6px;color:inherit}
.wa-b-acts button:hover,.wa-reagir button:hover,.wa-emojis button:hover{background:var(--surface-2,#f0f2f5)}
.wa-reagir{display:flex;gap:2px;margin-top:4px;background:var(--surface,#fff);border:1px solid var(--line,#dce1e9);border-radius:999px;padding:2px 6px;width:max-content}
.wa-bt-emoji svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;vertical-align:middle}.wa-bt-emoji circle{fill:currentColor;stroke:none}
.wa-emo-abas{display:flex;gap:4px;margin:0 0 6px}.wa-emo-abas button{border:1px solid var(--line,#dce1e9);background:var(--surface,#fff);border-radius:16px;padding:4px 12px;font:inherit;font-size:13px;cursor:pointer}.wa-emo-abas button.on{background:var(--accent,#0B7F66);border-color:var(--accent,#0B7F66);color:#fff}
.wa-emojis{display:grid;grid-template-columns:repeat(auto-fill,minmax(34px,1fr));gap:2px;max-height:160px;overflow:auto;padding:6px;border:1px solid var(--line,#dce1e9);border-radius:8px;margin:0 0 6px;background:var(--surface,#fff)}
.wa-enc{display:flex;flex-direction:column;gap:4px;max-height:240px;overflow:auto}.wa-enc .btn{text-align:left;justify-content:flex-start}
.wa-cop{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px}.wa-cop .btn{font-size:12px;padding:3px 9px}
.wa-prod{display:flex;gap:10px;align-items:center;padding:4px 0;border-bottom:1px solid var(--line,#eef1f5)}.wa-prod span{flex:1}
.wa-hist{display:flex;flex-direction:column;padding:5px 0;border-bottom:1px solid var(--line,#eef1f5)}.wa-hist small{color:var(--muted,#5a6576)}
.wa-horario{display:flex;flex-direction:column;gap:6px;margin:6px 0}.wa-horario .wa-chk{display:flex;gap:8px;align-items:center}.wa-horario .wa-chk span{width:72px}.wa-horario input[type=time]{width:auto}
.wa-acesso{border:1px solid var(--line,#dce1e9);border-radius:8px;padding:6px 10px;margin:6px 0}.wa-acesso summary{cursor:pointer}.wa-acesso summary small{color:var(--muted,#5a6576);margin-left:6px}
.wa-dep{border:1px solid var(--line,#eef1f5);border-radius:8px;padding:6px;margin:6px 0}.wa-dep-membros{display:flex;flex-wrap:wrap;gap:4px 14px;padding:4px 6px}
.wa-tpl{grid-template-columns:24px minmax(0,1fr) minmax(0,220px) auto}.wa-tpl span{display:flex;flex-direction:column;min-width:0}.wa-tpl small{color:var(--muted,#5a6576);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wa-pasta{margin:12px 0 4px;font-size:13px;color:var(--muted,#5a6576)}
.wa-tar-nova{border:1px solid var(--line,#dce1e9);border-radius:8px;padding:10px;margin-bottom:12px}
.wa-recados{display:flex;flex-direction:column;min-height:0}.wa-rec-lista{max-height:55vh}
.wa-tab td.venc,small.venc{color:var(--bad,#b8322b);font-weight:600}
.wa-proximas{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;padding:7px 14px;background:var(--accent-soft,#e3f5ef);border-bottom:1px solid var(--line,#dce1e9);font-size:12.5px}
.wa-proximas b{margin-right:4px}.wa-proximas .venc{color:var(--bad,#b8322b);font-weight:600}.wa-proximas small{color:var(--muted,#5a6576)}
.wa-crm-at{border:1px solid var(--line,#dce1e9);border-radius:8px;padding:6px 10px;margin:6px 0}
.wa-saude{margin:0 0 10px}
</style>`;
// Janela de emojis/figurinhas fecha com Esc ou clicando fora dela (como no WhatsApp Web)
document.addEventListener('mousedown', ev => { if(!WA.emoji) return; const t = ev.target;
  if(t.closest && (t.closest('.wa-emo-pop') || t.closest('[data-act="wa-emoji"]') || t.closest('[data-wa-txt]'))) return;
  WA.emoji = false; redesenha(); });
window.addEventListener('keydown', ev => { if((ev.key === 'Escape' || ev.key === 'Esc') && WA.emoji && !WA.sug){ ev.preventDefault(); WA.emoji = false; redesenha(); } }, true);
// Voltou a digitar na mensagem: a janela some sozinha
document.addEventListener('input', ev => { if(WA.emoji && ev.target.matches && ev.target.matches('[data-wa-txt]')){ WA.emoji = false; redesenha(); requestAnimationFrame(() => { const x = document.querySelector('[data-wa-txt]'); if(x && document.activeElement !== x){ const p = x.value.length; x.focus(); x.setSelectionRange(p, p); } }); } });
})();
