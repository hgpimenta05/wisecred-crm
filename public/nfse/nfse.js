/* =====================================================================
   Wisecred CRM — Financeiro › Notas fiscais (NFS-e, padrão nacional)
   Encaixe: aba 'nfse' do Financeiro chama window.vNfse(); cliques usam data-nf.
   A emissão roda no servidor (/api/nfse) com o certificado A1 guardado no cofre.
   Usa do CRM: h, render, toast, S, pode, abrirDrawer, fecharDrawer, money, gravar, novoId, hoje, cad.
   ===================================================================== */
(function(){
const NF = window.NF = { notas:[], cfg:null, carregado:false, carregando:false, f:{ amb:'homologacao', sit:'', q:'', de:'', ate:'' }, ocupado:false, xml:{} };
const esc = v => window.h(v);
const aviso = (m, erro) => window.toast(m, erro);
const redesenha = () => window.render && window.render();
const $ = s => document.querySelector(s);
const so = v => String(v ?? '').replace(/\D/g, '');
const brl = v => window.money ? window.money(v) : (+v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const dataBR = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '';
const dataHoraBR = iso => iso ? new Date(iso).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}) : '';
const diaBR = d => d ? String(d).slice(0,10).split('-').reverse().join('/') : '';
const fDoc = s => { const d = so(s); return d.length===14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,'$1.$2.$3/$4-$5') : d.length===11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/,'$1.$2.$3-$4') : d; };
const lerValor = s => { s = String(s ?? '').trim().replace(/[R$\s]/g,''); if(!s) return 0; if(s.includes(',')) s = s.replace(/\./g,'').replace(',','.'); return Math.round(parseFloat(s)*100)/100 || 0; };
const dec2 = v => (+v||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
const hojeBR = () => { const d = new Date(Date.now() - 3*3600e3); return d.toISOString().slice(0,10); };
const pode = (m, a) => window.pode ? window.pode(m, a) : true;
const souMaster = () => pode('master','x');
const COLS = 'id,ambiente,serie,numero_dps,id_dps,situacao,chave,numero_nfse,tomador_nome,tomador_doc,valor,competencia,descricao,pedido,erros,alertas,cancel_motivo,criado_email,criado_em,emitida_em,cancelada_em';
const SIT = { processando:['Processando','pen'], emitida:['Emitida','ave'], rejeitada:['Recusada','can'], cancelada:['Cancelada','pag'], erro:['Sem resposta','pen'] };
const AMB = { homologacao:'Homologação', producao:'Produção' };
const OP_SN = [['1','Não optante (Lucro Presumido/Real)'],['2','MEI'],['3','Simples Nacional (ME/EPP)']];
const REG_AP = [['1','Tributos federais e ISS pelo Simples Nacional'],['2','Federais pelo SN e ISS pela NFS-e'],['3','Federais e ISS pela NFS-e']];
const REG_ESP = [['0','Nenhum'],['1','Ato cooperado'],['2','Estimativa'],['3','Microempresa municipal'],['4','Notário ou registrador'],['5','Profissional autônomo'],['6','Sociedade de profissionais'],['9','Outros']];
const RET = [['1','Não retido'],['2','Retido pelo tomador'],['3','Retido pelo intermediário']];
const MOTIVOS = [['1','Erro na emissão'],['2','Serviço não prestado'],['9','Outros']];
const sel = (nome, lista, v) => `<select name="${nome}">${lista.map(([k,r]) => `<option value="${k}"${String(v)===k?' selected':''}>${esc(r)}</option>`).join('')}</select>`;

/* ---------- estilo próprio ---------- */
if(!document.getElementById('nf-css')){ const st = document.createElement('style'); st.id = 'nf-css'; st.textContent = `
.nf-kv{display:grid;grid-template-columns:150px minmax(0,1fr);gap:6px 12px;font-size:13px}.nf-kv dt{color:var(--muted)}.nf-kv dd{margin:0;word-break:break-word}
.nf-err{border:1px solid var(--bad);background:var(--bad-soft);border-radius:8px;padding:10px 12px;font-size:13px}.nf-err li{margin:2px 0}
.nf-ok{border:1px solid var(--ok);background:var(--ok-soft);border-radius:8px;padding:10px 12px;font-size:13px}
.nf-warn{border:1px solid var(--warn);background:var(--warn-soft);border-radius:8px;padding:10px 12px;font-size:13px;color:var(--ink)}
.nf-amb{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}.nf-amb button{border:0;background:transparent;padding:6px 12px;font:inherit;font-size:13px;cursor:pointer;color:var(--muted)}
.nf-amb button.on{background:var(--accent);color:#fff;font-weight:600}.nf-amb button:disabled{opacity:.45;cursor:not-allowed}
.nf-chave{font-family:ui-monospace,monospace;font-size:12px;letter-spacing:.02em}
.nf-btns{display:flex;flex-wrap:wrap;gap:8px}`; document.head.appendChild(st); }

/* ---------- dados ---------- */
async function carregar(forcar){
  if(!window.sb || NF.carregando || (NF.carregado && !forcar)) return; NF.carregando = true;
  try {
    const [c, n] = await Promise.all([
      sb.from('nfse_config').select('empresa_id,dados,serie,prox_homolog,prox_producao,producao_liberada,cert_info,atualizado_em').maybeSingle(),
      sb.from('nfse_notas').select(COLS).order('criado_em', {ascending:false}).limit(1000),
    ]);
    if(c.error) throw c.error; if(n.error) throw n.error;
    NF.cfg = c.data; NF.notas = n.data || []; NF.carregado = true; NF.erroCarga = '';
  } catch(e){ NF.erroCarga = /nfse_/.test(e.message||'') ? 'O banco ainda não tem as tabelas da nota fiscal. Rode o SQL de instalação (20261208000015_nfse.sql).' : 'Não foi possível carregar as notas: ' + (e.message||e); }
  NF.carregando = false; redesenha();
}
async function api(corpo){
  const { data } = await sb.auth.getSession(); const token = data && data.session && data.session.access_token;
  if(!token) throw new Error('Faça login novamente.');
  const r = await fetch('/api/nfse', { method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer ' + token}, body: JSON.stringify(corpo) });
  let j = {}; try { j = await r.json(); } catch { j = { erro: r.status===404 ? 'O emissor de NFS-e ainda não está publicado no servidor.' : 'Resposta inválida do servidor (HTTP ' + r.status + ').' }; }
  if(!r.ok || j.erro){ const e = new Error(j.erro || ('HTTP ' + r.status)); e.dados = j; throw e; }
  return j;
}
const listaErros = es => (es && es.length) ? `<ul style="margin:6px 0 0;padding-left:18px">${es.map(e => `<li><b>${esc(e.codigo||'')}</b> ${esc(e.descricao||'')}${e.complemento?` <span class="muted">(${esc(e.complemento)})</span>`:''}</li>`).join('')}</ul>` : '';
function msgErro(e){ return esc(e.message) + listaErros(e.dados && e.dados.erros); }

/* ---------- tela principal ---------- */
function vNfse(){
  if(!window.sb) return '<div class="panel"><div class="body empty">A emissão de nota fiscal funciona só no sistema on-line (com login), não no modo demonstração.</div></div>';
  if(!NF.carregado){ carregar(); return `<div class="panel"><div class="body empty">${NF.erroCarga ? esc(NF.erroCarga) : 'Carregando notas fiscais…'}</div></div>`; }
  const cfg = NF.cfg || {}; const d = cfg.dados || {}; const cert = cfg.cert_info;
  const vencido = cert && new Date(cert.validoAte) < new Date(); const venceLogo = cert && !vencido && (new Date(cert.validoAte) - new Date()) < 30*864e5;
  const pend = [];
  if(!d.cnpj || !d.cMun || !d.cTribNac) pend.push('os dados fiscais da empresa');
  if(!cert) pend.push('o certificado A1');
  const f = NF.f; const q = (f.q||'').toLowerCase();
  const l = NF.notas.filter(n => n.ambiente===f.amb && (!f.sit || n.situacao===f.sit) && (!q || [n.tomador_nome, n.tomador_doc, n.numero_nfse, n.descricao, n.chave].some(x => String(x||'').toLowerCase().includes(q)))
    && (!f.de || (n.criado_em||'').slice(0,10) >= f.de) && (!f.ate || (n.criado_em||'').slice(0,10) <= f.ate));
  const tot = l.filter(n => n.situacao==='emitida').reduce((a,n) => a + (+n.valor||0), 0);
  return `<div class="head"><div><h1>Notas fiscais (NFS-e)</h1><p>${l.length} no filtro · ${brl(tot)} em notas emitidas · padrão nacional (Emissor Nacional)</p></div>
    <div class="actions">${souMaster()?'<button class="btn" data-nf="config">Configuração</button>':''}${pode('financeiro','criar')?`<button class="btn pri" data-nf="nova"${pend.length?' disabled title="Termine a configuração"':''}>+ Emitir nota</button>`:''}</div></div>
  ${pend.length ? `<div class="nf-warn" style="margin-bottom:12px">Para emitir, ${souMaster() ? `cadastre ${pend.join(' e ')} em <a href="#" data-nf="config">Configuração</a>.` : `o master precisa cadastrar ${pend.join(' e ')}.`}</div>` : ''}
  ${vencido ? '<div class="nf-err" style="margin-bottom:12px">O certificado A1 está vencido. Cadastre um novo em Configuração.</div>' : venceLogo ? `<div class="nf-warn" style="margin-bottom:12px">O certificado A1 vence em ${dataBR(cert.validoAte)}. Renove antes para não parar a emissão.</div>` : ''}
  <div class="filters"><div class="nf-amb" role="group" aria-label="Ambiente"><button type="button" data-nf="amb" data-v="homologacao" class="${f.amb==='homologacao'?'on':''}">Homologação (teste)</button><button type="button" data-nf="amb" data-v="producao" class="${f.amb==='producao'?'on':''}">Produção</button></div>
    <select data-nff="sit" aria-label="Situação"><option value="">Todas as situações</option>${Object.entries(SIT).map(([k,[r]]) => `<option value="${k}"${f.sit===k?' selected':''}>${r}</option>`).join('')}</select>
    <input type="search" data-nff="q" value="${esc(f.q)}" placeholder="Tomador, CNPJ, número…" style="width:220px">
    <label class="muted" style="font-size:12.5px;display:flex;gap:6px;align-items:center">De <input type="date" data-nff="de" value="${esc(f.de)}"></label><label class="muted" style="font-size:12.5px;display:flex;gap:6px;align-items:center">até <input type="date" data-nff="ate" value="${esc(f.ate)}"></label>
    <button type="button" class="btn sm" data-nf="recarregar">Atualizar</button></div>
  ${f.amb==='homologacao' ? '<p class="muted" style="font-size:12.5px;margin:0 0 8px">Homologação = notas de teste, sem valor fiscal (o PDF sai com o aviso “sem validade jurídica”).</p>' : cfg.producao_liberada ? '' : '<p class="muted" style="font-size:12.5px;margin:0 0 8px">A emissão em produção ainda não foi liberada pelo master (Configuração).</p>'}
  <div class="tablewrap"><table><thead><tr><th>Data</th><th>Nº NFS-e</th><th>DPS</th><th>Tomador</th><th>Descrição</th><th class="r">Valor</th><th>Situação</th><th>Arquivos</th></tr></thead><tbody>
  ${l.length ? l.map(n => { const [sr, sc] = SIT[n.situacao] || [n.situacao,'pen']; return `<tr class="click" data-nf="ver" data-id="${esc(n.id)}"><td class="num">${dataBR(n.emitida_em || n.criado_em)}</td><td class="num"><b>${esc(n.numero_nfse||'—')}</b></td><td class="num muted">${esc(n.serie)}-${esc(n.numero_dps)}</td>
    <td>${esc(n.tomador_nome||'Sem tomador')}<br><small class="muted">${esc(fDoc(n.tomador_doc))}</small></td><td>${esc(String(n.descricao||'').slice(0,70))}${String(n.descricao||'').length>70?'…':''}</td><td class="r num">${brl(n.valor)}</td><td><span class="pill c-${sc}">${sr}</span></td><td style="white-space:nowrap">${n.situacao==='emitida'||n.situacao==='cancelada' ? `<button type="button" class="btn sm" data-nf="pdf" data-id="${esc(n.id)}" title="Baixar o DANFSe em PDF">PDF</button> <button type="button" class="btn sm" data-nf="xml" data-id="${esc(n.id)}" title="Baixar o XML da nota">XML</button>` : ''}</td></tr>`; }).join('')
   : `<tr><td colspan="8" class="empty">Nenhuma nota ${f.amb==='homologacao'?'de teste ':''}no filtro.</td></tr>`}</tbody></table></div>`;
}

/* ---------- ver nota ---------- */
function verNota(id){
  const n = NF.notas.find(x => x.id===id); if(!n) return;
  const [sr, sc] = SIT[n.situacao] || [n.situacao,'pen']; const p = n.pedido || {}; const tm = p.tomador || {};
  window.abrirDrawer({tipo:'nfse', id}, n.numero_nfse ? `NFS-e nº ${n.numero_nfse}` : `DPS ${n.serie}-${n.numero_dps}`, `
  <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="pill c-${sc}">${sr}</span><span class="chip${n.ambiente==='producao'?' ok':''}">${AMB[n.ambiente]}</span></div>
  ${n.situacao==='rejeitada' ? `<div class="nf-err">O Emissor Nacional recusou esta DPS. Corrija e emita de novo (use “Emitir de novo”).${listaErros(n.erros)}</div>` : ''}
  ${n.situacao==='erro' ? `<div class="nf-warn">Não houve resposta do Emissor Nacional. Clique em <b>Consultar</b> para saber se a nota foi gerada.${listaErros(n.erros)}</div>` : ''}
  ${n.situacao==='cancelada' && n.cancel_motivo ? `<div class="nf-warn">Cancelada em ${dataHoraBR(n.cancelada_em)}: ${esc((MOTIVOS.find(m => m[0]===String(n.cancel_motivo.cMotivo))||[])[1]||'')} — ${esc(n.cancel_motivo.xMotivo||'')}</div>` : ''}
  ${n.alertas && n.alertas.length ? `<div class="nf-warn">Avisos do Emissor Nacional:${listaErros(n.alertas)}</div>` : ''}
  <dl class="nf-kv">
    <dt>Tomador</dt><dd>${esc(n.tomador_nome||'—')} ${n.tomador_doc?`<span class="muted">${esc(fDoc(n.tomador_doc))}</span>`:''}</dd>
    ${tm.email?`<dt>E-mail</dt><dd>${esc(tm.email)}</dd>`:''}
    <dt>Serviço</dt><dd style="white-space:pre-wrap">${esc(n.descricao)}</dd>
    <dt>Valor</dt><dd><b>${brl(n.valor)}</b></dd>
    <dt>Competência</dt><dd>${diaBR(n.competencia)}</dd>
    <dt>DPS</dt><dd>série ${esc(n.serie)}, nº ${esc(n.numero_dps)}</dd>
    ${n.chave?`<dt>Chave de acesso</dt><dd class="nf-chave">${esc(n.chave)}</dd>`:''}
    <dt>Emitida por</dt><dd>${esc(n.criado_email||'')} em ${dataHoraBR(n.criado_em)}</dd>
  </dl>
  <div class="nf-btns">
    ${n.situacao==='emitida'||n.situacao==='cancelada' ? `<button class="btn pri" data-nf="pdf" data-id="${esc(id)}">Baixar PDF</button><button class="btn" data-nf="xml" data-id="${esc(id)}">Baixar XML</button><button class="btn" data-nf="danfse" data-id="${esc(id)}">Ver / imprimir</button>` : ''}
    ${n.situacao!=='rejeitada' ? `<button class="btn" data-nf="consultar" data-id="${esc(id)}">Consultar no Emissor Nacional</button>` : ''}
    ${n.situacao==='rejeitada' && pode('financeiro','criar') ? `<button class="btn pri" data-nf="repetir" data-id="${esc(id)}">Emitir de novo</button>` : ''}
    ${n.situacao==='emitida' && n.ambiente==='producao' && pode('financeiro','criar') && !lancDe(id) ? `<button class="btn" data-nf="lancar" data-id="${esc(id)}">Lançar recebimento</button>` : ''}
    ${n.situacao==='emitida' && pode('financeiro','excluir') ? `<button class="btn danger" data-nf="cancelar" data-id="${esc(id)}" style="margin-left:auto">Cancelar nota</button>` : ''}
  </div>
  ${lancDe(id) ? `<p class="muted" style="font-size:12.5px">Recebimento lançado no Financeiro (vencimento ${diaBR(lancDe(id).vencimento)}).</p>` : ''}
  <div id="nfCancelBox"></div>`);
}
const lancDe = id => Object.values((window.S && window.S.lancamentos) || {}).find(x => x.nfseId===id);

/* ---------- emitir ---------- */
function tomadoresConhecidos(){
  const m = new Map();
  (((NF.cfg||{}).dados||{}).tomadores||[]).forEach(t => { if(so(t.doc)) m.set(so(t.doc), t); });
  NF.notas.forEach(n => { const t = (n.pedido||{}).tomador; if(t && so(t.doc) && !m.has(so(t.doc))) m.set(so(t.doc), t); });
  Object.values((window.S && window.S.clientes) || {}).forEach(c => { const d = so(c.cpf); if(d && !m.has(d)) m.set(d, { doc:d, nome:c.nome, email:c.email||'' }); });
  return [...m.values()];
}
function formEmitir(base){
  const cfg = NF.cfg || {}; const d = cfg.dados || {}; const b = base || {}; const tm = b.tomador || {}; const e = tm.end || {};
  const amb = b.ambiente || NF.f.amb; const lib = !!cfg.producao_liberada;
  const conhecidos = tomadoresConhecidos(); NF.conhecidos = conhecidos;
  const C = window.cad ? window.cad() : {};
  window.abrirDrawer({tipo:'nfse-nova'}, 'Emitir nota fiscal de serviço', `
  <form class="form" id="nfEmitir">
    <div class="fs"><div class="fshead"><h3>Ambiente</h3></div>
      <div class="checks"><label><input type="radio" name="ambiente" value="homologacao"${amb!=='producao'?' checked':''}> Homologação (teste, sem valor fiscal)</label>
      <label title="${lib?'':'O master precisa liberar a produção em Configuração'}"><input type="radio" name="ambiente" value="producao"${amb==='producao'&&lib?' checked':''}${lib?'':' disabled'}> Produção (nota REAL)</label></div>
      <label id="nfConfProd" class="nf-err" style="display:${amb==='producao'&&lib?'flex':'none'};gap:8px;align-items:center"><input type="checkbox" name="confirmar"> Confirmo que esta é uma nota fiscal REAL, com efeito tributário.</label></div>
    <div class="fs"><div class="fshead"><h3>Tomador do serviço</h3></div>
      <div class="g4"><label class="f s2">CPF ou CNPJ<input type="text" name="t_doc" list="nfTomadores" value="${esc(fDoc(tm.doc))}" placeholder="Digite ou escolha" autocomplete="off"></label><label class="f s2">Nome / razão social<input type="text" name="t_nome" value="${esc(tm.nome)}"></label>
      <label class="f s2">E-mail<input type="email" name="t_email" value="${esc(tm.email)}"></label><label class="f s2">Telefone<input type="tel" name="t_fone" value="${esc(tm.fone)}"></label>
      <label class="f">CEP<input type="text" name="t_cep" value="${esc(e.cep)}" inputmode="numeric" placeholder="Busca o endereço"></label><label class="f s2">Logradouro<input type="text" name="t_xLgr" value="${esc(e.xLgr)}"></label><label class="f">Número<input type="text" name="t_nro" value="${esc(e.nro)}"></label>
      <label class="f s2">Bairro<input type="text" name="t_xBairro" value="${esc(e.xBairro)}"></label><label class="f">Complemento<input type="text" name="t_xCpl" value="${esc(e.xCpl)}"></label><label class="f">Município (IBGE)<input type="text" name="t_cMun" value="${esc(e.cMun)}" inputmode="numeric" title="Preenchido pelo CEP"><small class="muted" id="nfTomMun">${esc(e.municipio||'')}</small></label></div>
      <datalist id="nfTomadores">${conhecidos.map(t => `<option value="${esc(fDoc(t.doc))}">${esc(t.nome)}</option>`).join('')}</datalist>
      <p class="muted" style="font-size:12px;margin:0">Endereço é opcional e só é enviado para tomador pessoa física (CPF). Para CNPJ, a Receita usa o endereço do cadastro dela.</p></div>
    <div class="fs"><div class="fshead"><h3>Serviço</h3></div>
      <label class="f">Descrição do serviço *<textarea name="descricao" rows="4" maxlength="2000">${esc(b.descricao ?? d.descricaoPadrao ?? '')}</textarea></label>
      <div class="g4"><label class="f">Valor (R$) *<input type="text" name="valor" value="${b.valor?dec2(b.valor):''}" inputmode="decimal"></label><label class="f">Competência *<input type="date" name="competencia" value="${esc(b.competencia || hojeBR())}" max="${hojeBR()}"></label>
      <label class="f">Código do serviço<input type="text" name="cTribNac" value="${esc(b.cTribNac || d.cTribNac || '')}" inputmode="numeric" maxlength="8" title="Código de tributação nacional (6 dígitos)"></label><label class="f">Alíquota ISS (%)<input type="text" name="pAliq" value="${esc(b.pAliq ?? d.pAliq ?? '')}" inputmode="decimal"></label>
      <label class="f s2">ISS retido?${sel('tpRetISSQN', RET, b.tpRetISSQN || d.tpRetISSQN || '1')}</label></div>
      <label class="f">Informações complementares (opcional)<textarea name="infoCompl" rows="2" maxlength="2000">${esc(b.infoCompl||'')}</textarea></label></div>
    ${pode('financeiro','criar') ? `<div class="fs"><div class="checks"><label><input type="checkbox" name="lancar"${b.lancar===false?'':' checked'}> Lançar o recebimento no Financeiro (só para nota de produção)</label></div>
      <div class="g4"><label class="f">Vencimento<input type="date" name="venc" value="${esc(b.venc || hojeBR())}"></label><label class="f">Conta bancária<select name="conta">${(window.opts ? window.opts(C.contas||[], b.conta||'', 'Selecione') : '')}</select></label><label class="f s2">Categoria<select name="categoria">${(window.opts ? window.opts(C.categoriasRec||[], b.categoria||'', 'Selecione') : '')}</select></label></div></div>` : ''}
    <div class="checks" style="margin:4px 0"><label><input type="checkbox" name="baixarAuto"${localStorage.getItem('nfse-baixar-auto')==='0'?'':' checked'}> Baixar o PDF e o XML assim que a nota for emitida</label></div>
    <div id="nfRes"></div>
    <div class="formfoot"><button type="button" class="btn" data-nf="fechar">Cancelar</button><button class="btn pri" type="submit" id="nfBtnEmitir">Emitir nota</button></div>
  </form>`);
}
function lerForm(f){
  const fd = new FormData(f); const g = k => String(fd.get(k) ?? '').trim();
  const end = { cep: so(g('t_cep')), xLgr: g('t_xLgr'), nro: g('t_nro'), xBairro: g('t_xBairro'), xCpl: g('t_xCpl'), cMun: so(g('t_cMun')), municipio: ($('#nfTomMun')||{}).textContent || '' };
  return { ambiente: g('ambiente') || 'homologacao', confirmar: !!fd.get('confirmar'),
    tomador: { doc: so(g('t_doc')), nome: g('t_nome'), email: g('t_email'), fone: so(g('t_fone')), end },
    descricao: g('descricao'), valor: lerValor(g('valor')), competencia: g('competencia'), cTribNac: so(g('cTribNac')), pAliq: g('pAliq').replace(',', '.'), tpRetISSQN: g('tpRetISSQN'), infoCompl: g('infoCompl'),
    baixarAuto: !!fd.get('baixarAuto'), lancar: !!fd.get('lancar'), venc: g('venc'), conta: g('conta'), categoria: g('categoria') };
}
async function emitir(f){
  if(NF.ocupado) return; const x = lerForm(f); const res = $('#nfRes');
  if(x.ambiente==='producao' && !x.confirmar){ aviso('Marque a confirmação de nota REAL para emitir em produção.', true); return; }
  if(!x.descricao || !x.valor){ aviso('Informe a descrição e o valor do serviço.', true); return; }
  const e = x.tomador.end; if(!(e.cep || e.xLgr || e.nro || e.xBairro)) x.tomador.end = null;
  else if(!(e.cep && e.xLgr && e.nro && e.xBairro && e.cMun)){ aviso('Para informar o endereço do tomador, preencha CEP (com município), logradouro, número e bairro.', true); return; }
  const nota = { tomador: x.tomador.doc ? x.tomador : null, descricao: x.descricao, valor: x.valor, competencia: x.competencia, cTribNac: x.cTribNac, pAliq: x.pAliq, tpRetISSQN: x.tpRetISSQN, infoCompl: x.infoCompl };
  NF.ocupado = true; const btn = $('#nfBtnEmitir'); if(btn){ btn.disabled = true; btn.textContent = 'Emitindo…'; } if(res) res.innerHTML = '';
  try {
    const r = await api({ acao:'emitir', ambiente: x.ambiente, confirmarProducao: x.ambiente==='producao' && x.confirmar, nota });
    await carregar(true);
    if(x.lancar && r.id && x.ambiente==='producao') await lancar(r.id, { venc: x.venc, conta: x.conta, categoria: x.categoria }, true);
    aviso(`Nota ${r.numero_nfse ? 'nº ' + r.numero_nfse + ' ' : ''}emitida${x.ambiente==='homologacao' ? ' em homologação (teste)' : ''}.`);
    NF.f.amb = x.ambiente; verNota(r.id); redesenha();
    localStorage.setItem('nfse-baixar-auto', x.baixarAuto ? '1' : '0');
    if(r.id && x.baixarAuto){ await baixarXml(r.id); await baixarPdf(r.id); }
  } catch(err){
    if(res){ res.innerHTML = `<div class="nf-err">${msgErro(err)}</div>`; res.scrollIntoView({behavior:'smooth', block:'nearest'}); }
    if(err.dados && err.dados.id) carregar(true);
  } finally { NF.ocupado = false; if(btn && document.body.contains(btn)){ btn.disabled = false; btn.textContent = 'Emitir nota'; } }
}
// Recebimento no Financeiro (só para notas de produção; nota de teste não vira lançamento)
async function lancar(id, op, silencioso){
  const n = NF.notas.find(x => x.id===id); if(!n || !window.gravar) return;
  if(n.ambiente!=='producao'){ if(!silencioso) aviso('Nota de homologação não gera lançamento no Financeiro.', true); return; }
  if(lancDe(id)){ if(!silencioso) aviso('Esta nota já tem recebimento lançado.'); return; }
  const C = window.cad ? window.cad() : {};
  const lanc = { tipo:'receber', competencia: n.competencia || hojeBR(), vencimento: (op && op.venc) || hojeBR(), loja: (C.lojas||[])[0] || '', funcionario:'', conta: (op && op.conta) || '', metodo:'',
    itens:[{ categoria: (op && op.categoria) || '', descricao: `NFS-e ${n.numero_nfse||''} · ${n.tomador_nome||''}`.trim(), qtde:1, valor:+n.valor }], total:+n.valor, pago:false, pagoEm:'',
    obs: `Chave de acesso ${n.chave||''}`, nfseId: n.id, criadoEm:new Date().toISOString(), atualizadoEm:new Date().toISOString() };
  try { await window.gravar('lancamentos', window.novoId(), lanc); if(!silencioso) aviso('Recebimento lançado no Financeiro.'); } catch(e){}
}

/* ---------- consultar / cancelar ---------- */
async function consultar(id){
  if(NF.ocupado) return; NF.ocupado = true; aviso('Consultando o Emissor Nacional…');
  try { const r = await api({ acao:'consultar', id }); await carregar(true); aviso(r.situacao ? `Situação no Emissor Nacional: ${(SIT[r.situacao]||[r.situacao])[0]}.` : (r.mensagem || 'Consulta concluída.')); verNota(id); }
  catch(e){ aviso(e.message, true); }
  finally { NF.ocupado = false; }
}
function formCancelar(id){
  const n = NF.notas.find(x => x.id===id); const box = $('#nfCancelBox'); if(!n || !box) return;
  box.innerHTML = `<form class="form" id="nfCancel" data-id="${esc(id)}" style="border-top:1px solid var(--line);padding-top:12px;margin-top:4px"><h3 style="margin:0">Cancelar a nota</h3>
    <div class="g4"><label class="f s2">Motivo${sel('cMotivo', MOTIVOS, '1')}</label></div>
    <label class="f">Justificativa (15 a 255 caracteres)<textarea name="xMotivo" rows="2" maxlength="255"></textarea></label>
    ${n.ambiente==='producao' ? '<label class="nf-err" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="confirmar"> Confirmo o cancelamento desta nota REAL.</label>' : ''}
    <p class="muted" style="font-size:12px;margin:0">O prazo e as regras de cancelamento dependem da prefeitura. Depois do prazo, o cancelamento pode precisar de análise fiscal.</p>
    <div id="nfCancelRes"></div><div class="formfoot"><button type="button" class="btn" data-nf="ver" data-id="${esc(id)}">Voltar</button><button class="btn danger" type="submit">Cancelar nota</button></div></form>`;
  box.scrollIntoView({behavior:'smooth', block:'nearest'});
}
async function cancelar(f){
  if(NF.ocupado) return; const fd = new FormData(f); const id = f.dataset.id; const n = NF.notas.find(x => x.id===id); const res = $('#nfCancelRes');
  const xMotivo = String(fd.get('xMotivo')||'').trim();
  if(xMotivo.length < 15){ aviso('Escreva a justificativa com pelo menos 15 caracteres.', true); return; }
  if(n && n.ambiente==='producao' && !fd.get('confirmar')){ aviso('Marque a confirmação para cancelar a nota real.', true); return; }
  NF.ocupado = true;
  try { await api({ acao:'cancelar', id, cMotivo: fd.get('cMotivo'), xMotivo, confirmarProducao: !!fd.get('confirmar') }); await carregar(true); aviso('Nota cancelada.'); verNota(id);
    const l = lancDe(id); if(l && !l.pago) aviso('Nota cancelada. Lembre de excluir ou ajustar o recebimento lançado no Financeiro.'); }
  catch(e){ if(res) res.innerHTML = `<div class="nf-err">${msgErro(e)}</div>`; }
  finally { NF.ocupado = false; }
}

/* ---------- configuração (master) ---------- */
function formConfig(){
  const cfg = NF.cfg || {}; const d = cfg.dados || {}; const c = cfg.cert_info;
  window.abrirDrawer({tipo:'nfse-cfg'}, 'Configuração da nota fiscal (NFS-e)', `
  <form class="form" id="nfCert" autocomplete="off">
    <div class="fs"><div class="fshead"><h3>Certificado digital A1</h3></div>
      ${c ? `<div class="${new Date(c.validoAte) < new Date() ? 'nf-err' : 'nf-ok'}"><b>${esc(c.titular)}</b><br>CNPJ ${esc(fDoc(c.cnpj)||'—')} · válido até ${dataBR(c.validoAte)}${c.emissor?` · ${esc(c.emissor)}`:''}</div>` : '<p class="muted" style="margin:0">Nenhum certificado cadastrado.</p>'}
      <div class="g4"><label class="f s2">Arquivo .pfx ou .p12<input type="file" name="pfx" accept=".pfx,.p12,application/x-pkcs12"></label><label class="f s2">Senha do certificado<input type="password" name="senha" autocomplete="new-password"></label></div>
      <p class="muted" style="font-size:12px;margin:0">O arquivo e a senha vão direto para o cofre do servidor e não ficam no navegador. Ninguém da equipe consegue baixá-los.</p>
      <div class="formfoot" style="justify-content:flex-start"><button class="btn pri" type="submit">${c ? 'Trocar certificado' : 'Enviar certificado'}</button></div></div>
  </form>
  <form class="form" id="nfCfg">
    <div class="fs"><div class="fshead"><h3>Empresa (prestador)</h3></div>
      <div class="g4"><label class="f s2">CNPJ *<input type="text" name="cnpj" value="${esc(fDoc(d.cnpj))}" inputmode="numeric"></label><label class="f s2">Razão social<input type="text" name="razao" value="${esc(d.razao)}"></label>
      <label class="f">Inscrição municipal<input type="text" name="im" value="${esc(d.im)}"></label><label class="f">CEP da sede<input type="text" name="cep" value="${esc(d.cep)}" inputmode="numeric" placeholder="Busca o município"></label><label class="f">Município (IBGE) *<input type="text" name="cMun" value="${esc(d.cMun)}" inputmode="numeric"></label><label class="f">Cidade/UF<input type="text" name="municipio" value="${esc(d.municipio)}" readonly></label>
      <label class="f s2">Telefone<input type="tel" name="fone" value="${esc(d.fone)}"></label><label class="f s2">E-mail<input type="email" name="email" value="${esc(d.email)}"></label></div>
      <div class="nf-btns"><button type="button" class="btn sm" data-nf="convenio">Conferir se o município emite pelo padrão nacional</button><span id="nfConv" style="font-size:13px"></span></div></div>
    <div class="fs"><div class="fshead"><h3>Regime tributário</h3></div>
      <div class="g4"><label class="f s2">Simples Nacional${sel('opSimpNac', OP_SN, d.opSimpNac||'3')}</label><label class="f s2">Apuração no Simples (ME/EPP)${sel('regApTribSN', REG_AP, d.regApTribSN||'1')}</label>
      <label class="f s2">Regime especial${sel('regEspTrib', REG_ESP, d.regEspTrib||'0')}</label><label class="f">% tributos (Simples)<input type="text" name="pTotTribSN" value="${esc(d.pTotTribSN)}" inputmode="decimal" title="Percentual aproximado de tributos do Simples Nacional (Lei 12.741). Obrigatório para ME/EPP."></label></div></div>
    <div class="fs"><div class="fshead"><h3>Serviço padrão</h3></div>
      <div class="g4"><label class="f">Código de tributação nacional *<input type="text" name="cTribNac" value="${esc(d.cTribNac)}" inputmode="numeric" maxlength="8" placeholder="6 dígitos"></label><label class="f">Código municipal<input type="text" name="cTribMun" value="${esc(d.cTribMun)}" inputmode="numeric" maxlength="3"></label>
      <label class="f">Código NBS<input type="text" name="cNBS" value="${esc(d.cNBS)}" inputmode="numeric" maxlength="9"></label><label class="f">Alíquota ISS (%)<input type="text" name="pAliq" value="${esc(d.pAliq)}" inputmode="decimal"></label><label class="f s2">ISS retido (padrão)${sel('tpRetISSQN', RET, d.tpRetISSQN||'1')}</label></div>
      <label class="f">Descrição padrão do serviço<textarea name="descricaoPadrao" rows="3" maxlength="2000">${esc(d.descricaoPadrao)}</textarea></label>
      <p class="muted" style="font-size:12px;margin:0">Confirme o código do serviço e a alíquota com o seu contador.</p></div>
    <div class="fs"><div class="fshead"><h3>Padrões por tomador</h3></div>
      <p class="muted" style="font-size:12px;margin:0">Ao escolher o tomador na emissão, a descrição do serviço e as informações complementares entram sozinhas (dá para editar antes de emitir). Use <b>{MES_ANTERIOR}</b> ou <b>{MES}</b> para o mês da competência (ex.: SETEMBRO/2026).</p>
      ${tomadoresCfg().map((t, i) => `<div style="border-top:1px solid var(--line,#e5e7eb);padding-top:8px"><b>${esc(t.nome||'Sem nome')}</b> <span class="muted">${esc(fDoc(t.doc))}</span><input type="hidden" name="tobs_doc_${i}" value="${esc(so(t.doc))}">
        <div class="g4"><label class="f s2">Descrição do serviço<textarea name="tdesc_${i}" rows="2" maxlength="2000" placeholder="Usa a descrição padrão">${esc(t.descricao||'')}</textarea></label><label class="f s2">Informações complementares<textarea name="tobs_${i}" rows="2" maxlength="2000" placeholder="Sem observação padrão">${esc(t.obs||'')}</textarea></label></div></div>`).join('') || '<p class="muted" style="margin:0">Nenhum tomador ainda.</p>'}</div>
    <div class="fs"><div class="fshead"><h3>Numeração e produção</h3></div>
      <div class="g4"><label class="f">Série da DPS<input type="text" name="serie" value="${esc(cfg.serie||1)}" inputmode="numeric"></label><label class="f">Próxima DPS (teste)<input type="text" name="prox_homolog" value="${esc(cfg.prox_homolog||1)}" inputmode="numeric"></label><label class="f">Próxima DPS (produção)<input type="text" name="prox_producao" value="${esc(cfg.prox_producao||1)}" inputmode="numeric"></label></div>
      <label class="nf-warn" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="producao_liberada"${cfg.producao_liberada?' checked':''}> Liberar a emissão em produção (notas reais). Deixe desmarcado até testar em homologação.</label></div>
    <div class="formfoot"><button type="button" class="btn" data-nf="fechar">Fechar</button><button class="btn pri" type="submit">Salvar configuração</button></div>
  </form>`);
}
// Descrição padrão do tomador, com {MES} / {MES_ANTERIOR} trocados pelo mês da competência (ex.: SETEMBRO/2026)
const MESES = ['JANEIRO','FEVEREIRO','MARÇO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];
function textoComMes(txt, competencia){
  const [a, m] = String(competencia || hojeBR()).split('-').map(Number); if(!a || !m) return txt;
  const mes = (ano, mi) => MESES[mi] + '/' + ano; const ant = m === 1 ? mes(a - 1, 11) : mes(a, m - 2);
  return String(txt).replace(/\{MES_ANTERIOR\}/gi, ant).replace(/\{MES\}/gi, mes(a, m - 1));
}
function preencherDescricao(f, k){
  const ds = f.descricao; if(!k || !k.descricao) return;
  const padrao = ((NF.cfg||{}).dados||{}).descricaoPadrao || '';
  if(!ds.value.trim() || ds.value===padrao || ds.value===ds.dataset.auto){ ds.value = textoComMes(k.descricao, f.competencia.value); ds.dataset.auto = ds.value; }
}
// Tomadores da configuração + os que já receberam nota (para poder definir a observação de cada um)
function tomadoresCfg(){
  const m = new Map();
  (((NF.cfg||{}).dados||{}).tomadores||[]).forEach(t => { if(so(t.doc)) m.set(so(t.doc), { ...t }); });
  NF.notas.forEach(n => { const t = (n.pedido||{}).tomador; if(t && so(t.doc) && !m.has(so(t.doc))) m.set(so(t.doc), { doc: so(t.doc), nome: t.nome||'', email: t.email||'', fone: t.fone||'', end: t.end||null }); });
  return [...m.values()].sort((a, b) => String(a.nome||'').localeCompare(String(b.nome||''), 'pt-BR'));
}
async function salvarConfig(f){
  const fd = new FormData(f); const g = k => String(fd.get(k) ?? '').trim();
  const tomadores = tomadoresCfg().map((t, i) => { const o = { ...t }; if(so(g('tobs_doc_' + i))===so(t.doc)){ const txt = g('tobs_' + i), ds = g('tdesc_' + i); if(txt) o.obs = txt; else delete o.obs; if(ds) o.descricao = ds; else delete o.descricao; } return o; });
  const dados = { ...(((NF.cfg||{}).dados)||{}), cnpj: so(g('cnpj')), razao: g('razao'), im: g('im'), cep: so(g('cep')), cMun: so(g('cMun')), municipio: g('municipio'), fone: so(g('fone')), email: g('email'),
    opSimpNac: g('opSimpNac'), regApTribSN: g('regApTribSN'), regEspTrib: g('regEspTrib'), pTotTribSN: g('pTotTribSN').replace(',', '.'),
    cTribNac: so(g('cTribNac')), cTribMun: so(g('cTribMun')), cNBS: so(g('cNBS')), pAliq: g('pAliq').replace(',', '.'), tpRetISSQN: g('tpRetISSQN'), descricaoPadrao: g('descricaoPadrao'), tomadores };
  if(dados.cnpj && ![11,14].includes(dados.cnpj.length)){ aviso('CNPJ inválido.', true); return; }
  if(dados.cMun && dados.cMun.length!==7){ aviso('O código IBGE do município tem 7 dígitos (o CEP preenche sozinho).', true); return; }
  if(dados.cTribNac && dados.cTribNac.length!==6){ aviso('O código de tributação nacional tem 6 dígitos (ex.: 10.02.01 = 100201).', true); return; }
  const n = k => Math.max(1, parseInt(so(g(k)), 10) || 1);
  const liberar = !!fd.get('producao_liberada');
  if(liberar && !(NF.cfg && NF.cfg.producao_liberada) && !confirm('Liberar a emissão de notas REAIS em produção?')) return;
  const { error } = await sb.rpc('nfse_salvar_config', { p_dados: dados, p_serie: n('serie'), p_prox_homolog: n('prox_homolog'), p_prox_producao: n('prox_producao'), p_producao_liberada: liberar });
  if(error){ aviso(error.message, true); return; }
  await carregar(true); aviso('Configuração salva.'); formConfig();
}
async function enviarCert(f){
  const arq = f.pfx.files && f.pfx.files[0]; const senha = f.senha.value;
  if(!arq){ aviso('Escolha o arquivo .pfx do certificado.', true); return; }
  if(arq.size > 100000){ aviso('Arquivo grande demais para um certificado A1.', true); return; }
  const b64 = await new Promise((ok, falha) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).replace(/^data:[^,]*,/, '')); fr.onerror = falha; fr.readAsDataURL(arq); });
  const btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Conferindo…';
  try { const r = await api({ acao:'certificado', pfx: b64, senha }); f.reset(); await carregar(true);
    const cnpjCfg = so(((NF.cfg||{}).dados||{}).cnpj);
    aviso(`Certificado de ${r.cert.titular} cadastrado (válido até ${dataBR(r.cert.validoAte)}).`);
    if(r.cert.cnpj && cnpjCfg && r.cert.cnpj.slice(0,8)!==cnpjCfg.slice(0,8)) aviso('Atenção: o CNPJ do certificado é diferente do CNPJ da configuração.', true);
    formConfig(); }
  catch(e){ aviso(e.message, true); }
  finally { if(document.body.contains(btn)){ btn.disabled = false; btn.textContent = 'Enviar certificado'; } }
}
async function conferirConvenio(){
  const f = $('#nfCfg'); const out = $('#nfConv'); const cMun = so(f && f.cMun.value);
  if(cMun.length!==7){ aviso('Preencha o município (CEP da sede) antes.', true); return; }
  if(!(NF.cfg && NF.cfg.cert_info)){ aviso('Cadastre o certificado A1 antes: a consulta ao Emissor Nacional exige o certificado.', true); return; }
  out.textContent = 'Consultando…';
  try { const r = await api({ acao:'convenio', cMun, ambiente:'producao' });
    out.innerHTML = r.aderente === true ? '<b style="color:var(--ok)">O município aderiu ao padrão nacional.</b>' : r.aderente === false ? '<b style="color:var(--bad)">O município não aparece como aderente ao padrão nacional.</b>' : `Não consegui confirmar (HTTP ${esc(r.status)}).`; }
  catch(e){ out.innerHTML = `<span style="color:var(--bad)">${esc(e.message)}</span>`; }
}
// CEP -> endereço e código IBGE (ViaCEP)
async function buscarCep(cep, alvo){
  cep = so(cep); if(cep.length!==8) return;
  try { const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`); const j = await r.json(); if(j.erro) { aviso('CEP não encontrado.', true); return; }
    if(alvo==='cfg'){ const f = $('#nfCfg'); if(!f) return; f.cMun.value = j.ibge; f.municipio.value = `${j.localidade}/${j.uf}`; }
    else { const f = $('#nfEmitir'); if(!f) return; f.t_cMun.value = j.ibge; const m = $('#nfTomMun'); if(m) m.textContent = `${j.localidade}/${j.uf}`;
      if(!f.t_xLgr.value) f.t_xLgr.value = j.logradouro || ''; if(!f.t_xBairro.value) f.t_xBairro.value = j.bairro || ''; }
  } catch { aviso('Não consegui buscar o CEP. Preencha o código IBGE do município à mão.', true); }
}

/* ---------- XML e DANFSe ---------- */
async function xmlDe(id){
  if(NF.xml[id]) return NF.xml[id];
  const { data, error } = await sb.from('nfse_notas').select('xml_nfse,xml_cancel').eq('id', id).maybeSingle();
  if(error || !data || !data.xml_nfse) throw new Error('XML da nota não encontrado. Use “Consultar”.');
  NF.xml[id] = data; return data;
}
async function baixarXml(id){
  try { const n = NF.notas.find(x => x.id===id); const x = await xmlDe(id);
    const blob = new Blob([x.xml_nfse], {type:'application/xml'}); const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = nomeArq(n, 'xml'); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
  catch(e){ aviso(e.message, true); }
}
function carregarQr(){ return window.qrcode ? Promise.resolve() : new Promise((ok, falha) => { const s = document.createElement('script'); s.src = 'vendor/qrcode.js'; s.onload = ok; s.onerror = falha; document.head.appendChild(s); }); }
const TRIB = { '1':'Operação tributável', '2':'Imunidade', '3':'Exportação de serviço', '4':'Não incidência' };
const OPSN = { '1':'Não optante', '2':'Optante - MEI', '3':'Optante - ME/EPP' };
async function danfseHtml(id){
  const n = NF.notas.find(x => x.id===id);
  const x = await xmlDe(id); await carregarQr().catch(() => {});
  const doc = new DOMParser().parseFromString(x.xml_nfse, 'application/xml');
  const q = (nome, raiz) => { const el = (raiz || doc).getElementsByTagNameNS('*', nome)[0]; return el ? el.textContent.trim() : ''; };
  const sec = nome => doc.getElementsByTagNameNS('*', nome)[0] || null;
  const inf = sec('infNFSe'); const dps = sec('infDPS'); const emit = sec('emit'); const toma = sec('toma'); const vNf = inf && [...inf.children].find(c => c.localName==='valores');
  const vDps = dps && [...dps.children].find(c => c.localName==='valores');
  const chave = ((inf && inf.getAttribute('Id')) || '').replace(/^NFS/, '') || n.chave || '';
  const homolog = q('tpAmb', dps) === '2';
  const urlConsulta = (homolog ? 'https://www.producaorestrita.nfse.gov.br/ConsultaPublica/?tpc=1&chave=' : 'https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=') + chave;
  let qr = ''; try { const c = window.qrcode(0, 'M'); c.addData(urlConsulta); c.make(); qr = c.createSvgTag({ cellSize: 3, margin: 0, scalable: true }); } catch {}
  const r = v => v ? (+v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}) : '-';
  const p = v => v ? String(v).replace('.', ',') + '%' : '-';
  const o = v => v ? esc(v) : '-';
  const dh = v => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}:\d{2}))?/.exec(v||''); return m ? `${m[3]}/${m[2]}/${m[1]}${m[4]?' '+m[4]:''}` : '-'; };
  const endEmit = emit && emit.getElementsByTagNameNS('*','enderNac')[0];
  const endToma = toma && toma.getElementsByTagNameNS('*','end')[0];
  const cancelada = n.situacao === 'cancelada';
  const campo = (rot, val, cls) => `<div class="c ${cls||''}"><span>${rot}</span><b>${val}</b></div>`;
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>DANFSe ${esc(q('nNFSe', inf))}</title><style>
  @page{size:A4;margin:10mm}*{box-sizing:border-box}body{font:11px/1.35 Arial,Helvetica,sans-serif;color:#000;margin:0}.pg{max-width:190mm;margin:0 auto;position:relative}
  .topo{display:flex;align-items:center;gap:10px;border:1px solid #000;padding:6px 8px}.topo h1{font-size:15px;margin:0;flex:1;text-align:center}.qr{width:24mm;height:24mm}
  .sec{border:1px solid #000;border-top:0;padding:4px 8px}.sec h2{font-size:10px;margin:0 0 3px;text-transform:uppercase;background:#eee;padding:2px 4px}
  .g{display:grid;grid-template-columns:repeat(4,1fr);gap:2px 10px}.c span{display:block;font-size:8.5px;color:#333;text-transform:uppercase}.c b{font-weight:600;font-size:10.5px;word-break:break-word}.c.s2{grid-column:span 2}.c.s4{grid-column:span 4}
  .marca{position:absolute;top:110mm;left:0;right:0;text-align:center;font-size:44px;font-weight:700;color:rgba(200,0,0,.18);transform:rotate(-25deg);pointer-events:none}
  .aviso{color:#b00;font-weight:700;text-align:center;font-size:12px;margin:4px 0}.desc{white-space:pre-wrap}.nao{display:block}
  @media print{.nao{display:none}}</style></head><body><div class="pg">
  <p class="nao" style="text-align:right"><button onclick="print()" style="font-size:14px;padding:6px 14px">Imprimir / salvar em PDF</button></p>
  ${homolog ? '<div class="marca">NFS-e SEM VALIDADE JURÍDICA</div>' : ''}${cancelada ? '<div class="marca" style="top:150mm">NFS-e CANCELADA</div>' : ''}
  <div class="topo"><div style="font-weight:700;font-size:12px">DANFSe v1.0</div><h1>Documento Auxiliar da NFS-e</h1><div class="qr">${qr}</div></div>
  ${homolog ? '<div class="aviso">NFS-e emitida em ambiente de homologação — SEM VALIDADE JURÍDICA</div>' : ''}
  <div class="sec"><div class="g">${campo('Chave de acesso da NFS-e', `<span style="font-family:monospace">${esc(chave)}</span>`, 's4')}
    ${campo('Número da NFS-e', o(q('nNFSe', inf)))}${campo('Competência', dh(q('dCompet', dps)))}${campo('Data e hora da emissão da NFS-e', dh(q('dhProc', inf)))}${campo('Situação', cancelada ? 'Cancelada' : 'NFS-e gerada')}
    ${campo('Número da DPS', o(q('nDPS', dps)))}${campo('Série da DPS', o(q('serie', dps)))}${campo('Data e hora da emissão da DPS', dh(q('dhEmi', dps)))}${campo('Município emissor', o(q('xLocEmi', inf)))}</div>
    <p style="margin:3px 0 0;font-size:9px">Consulte a autenticidade em ${esc(urlConsulta.split('?')[0])} com a chave de acesso.</p></div>
  <div class="sec"><h2>Emitente / prestador do serviço</h2><div class="g">${campo('CNPJ / CPF', o(fDoc(q('CNPJ', emit) || q('CPF', emit))))}${campo('Inscrição municipal', o(q('IM', emit)))}${campo('Telefone', o(q('fone', emit)))}${campo('E-mail', o(q('email', emit)))}
    ${campo('Nome / razão social', o(q('xNome', emit)), 's2')}${campo('Endereço', o([q('xLgr', endEmit), q('nro', endEmit), q('xCpl', endEmit), q('xBairro', endEmit)].filter(Boolean).join(', ')), 's2')}
    ${campo('Município / UF', o([q('cMun', endEmit), q('UF', endEmit)].filter(Boolean).join(' / ')))}${campo('CEP', o(q('CEP', endEmit)))}${campo('Simples Nacional', o(OPSN[q('opSimpNac', dps)]), 's2')}</div></div>
  <div class="sec"><h2>Tomador do serviço</h2>${toma ? `<div class="g">${campo('CNPJ / CPF', o(fDoc(q('CNPJ', toma) || q('CPF', toma))))}${campo('Inscrição municipal', o(q('IM', toma)))}${campo('Telefone', o(q('fone', toma)))}${campo('E-mail', o(q('email', toma)))}
    ${campo('Nome / razão social', o(q('xNome', toma)), 's2')}${campo('Endereço', o(endToma ? [q('xLgr', endToma), q('nro', endToma), q('xCpl', endToma), q('xBairro', endToma)].filter(Boolean).join(', ') : ''), 's2')}${campo('Município (IBGE) / CEP', o(endToma ? [q('cMun', endToma), q('CEP', endToma)].filter(Boolean).join(' / ') : ''))}</div>` : '<b>Tomador não identificado</b>'}</div>
  <div class="sec"><h2>Serviço prestado</h2><div class="g">${campo('Código de tributação nacional', o(q('cTribNac', dps)))}${campo('Código municipal', o(q('cTribMun', dps)))}${campo('Local da prestação', o(q('xLocPrestacao', inf)))}${campo('Código NBS', o(q('cNBS', dps)))}
    ${campo('Descrição do código', o(q('xTribNac', inf)), 's4')}<div class="c s4"><span>Descrição do serviço</span><b class="desc">${o(q('xDescServ', dps))}</b></div></div></div>
  <div class="sec"><h2>Tributação municipal (ISSQN)</h2><div class="g">${campo('Tributação do ISSQN', o(TRIB[q('tribISSQN', vDps)]))}${campo('Município de incidência', o(q('xLocIncid', inf)))}${campo('Retenção do ISSQN', o((RET.find(x => x[0]===q('tpRetISSQN', vDps))||[])[1]))}${campo('Alíquota aplicada', p(q('pAliqAplic', vNf)))}
    ${campo('Valor do serviço', r(q('vServ', vDps)))}${campo('Base de cálculo', r(q('vBC', vNf)))}${campo('ISSQN apurado', r(q('vISSQN', vNf)))}${campo('Total de retenções', r(q('vTotalRet', vNf)))}</div></div>
  <div class="sec"><h2>Valor total da NFS-e</h2><div class="g">${campo('Valor do serviço', r(q('vServ', vDps)))}${campo('Desconto incondicionado', r(q('vDescIncond', vDps)))}${campo('Retenções', r(q('vTotalRet', vNf)))}${campo('Valor líquido da NFS-e', `<span style="font-size:13px">${r(q('vLiq', vNf))}</span>`)}</div></div>
  <div class="sec"><h2>Informações complementares</h2><div class="desc">${o([q('xInfComp', dps), q('pTotTribSN', vDps) ? `Tributos aproximados (Lei 12.741/2012), Simples Nacional: ${p(q('pTotTribSN', vDps))}` : '', q('xOutInf', inf)].filter(Boolean).join('\n'))}</div></div>
  </div></body></html>`;
  return html;
}
const nomeArq = (n, ext) => `NFSe-${n.numero_nfse || n.numero_dps}${n.ambiente==='homologacao' ? '-homologacao' : ''}-${(n.tomador_nome||'').replace(/[^\w]+/g,'-').replace(/^-|-$/g,'').slice(0,40)}.${ext}`;
async function danfse(id){
  let html; try { html = await danfseHtml(id); } catch(e){ aviso(e.message, true); return; }
  const w = window.open('', '_blank'); if(!w){ aviso('O navegador bloqueou a janela. Permita pop-ups para este site.', true); return; }
  w.document.open(); w.document.write(html); w.document.close();
}
// PDF de verdade (arquivo), gerado no navegador a partir do mesmo DANFSe
function carregarPdf(){ return window.html2pdf ? Promise.resolve() : new Promise((ok, falha) => { const s = document.createElement('script'); s.src = 'vendor/html2pdf.bundle.min.js'; s.onload = ok; s.onerror = () => falha(new Error('Não consegui carregar o gerador de PDF.')); document.head.appendChild(s); }); }
async function baixarPdf(id){
  const n = NF.notas.find(x => x.id===id); if(!n) return;
  try {
    const [html] = await Promise.all([danfseHtml(id), carregarPdf()]);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    // estilos do DANFSe só dentro do bloco (sem @page/@media e sem afetar a tela do CRM)
    const css = (doc.querySelector('style') || {}).textContent || '';
    const escopo = css.replace(/@page\{[^}]*\}/g, '').replace(/@media print\{[^{}]*\{[^}]*\}\}/g, '')
      .replace(/(^|\})\s*([^{}@]+)\{/g, (m, fim, sel) => fim + sel.split(',').map(x => { x = x.trim(); return x==='body' ? '.dfse' : x==='*' ? '.dfse *' : '.dfse ' + x; }).join(',') + '{');
    doc.querySelectorAll('.nao').forEach(e => e.remove());
    const caixa = document.createElement('div'); caixa.style.cssText = 'position:fixed;left:-10000px;top:0;width:190mm;background:#fff';
    caixa.innerHTML = `<style>${escopo}</style><div class="dfse">${doc.body.innerHTML}</div>`;
    document.body.appendChild(caixa);
    try { await window.html2pdf().set({ margin: 10, filename: nomeArq(n, 'pdf'), image: { type: 'jpeg', quality: 0.95 }, html2canvas: { scale: 2, backgroundColor: '#ffffff' }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' } }).from(caixa.querySelector('.dfse')).save(); }
    finally { caixa.remove(); }
  } catch(e){ aviso(e.message, true); }
}

/* ---------- eventos ---------- */
document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-nf]'); if(!el) return; ev.preventDefault();
  const a = el.dataset.nf, id = el.dataset.id;
  if(a==='amb'){ NF.f.amb = el.dataset.v; redesenha(); }
  else if(a==='recarregar'){ carregar(true); }
  else if(a==='ver') verNota(id);
  else if(a==='nova'){ if(!pode('financeiro','criar')) return aviso('Seu grupo de acesso não permite emitir nota.', true); formEmitir(); }
  else if(a==='repetir'){ const n = NF.notas.find(x => x.id===id); formEmitir(Object.assign({}, n && n.pedido, { ambiente: n && n.ambiente })); }
  else if(a==='config'){ if(!souMaster()) return aviso('Só o usuário master pode configurar a nota fiscal.', true); formConfig(); }
  else if(a==='fechar') window.fecharDrawer();
  else if(a==='consultar') consultar(id);
  else if(a==='cancelar') formCancelar(id);
  else if(a==='danfse') danfse(id);
  else if(a==='xml') baixarXml(id);
  else if(a==='pdf') baixarPdf(id);
  else if(a==='lancar') lancar(id).then(() => verNota(id));
  else if(a==='convenio') conferirConvenio();
});
document.addEventListener('submit', ev => {
  const f = ev.target; if(!f.id || !f.id.startsWith('nf')) return; ev.preventDefault();
  if(f.id==='nfEmitir') emitir(f); else if(f.id==='nfCfg') salvarConfig(f); else if(f.id==='nfCert') enviarCert(f); else if(f.id==='nfCancel') cancelar(f);
});
document.addEventListener('change', ev => {
  const t = ev.target;
  if(t.dataset && t.dataset.nff){ NF.f[t.dataset.nff] = t.value; redesenha(); return; }
  const f = t.form; if(!f) return;
  if(f.id==='nfEmitir' && t.name==='competencia'){ const k = (NF.conhecidos||[]).find(x => so(x.doc)===so(f.t_doc.value)); if(k) preencherDescricao(f, k); }
  if(f.id==='nfEmitir' && t.name==='ambiente'){ const c = $('#nfConfProd'); if(c) c.style.display = t.value==='producao' ? 'flex' : 'none'; }
  else if(f.id==='nfEmitir' && t.name==='t_cep') buscarCep(t.value, 'tom');
  else if(f.id==='nfCfg' && t.name==='cep') buscarCep(t.value, 'cfg');
  else if(f.id==='nfEmitir' && t.name==='t_doc'){ const d = so(t.value); const k = (NF.conhecidos||[]).find(x => so(x.doc)===d); if(k){ t.value = fDoc(d);
    if(!f.t_nome.value) f.t_nome.value = k.nome || ''; if(!f.t_email.value) f.t_email.value = k.email || ''; if(!f.t_fone.value) f.t_fone.value = k.fone || '';
    const ic = f.infoCompl; if(!ic.value.trim() || ic.value===ic.dataset.auto){ ic.value = k.obs || ''; ic.dataset.auto = ic.value; }
    preencherDescricao(f, k);
    const e = k.end || {}; if(!f.t_cep.value && e.cep){ f.t_cep.value = e.cep; f.t_xLgr.value = e.xLgr||''; f.t_nro.value = e.nro||''; f.t_xBairro.value = e.xBairro||''; f.t_xCpl.value = e.xCpl||''; f.t_cMun.value = e.cMun||''; const m = $('#nfTomMun'); if(m) m.textContent = e.municipio||''; } } }
});
document.addEventListener('input', ev => { const t = ev.target; if(t.dataset && t.dataset.nff==='q'){ NF.f.q = t.value; clearTimeout(NF.tq); NF.tq = setTimeout(() => { redesenha(); const i = document.querySelector('[data-nff="q"]'); if(i){ i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); } });

window.vNfse = vNfse;
})();
