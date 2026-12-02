// MIS-SCAN CONTROL CENTER V6.13 — operator_fail oficial por BR
const state = {
  employeeCohort:'MAIN',newHireView:'tratativas',admissions:new Map(),admissionsMeta:null,admissionsError:'',cohortToday:'',
  sourceRows: 0,
  raw: [],
  dailyRaw: null,
  destinations: null,
  officialDetails: null,
  detailRows: [],
  filtered: [],
  hcRecords: [],
  hcMap: new Map(),
  rankArea: 'all',
  forecast: [],
  forecastAuto: [],
  calendarMeta: null,
  calendarMode: 'auto',
  rateWindowDays: 14,
  autoRates: null,
  autoRateMeta: null,
  treatmentSource: [],
  treatmentThreshold: 0.88,
  treatmentProgress: {},
  treatmentCurrent: null,
  treatmentMode: null,
  treatmentCycle: 1,
  treatmentFiltered: [],
  treatmentPresence: {},
  treatmentPresenceLoaded: false,
  treatmentPresenceLoading: false,
  treatmentPresenceError: '',
  treatmentPresenceFetchedAt: 0,
  treatmentArchive: {},
  treatmentHistoryFilter: '',
  treatmentLoaded: false,
  treatmentSharedLoaded: false,
  treatmentInitialPushDone: false,
  liveMeta: null,
  liveRefreshing: false,
  forceRefreshing: false,
  evolution: [],
  evolutionWeeks: [],
  evolutionMeta: null,
  evolutionTarget: 0.88,
  evolutionRefreshing: false,
  datePreset: 'LAST_7',
  dateFrom: '',
  dateTo: ''
};

const liveLoads = MisscanDateLoader.createLatest();
const liveBlockCache = MisscanDateLoader.createCache();
const $ = id => document.getElementById(id);
const fmtInt = new Intl.NumberFormat('pt-BR');
const fmtPct = v => Number.isFinite(v)
  ? `${v.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})}%`
  : '—';

function escapeHtml(v=''){
  return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
}

function removeAccents(v=''){
  return String(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'');
}

function normalizeName(v=''){
  return removeAccents(String(v||''))
    .replace(/\[Ops\d+\]/gi,' ')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g,' ')
    .replace(/\s+/g,' ')
    .trim();
}

// De/para controlado para divergencias conhecidas entre operator_fail e Base de HC.
// Mantemos correspondencias explicitas para evitar falsos positivos entre homonimos.
const HC_NAME_ALIASES={
  'ANICE HELENA CRISTINA ABEL':'ANICE HELENA CRISTINA ABEL DE SOUZA',
  'JUAN SOUZA GOMES DA SILVA':'JUAN DE SOUZA GOMES DA SILVA',
  'VITORIA CRISTINA PIRES':'VITORIA CRISTINA PIRES TEODORO',
  'THAYLANE SAMARA MEIRELES':'THAYLLANE SAMARA MEIRELES DE SOUZA'
};

function csvRowsParse(text){
  const rows=[]; let row=[], field='', quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i], n=text[i+1];
    if(quoted){
      if(c==='"'&&n==='"'){field+='"';i++;}
      else if(c==='"') quoted=false;
      else field+=c;
    } else {
      if(c==='"') quoted=true;
      else if(c===','){row.push(field);field='';}
      else if(c==='\n'){row.push(field.replace(/\r$/,''));rows.push(row);row=[];field='';}
      else field+=c;
    }
  }
  if(field||row.length){row.push(field);rows.push(row)}
  return rows;
}

function csvParse(text){
  const rows=csvRowsParse(text).filter(r=>r.some(x=>String(x||'').trim()));
  const headers=(rows.shift()||[]).map(x=>x.trim());
  return rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h,(r[i]??'').trim()])));
}

function leaderFromEmail(email=''){
  const local=String(email||'').split('@')[0];
  if(!local) return 'Não cadastrado';
  return local.replaceAll('.',' ').split(/\s+/).filter(Boolean).map(x=>x.charAt(0).toUpperCase()+x.slice(1)).join(' ');
}

function normalizeTurno(v=''){
  const raw=String(v||'').trim().toUpperCase();
  if(!raw) return 'Não cadastrado';

  // Regra operacional: T4 pertence ao T2 e T5 pertence ao T3.
  // Também trata valores combinados, ex.: "T2 / T4" ou "T3,T5".
  const mapped=raw
    .split(/\s*[\/|,;]+\s*/)
    .map(t=>t==='T4'?'T2':t==='T5'?'T3':t)
    .filter(Boolean);

  return [...new Set(mapped)].join(' / ') || 'Não cadastrado';
}

function buildHCMap(records){
  const normalized=(records||[]).map(r=>{
    const colaborador=String(
      r.colaborador ||
      r.Colaborador ||
      r.nome ||
      r.Nome ||
      ''
    ).trim();

    return {
      ...r,
      colaborador,
      norm: r.norm || normalizeName(colaborador),
      turno: normalizeTurno(r.turno || r.Turno || ''),
      setor: String(r.setor || r.Setor || '').trim() || 'Não cadastrado',
      lider_nome: String(
        r.lider_nome ||
        r.lider ||
        r.Lider ||
        r['Líder'] ||
        ''
      ).trim() || leaderFromEmail(r.lider_email || ''),
      lider_email: String(
        r.lider_email ||
        r.email_lider ||
        ''
      ).trim().toLowerCase() || 'Não cadastrado'
    };
  });

  state.hcRecords=normalized;

  const hcMap=new Map(
    normalized
      .filter(x=>x.norm)
      .map(x=>[x.norm,x])
  );

  Object.entries(HC_NAME_ALIASES).forEach(([alias,canonical])=>{
    const record=hcMap.get(normalizeName(canonical));
    if(record) hcMap.set(normalizeName(alias),{...record,hc_alias:canonical});
  });

  state.hcMap=hcMap;
  state.hcOpsMap=new Map(normalized.filter(r=>r.opsid).map(r=>[String(r.opsid).toUpperCase(),r]));
}

function parseHCUpload(text){
  const rows=csvRowsParse(text);
  const headerIndex=rows.findIndex(r=>String(r[0]||'').trim().toLowerCase()==='colaborador');
  if(headerIndex<0) throw new Error('Não encontrei o cabeçalho "colaborador" na Base HC.');
  const source=rows.slice(headerIndex+1).filter(r=>String(r[0]||'').trim());
  const grouped=new Map();
  source.forEach(r=>{
    const colaborador=String(r[0]||'').trim();
    if(!colaborador) return;
    const norm=normalizeName(colaborador);
    const turno=normalizeTurno(r[1]);
    const setor=String(r[2]||'').trim()||'Não cadastrado';
    const lider_email=String(r[3]||'').trim().toLowerCase()||'Não cadastrado';
    const lider_nome=String(r[4]||'').trim()||leaderFromEmail(lider_email);
    if(!grouped.has(norm)) grouped.set(norm,{norm,colaborador,turnos:new Set(),setores:new Set(),emails:new Set(),lideres:new Set(),rows:0});
    const g=grouped.get(norm);g.turnos.add(turno);g.setores.add(setor);g.emails.add(lider_email);g.lideres.add(lider_nome);g.rows++;
  });
  return [...grouped.values()].map(g=>({
    norm:g.norm,colaborador:g.colaborador,
    turno:[...g.turnos].join(' / '),setor:[...g.setores].join(' / '),
    lider_email:[...g.emails].join(' / '),lider_nome:[...g.lideres].join(' / '),
    ambiguous:g.turnos.size>1||g.setores.size>1||g.emails.size>1,
    source_rows:g.rows
  }));
}

function responsibility(r){
  if(r.official_aggregate===true)return r.official_area;
  const pf=String(r.process_fail||'').trim();
  const tm=String(r.to_mis_status||'').trim();
  if(pf==='Packed TO') return 'EXPEDIÇÃO';
  if(pf.startsWith('Extra Parcel')) return 'ESTEIRA';
  if(tm==='Whole TO') return 'EXPEDIÇÃO';
  if(tm==='Extra Parcel') return 'ESTEIRA';
  return 'NA';
}

function parseOperators(raw=''){
  const text=String(raw||'').trim();
  if(!text) return [];
  return text.split(/\s*,\s*/).map(x=>x.trim()).filter(Boolean);
}

function parseSingleOperator(raw=''){
  const text=String(raw||'').trim();
  const opsMatch=text.match(/\[(Ops\d+)\]/i);
  const opsid=opsMatch?opsMatch[1]:(/^Ops\d+$/i.test(text)?text:'');
  const name=text.replace(/\[Ops\d+\]/gi,'').trim();
  const norm=normalizeName(name);
  const invalid=!name || /^OPS\d+$/i.test(text) || /@/.test(name) || norm==='NOT IDENTIFIED' || norm==='NA';
  return {opsid,name:invalid?'':name,norm:invalid?'':norm,invalid};
}

function enrich(r){
  if(r.official_grouped===true || (r.official_aggregate && /^(demais colaboradores|outros colaboradores|outros ofensores|outros)$/i.test(String(r.official_collaborator||r.operator_fail||'').trim()))){
    return {...r,responsabilidade:responsibility(r),identificacao:'AGRUPADO',operator_name:'Sem detalhamento individual',operator_original:r.official_collaborator||r.operator_fail,opsid:'',turno:'Sem detalhamento individual',setor:'Sem detalhamento individual',lider_nome:'Sem detalhamento individual',lider_email:'',tipo_hc:'Não aplicável',hc_status:'Não aplicável',attribution_source:r.attribution_source||'OFFICIAL_GROUP'};
  }
  const operators=parseOperators(r.operator_fail);
  const multi=operators.length>1;
  const single=operators.length===1?parseSingleOperator(operators[0]):{opsid:'',name:'',norm:'',invalid:true};
  const identified=!multi && operators.length===1 && !single.invalid;
  const hc=identified?(state.hcOpsMap?.get(String(single.opsid).toUpperCase())||state.hcMap.get(single.norm)):null;
  let hcStatus='Não aplicável', turno='Não identificado', setor='Não identificado', liderNome='Não identificado', liderEmail='Não identificado', tipoHC='Não identificado';
  if(identified && hc){
    hcStatus=hc.ambiguous?'Ambíguo':hc.turno==='Não cadastrado'?'Turno não cadastrado':'OK'; turno=hc.turno; setor=hc.setor; liderNome=hc.lider_nome; liderEmail=hc.lider_email; tipoHC='Fixo';
  } else if(identified){
    hcStatus='Não cadastrado'; turno='Não cadastrado'; setor='Não cadastrado'; liderNome='Não cadastrado'; liderEmail='Não cadastrado'; tipoHC='Não cadastrado';
  }
  return {
    ...r,
    process_fail:r.official_aggregate?(r.official_area==='ESTEIRA'?'Esteira':r.official_area==='EXPEDIÇÃO'?'Expedição':'Padrão/Não identificado'):r.process_fail,
    responsabilidade:responsibility(r),
    identificacao:identified?'IDENTIFICADO':'NÃO IDENTIFICADO',
    operator_count:operators.length,
    operator_name:identified?single.name:'NÃO IDENTIFICADO',
    opsid:identified?single.opsid:'',
    operator_original:String(r.operator_fail_original||r.operator_fail||''),
    attribution_source:String(r.attribution_source||'DIRECT'),
    turno,setor,lider_nome:liderNome,lider_email:liderEmail,tipo_hc:tipoHC,hc_status:hcStatus
  };
}

function dedupeBR(rows){
  const map=new Map();
  rows.forEach(r=>{
    const dateKey=String(r.lmreceived_date||'').slice(0,10);
    const shipment=String(r.shipment_id||'').trim();
    const key=shipment?`${dateKey}|${shipment}`:`${dateKey}|ROW_${map.size}`;
    const score=(r.responsabilidade!=='NA'?10:0)+(r.identificacao==='IDENTIFICADO'?4:0)+(r.process_fail?2:0)+(r.to_mis_status?1:0);
    const dt=Date.parse(r.lmreceived_date||'')||0;
    const current=map.get(key);
    if(!current || score>current.__score || (score===current.__score && dt>current.__dt)) map.set(key,{...r,__score:score,__dt:dt});
  });
  return [...map.values()].map(({__score,__dt,...r})=>r);
}

function canonicalOperatorTokenV612(token=''){
  const parsed=parseSingleOperator(String(token||'').trim());
  if(parsed.invalid)return null;
  const key=(parsed.opsid||parsed.norm||'').toUpperCase();
  if(!key)return null;
  return {
    key,
    opsid:parsed.opsid||'',
    name:parsed.name||'',
    raw:`${parsed.opsid?`[${parsed.opsid}]`:''}${parsed.name||''}`
  };
}

function operatorSetV612(raw=''){
  const map=new Map();
  parseOperators(raw).forEach(token=>{
    const op=canonicalOperatorTokenV612(token);
    if(op)map.set(op.key,op);
  });
  return map;
}

function canonicalizeAndAttributeV612(rows=[]){
  // 1) Um único registro por DATA + shipment_id.
  //    Duplicidades físicas da LM nunca podem aumentar o BR.
  const groups=new Map();

  rows.forEach(raw=>{
    const dateKey=String(raw?.lmreceived_date||'').slice(0,10);
    const shipment=String(raw?.shipment_id||'').trim();
    if(!shipment)return;

    const key=`${dateKey}|${shipment}`;
    if(!groups.has(key))groups.set(key,{rows:[],operators:new Map()});
    const g=groups.get(key);
    g.rows.push(raw);

    parseOperators(raw?.operator_fail||'').forEach(token=>{
      const op=canonicalOperatorTokenV612(token);
      if(op)g.operators.set(op.key,op);
    });
  });

  const canonical=[];

  groups.forEach(g=>{
    const ranked=[...g.rows].sort((a,b)=>{
      const score=x=>
        (responsibility(x)!=='NA'?10:0)+
        (x?.process_fail?3:0)+
        (x?.to_mis_status?2:0)+
        (x?.socpacked_tonumber?1:0);
      const delta=score(b)-score(a);
      if(delta)return delta;
      return (Date.parse(b?.lmreceived_date||'')||0)-
        (Date.parse(a?.lmreceived_date||'')||0);
    });

    const base={...(ranked[0]||g.rows[0]||{})};
    // V6.13: operator_fail já é o resultado probabilístico oficial.
    // Usamos somente o valor da linha canônica; nunca unimos operadores
    // encontrados em outras cópias do mesmo BR.
    const operators=[...operatorSetV612(base.operator_fail).values()];

    base.operator_fail_original=String(
      base.operator_fail_original||base.operator_fail||'NA'
    );

    if(operators.length===0){
      base.operator_fail='NA';
      base.attribution_source='NO_OPERATOR';
    }else if(operators.length===1){
      base.operator_fail=operators[0].raw;
      base.attribution_source='DIRECT_OPERATOR_FAIL';
    }else{
      // 2+ colaboradores NO MESMO BR = NÃO IDENTIFICADO.
      base.operator_fail=operators.map(x=>x.raw).join(',');
      base.attribution_source='MULTI_OPERATOR_NOT_IDENTIFIED';
    }

    if(!base.socpacked_tonumber){
      base.socpacked_tonumber=
        ranked.find(x=>String(x?.socpacked_tonumber||'').trim())
          ?.socpacked_tonumber||'';
    }
    if(!base.process_fail){
      base.process_fail=
        ranked.find(x=>String(x?.process_fail||'').trim())?.process_fail||'';
    }
    if(!base.to_mis_status){
      base.to_mis_status=
        ranked.find(x=>String(x?.to_mis_status||'').trim())?.to_mis_status||'';
    }

    canonical.push(base);
  });

  // V6.13: não existe herança por TO. O operator_fail é autoritativo por BR.
  // to_mis_status=OK não é Misscan e Misrouting, quando sinalizado, prevalece.
  const officialRows=canonical.filter(row=>{
    if(String(row?.to_mis_status||'').trim().toUpperCase()==='OK')return false;
    const mr=String(
      row?.is_misrouting??row?.is_mis_routing??row?.misrouting??row?.mis_routing??''
    ).trim().toUpperCase();
    return !['SIM','YES','TRUE','1','MISROUTING','MIS_ROUTING','MISROUTE'].includes(mr);
  });

  return officialRows.sort((a,b)=>
    String(a?.lmreceived_date||'').localeCompare(String(b?.lmreceived_date||''))
  );

  /* Legado V6.12 desativado: Whole TO não pode alterar operator_fail.
  // 2) Whole TO: usamos o operator_fail como fonte da responsabilidade.
  //    Se um BR do TO está NA, ele herda o operador quando o TO possui
  //    exatamente UM operador válido nas linhas identificadas.
  //    BR com 2+ operadores permanece NÃO IDENTIFICADO e não contamina
  //    os outros BR do mesmo TO.
  const toContext=new Map();

  canonical.forEach(row=>{
    if(String(row?.to_mis_status||'').trim()!=='Whole TO')return;
    const to=String(row?.socpacked_tonumber||'').trim();
    if(!to)return;
    const dateKey=String(row?.lmreceived_date||'').slice(0,10);
    const key=`${dateKey}|${to}`;
    if(!toContext.has(key))toContext.set(key,{single:new Map(),rows:0,multi:0});
    const ctx=toContext.get(key);
    ctx.rows++;
    const ops=operatorSetV612(row.operator_fail);
    if(ops.size===1){
      const op=[...ops.values()][0];
      ctx.single.set(op.key,op);
    }else if(ops.size>1){
      ctx.multi++;
    }
  });

  canonical.forEach(row=>{
    if(String(row?.to_mis_status||'').trim()!=='Whole TO')return;
    const to=String(row?.socpacked_tonumber||'').trim();
    if(!to)return;

    const ops=operatorSetV612(row.operator_fail);
    if(ops.size>0)return; // direto ou multi: não mexe.

    const dateKey=String(row?.lmreceived_date||'').slice(0,10);
    const ctx=toContext.get(`${dateKey}|${to}`);
    if(!ctx)return;

    if(ctx.single.size===1){
      const op=[...ctx.single.values()][0];
      row.operator_fail=op.raw;
      row.attribution_source='WHOLE_TO_INHERITED';
      row.attribution_to=to;
    }else if(ctx.single.size>1){
      row.attribution_source='WHOLE_TO_CONFLICT_NOT_IDENTIFIED';
    }else{
      row.attribution_source='WHOLE_TO_NO_OPERATOR_NOT_IDENTIFIED';
    }
  });

  return canonical.sort((a,b)=>
    String(a?.lmreceived_date||'').localeCompare(String(b?.lmreceived_date||''))
  );
  */
}

function scopeRowsToLivePeriodV612(rows=[]){
  const from=String(
    state.liveMeta?.periodStart||
    $('dateFrom')?.value||
    ''
  );
  const to=String(
    state.liveMeta?.periodEnd||
    $('dateTo')?.value||
    ''
  );

  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||
     !/^\d{4}-\d{2}-\d{2}$/.test(to)){
    return rows;
  }

  return rows.filter(r=>{
    if(r.official_granularity==='week')return r.official_period_start>=from&&r.official_period_end<=to;
    const d=String(r?.lmreceived_date||'').slice(0,10);
    return d>=from&&d<=to;
  });
}

function loadMisscanRows(rows,dailyRows=null){
  state.sourceRows=rows.length;

  // V6.13: BR único com operator_fail oficial, sem herança por Whole TO.
  const canonical=rows.some(r=>r.official_aggregate===true)?rows:canonicalizeAndAttributeV612(rows);
  const scoped=scopeRowsToLivePeriodV612(canonical);
  const enriched=scoped.map(enrich);

  state.raw=enriched;
  state.dailyRaw=state.liveMeta?.official?scopeRowsToLivePeriodV612(dailyRows||rows).map(enrich):enriched;
  state.filtered=[...state.raw];

  state.v612Integrity={
    apiRows:rows.length,
    canonicalBR:canonical.length,
    periodBR:scoped.length,
    periodStart:state.liveMeta?.periodStart||'',
    periodEnd:state.liveMeta?.periodEnd||''
  };

  setupFilters();
  resetFilterValues(false);
  renderAll();
}

function uniq(field){
  return [...new Set(state.raw.map(r=>r[field]).filter(v=>v && !['Não identificado'].includes(v)))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
}

function fillSelect(id,values,allLabel){
  $(id).innerHTML=`<option value="">${allLabel}</option>`+values.map(v=>`<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
}

function setupFilters(){
  fillSelect('areaFilter',uniq('responsabilidade'),'Todas');
  fillSelect('processFilter',uniq('process_fail'),'Todos');
  fillSelect('identFilter',uniq('identificacao'),'Todas');
  fillSelect('turnoFilter',uniq('turno'),'Todos');
  fillSelect('setorFilter',uniq('setor'),'Todos');
  fillSelect('liderFilter',uniq('lider_nome'),'Todos');
  fillSelect('tipoFilter',uniq('tipo_hc'),'Todos');
  fillSelect('stationFilter',state.liveMeta?.official?[]:uniq('lmreceived_station'),state.liveMeta?.official?'Consultar Top destinos':'Todos');
  $('stationFilter').disabled=!!state.liveMeta?.official;
}

const filterIds=['areaFilter','processFilter','identFilter','turnoFilter','setorFilter','liderFilter','tipoFilter','stationFilter'];

function resetFilterValues(render=true){
  filterIds.forEach(id=>$(id).value='');
  $('operatorSearch').value='';
  if(render) applyFilters();
}

function admissionForEmployee(row){
  const hc=state.hcOpsMap?.get(String(row.opsid||'').toUpperCase())||state.hcMap.get(normalizeName(row.operator_name||row.colaborador||row.name||''));
  const opsid=String(row.opsid||(!hc?.ambiguous?hc?.opsid:'')||'').toUpperCase();
  return state.admissions.get(opsid)||null;
}
function employeeAdmission(row){return globalThis.MisscanNewHirePolicy?.classify(admissionForEmployee(row),state.cohortToday||globalThis.MisscanNewHirePolicy.today())||{group:'REVIEW',reason:'Data de admissão não confirmada'};}
function employeeCohortMatches(row){return true;} // Admissão identifica; não exclui da fila compartilhada.
function productivityCohortMatches(row){return state.employeeCohort!=='NEW'||employeeCohortMatches(row);}
window.MisscanEmployeeCohortMatch=employeeCohortMatches;
async function loadAdmissions(signal){try{const timeout=AbortSignal.timeout(12000),requestSignal=signal?AbortSignal.any([signal,timeout]):timeout;const response=await fetch('/api/admissions',{cache:'no-store',signal:requestSignal});const data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||'Consulta indisponível.');return data;}catch(error){return {ok:false,error:error.message};}}
function acceptAdmissions(data){
 if(data?.ok){state.admissions=new Map((data.rows||[]).map(r=>[r.opsid,r]));state.admissionsMeta=data;state.admissionsError=data.available?'':'Aguardando a primeira sincronização de admissões da ABS.';}
 else state.admissionsError=data?.error||'Admissões indisponíveis; nenhuma data presumida.';
 state.cohortToday=globalThis.MisscanNewHirePolicy?.today()||'';
}
function admissionBadge(row){const info=employeeAdmission(row);if(info.group==='REVIEW')return `<div class="cell-sub admission-review">Admissão a validar</div>`;if(info.group==='NEW')return `<span class="novato-badge">NOVATO</span><div class="cell-sub">Admissão: ${escapeHtml(info.admissionDate.split('-').reverse().join('/'))} · Primeiro mês até ${escapeHtml(info.transferDate.split('-').reverse().join('/'))}</div>`;return '';}
function renderCohortInfo(){
 const records=state.hcRecords.map(row=>({row,info:employeeAdmission(row)})),newCount=records.filter(r=>r.info.group==='NEW').length,review=records.filter(r=>r.info.group==='REVIEW');
 if($('mainCohortNote'))$('mainCohortNote').textContent=`Acompanhamento unificado, incluindo novos colaboradores. A tarja NOVATO identifica o primeiro mês a partir da admissão confirmada na ABS. Share mantém o total oficial MG4 como denominador. ${newCount} novo(s) na HC; ${review.length} cadastro(s) com admissão a validar.${state.admissionsError?' '+state.admissionsError:''}`;
 if($('newHireSource'))$('newHireSource').textContent=state.admissionsError||`Admissão: ${state.admissionsMeta?.source?.sheet||'ABS'} · Sincronizada ${state.admissionsMeta?.generatedAt?new Date(state.admissionsMeta.generatedAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'sem data confirmada'} · Regra: um mês calendário. Turno/líder: HC Matinal.`;
 if($('newHireCounts'))$('newHireCounts').textContent=`${newCount} novo(s) com admissão confirmada na HC · ${review.length} cadastro(s) para validar · Todos os cálculos de share usam o total MG4, incluindo os dois acompanhamentos.`;
 if($('newHireReview')){const q=String($('newHireReviewSearch')?.value||'').toLowerCase(),filtered=review.filter(({row})=>`${row.colaborador} ${row.opsid}`.toLowerCase().includes(q));$('newHireReview').innerHTML=filtered.slice(0,50).map(({row,info})=>`<p><strong>${escapeHtml(row.colaborador)}</strong> · ${escapeHtml(row.opsid||'Sem OPSID')} · ${escapeHtml(info.reason)}</p>`).join('')||'<p>Nenhum cadastro a validar neste filtro.</p>';if(filtered.length>50)$('newHireReview').innerHTML+=`<p>Exibindo 50 de ${filtered.length}. Use a busca para localizar o cadastro.</p>`;}
}
function showNewHirePanel(view){if(state.employeeCohort!=='NEW')return;state.newHireView=view;document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===view));$('currentTreatmentView').hidden=false;$('dailyTreatmentView').hidden=true;applyFilters();if(view==='tratativas'){hydrateSharedTreatments();refreshTreatmentPresence();}}
function applyFilters(){
  const vals=Object.fromEntries(filterIds.map(id=>[id,$(id).value]));
  const q=$('operatorSearch').value.trim().toLowerCase();
  state.filtered=state.raw.filter(r=>productivityCohortMatches(r)&&
    (!vals.areaFilter||r.responsabilidade===vals.areaFilter)&&
    (!vals.processFilter||r.process_fail===vals.processFilter)&&
    (!vals.identFilter||r.identificacao===vals.identFilter)&&
    (!vals.turnoFilter||r.turno===vals.turnoFilter)&&
    (!vals.setorFilter||r.setor===vals.setorFilter)&&
    (!vals.liderFilter||r.lider_nome===vals.liderFilter)&&
    (!vals.tipoFilter||r.tipo_hc===vals.tipoFilter)&&
    (state.liveMeta?.official||!vals.stationFilter||r.lmreceived_station===vals.stationFilter)&&
    (!q||`${r.operator_name} ${r.operator_original} ${r.opsid} ${r.lider_nome}`.toLowerCase().includes(q))
  );
  renderAll();
}

function rowWeight(r){return r.official_aggregate===true?Math.max(0,Number(r.official_count)||0):1;}
function rowTotal(rows){return rows.reduce((sum,r)=>sum+rowWeight(r),0);}
function addMetric(set,row){if(row.official_aggregate===true)set.officialTotal=(set.officialTotal||0)+rowWeight(row);else if(row.shipment_id)set.add(String(row.shipment_id).trim());}
function metricCount(set){return set.size+(set.officialTotal||0);}
function countBy(field,data=state.filtered){
  const m=new Map();
  data.forEach(r=>{const value=r[field]||'NA';const k=state.liveMeta?.official&&field==='responsabilidade'&&value==='NA'?'Padrão/Não identificado':value;m.set(k,(m.get(k)||0)+rowWeight(r))});
  return [...m.entries()].sort((a,b)=>b[1]-a[1]);
}

function renderBars(id,entries,limit=10,denominator=null){
  const max=Math.max(1,...entries.map(x=>x[1]));
  const total=(denominator??entries.reduce((a,b)=>a+b[1],0))||1;
  const colors={'ESTEIRA':'#ee4d2d','EXPEDIÇÃO':'#184a86','NA':'#9aa8bb','Extra Parcel - normal flow':'#ee4d2d','Extra Parcel - abnormal flow':'#ff7b5f','Packed TO':'#184a86'};
  $(id).innerHTML=entries.slice(0,limit).map(([label,val],i)=>`<div class="bar-row"><div class="bar-label" title="${escapeHtml(label)}">${escapeHtml(label)}</div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(1,val/max*100)}%;background:${colors[label]||['#184a86','#ee4d2d','#00a66a','#9aa8bb'][i%4]}"></div></div><div class="bar-value">${fmtInt.format(val)} <span style="color:#999;font-weight:650">${(val/total*100).toFixed(1)}%</span></div></div>`).join('')||'<div class="empty">Sem dados para os filtros selecionados.</div>';
}

function dominant(map){return [...map.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||'NA'}

function ranking(){
  let scoped=scopeRowsToLivePeriodV612(state.filtered);

  if(state.rankArea!=='all'){
    scoped=scoped.filter(r=>r.responsabilidade===state.rankArea);
  }

  const data=scoped.filter(r=>r.identificacao==='IDENTIFICADO');
  const m=new Map();

  data.forEach(r=>{
    // Usa OPSID como identidade primária. Nome é apenas fallback.
    const key=String(r.opsid||normalizeName(r.operator_name)||'')
      .trim()
      .toUpperCase();

    if(!key)return;

    if(!m.has(key)){
      m.set(key,{
        name:r.operator_name,
        opsid:r.opsid||'',
        br:new Set(),
        to:new Set(),
        areas:new Map(),
        turnos:new Map(),
        setores:new Map(),
        lideres:new Map(),
        tipos:new Map()
      });
    }

    const x=m.get(key);
    addMetric(x.br,r);
    if(r.socpacked_tonumber)x.to.add(String(r.socpacked_tonumber).trim());

    [
      ['areas',r.responsabilidade],
      ['turnos',r.turno],
      ['setores',r.setor],
      ['lideres',r.lider_nome],
      ['tipos',r.tipo_hc]
    ].forEach(([prop,val])=>{
      x[prop].set(val,(x[prop].get(val)||0)+rowWeight(r));
    });
  });

  return [...m.values()].sort((a,b)=>metricCount(b.br)-metricCount(a.br));
}

function renderRanking(){
  const all=ranking(),rows=state.liveMeta?.official?all:all.slice(0,80);
  $('rankingBody').innerHTML=rows.map((x,i)=>{
    const area=dominant(x.areas),cls=area==='ESTEIRA'?'tag-esteira':area==='EXPEDIÇÃO'?'tag-expedicao':'tag-na';
    return `<tr><td>${i+1}</td><td><strong>${escapeHtml(x.name)}</strong></td><td>${escapeHtml(x.opsid||'—')}</td><td><strong>${fmtInt.format(metricCount(x.br))}</strong></td><td><strong>${state.liveMeta?.official?officialTOCount(x):fmtInt.format(x.to.size)}</strong></td><td>${escapeHtml(dominant(x.turnos))}</td><td>${escapeHtml(dominant(x.setores))}</td><td>${escapeHtml(dominant(x.lideres))}</td><td>${escapeHtml(dominant(x.tipos))}</td><td><span class="tag ${cls}">${escapeHtml(area)}</span></td></tr>`;
  }).join('')||'<tr><td colspan="10" class="empty">Sem ofensores identificados para exibir.</td></tr>';
}

function hcPendingRows(){
  const m=new Map();
  state.filtered.filter(r=>r.identificacao==='IDENTIFICADO'&&r.hc_status!=='OK').forEach(r=>{
    const key=normalizeName(r.operator_name)||r.operator_original;
    if(!m.has(key))m.set(key,{name:r.operator_name,opsid:r.opsid,br:new Set(),status:r.hc_status,turno:r.turno,setor:r.setor,lider:r.lider_nome});
    addMetric(m.get(key).br,r);
  });
  return [...m.values()].sort((a,b)=>metricCount(b.br)-metricCount(a.br));
}

function renderPending(){
  const body=$('pendingBody');
  if(!body)return;
  const rows=hcPendingRows();
  body.innerHTML=rows.map((x,i)=>`<tr><td>${i+1}</td><td><strong>${escapeHtml(x.name)}</strong></td><td>${escapeHtml(x.opsid||'—')}</td><td>${fmtInt.format(metricCount(x.br))}</td><td><span class="tag ${x.status==='Ambíguo'?'tag-ambiguous':'tag-pending'}">${escapeHtml(x.status)}</span></td><td>${escapeHtml(x.turno)}</td><td>${escapeHtml(x.setor)}</td><td>${escapeHtml(x.lider)}</td></tr>`).join('')||'<tr><td colspan="8" class="empty">Nenhuma pendência de HC nos filtros atuais.</td></tr>';
}

function leaderSummary(){
  const m=new Map();
  state.filtered.filter(r=>r.identificacao==='IDENTIFICADO'&&r.lider_nome&&!['Não cadastrado','Não identificado'].includes(r.lider_nome)).forEach(r=>{
    const key=r.lider_nome;
    if(!m.has(key))m.set(key,{leader:key,br:new Set(),to:new Set(),ops:new Set(),esteira:new Set(),exp:new Set(),turnos:new Set()});
    const x=m.get(key);addMetric(x.br,r);if(r.socpacked_tonumber)x.to.add(r.socpacked_tonumber);x.ops.add(normalizeName(r.operator_name));x.turnos.add(r.turno);
    if(r.responsabilidade==='ESTEIRA')addMetric(x.esteira,r);if(r.responsabilidade==='EXPEDIÇÃO')addMetric(x.exp,r);
  });
  return [...m.values()].sort((a,b)=>metricCount(b.br)-metricCount(a.br));
}

function renderLeaders(){
  const body=$('leaderBody');
  if(!body)return;
  const rows=leaderSummary();
  body.innerHTML=rows.map((x,i)=>`<tr><td>${i+1}</td><td><strong>${escapeHtml(x.leader)}</strong></td><td>${fmtInt.format(metricCount(x.br))}</td><td>${state.liveMeta?.official?'—':fmtInt.format(x.to.size)}</td><td>${fmtInt.format(x.ops.size)}</td><td>${fmtInt.format(metricCount(x.esteira))}</td><td>${fmtInt.format(metricCount(x.exp))}</td><td>${escapeHtml([...x.turnos].sort().join(', '))}</td></tr>`).join('')||'<tr><td colspan="8" class="empty">Sem liderança para exibir.</td></tr>';
}

function renderKPIs(){
  const scoped=scopeRowsToLivePeriodV612(state.filtered);
  const total=state.liveMeta?.official?rowTotal(scoped):new Set(scoped.map(r=>String(r.shipment_id||'').trim()).filter(Boolean)).size;
  const areas=Object.fromEntries(countBy('responsabilidade',scoped));
  const est=areas.ESTEIRA||0,exp=areas['EXPEDIÇÃO']||0;
  const unidentified=rowTotal(scoped.filter(r=>r.identificacao==='NÃO IDENTIFICADO'));
  const tos=new Set(scoped.map(r=>r.socpacked_tonumber).filter(Boolean));
  const operators=new Set(scoped.filter(r=>r.identificacao==='IDENTIFICADO').map(r=>r.opsid||normalizeName(r.operator_name)).filter(Boolean));
  const pending=hcPendingRows().length;
  $('kBR').textContent=fmtInt.format(total);$('kTO').textContent=state.liveMeta?.official?(state.officialDetails?.available?fmtInt.format(new Set(filteredOfficialDetails().map(r=>r.socpacked_tonumber).filter(Boolean)).size):'—'):fmtInt.format(tos.size);
  if($('kTODetail'))$('kTODetail').textContent=state.liveMeta?.official?'TOs identificadas • OUT_12 (mínimo conhecido)':'TO únicas';$('kEsteira').textContent=fmtInt.format(est);$('kExpedicao').textContent=fmtInt.format(exp);$('kUnidentified').textContent=fmtInt.format(unidentified);$('kOperators').textContent=fmtInt.format(operators.size);$('kHCPending').textContent=fmtInt.format(pending);
  $('pEsteira').textContent=total?fmtPct(est/total*100):'—';$('pExpedicao').textContent=total?fmtPct(exp/total*100):'—';$('pUnidentified').textContent=total?fmtPct(unidentified/total*100):'—';
  const dates=scoped.flatMap(r=>r.official_granularity==='week'?[r.official_period_start,r.official_period_end]:[String(r.lmreceived_date||'').slice(0,10)]).filter(Boolean).sort();
  $('kDate').textContent=dates.length?`${dates[0].split('-').reverse().join('/')} ${dates.at(-1)!==dates[0]?'→ '+dates.at(-1).split('-').reverse().join('/'):''}`:'sem data';
}

function officialDataNote(){
  if(state.employeeCohort==='NEW')return `${fmtInt.format(rowTotal(state.filtered))} Miss Scans atribuídos aos novos colaboradores no recorte. Total oficial MG4 para cálculo do share: ${fmtInt.format(rowTotal(state.dailyRaw||state.raw))}. Turno/líder: HC Matinal. Datas de admissão: ABS. Grupos sem identificação individual não são atribuídos aos novatos. TOs: cobertura própria da OUT_12.`;
  const detail=state.liveMeta?.individualization;
  return `Fonte oficial MG4: ${fmtInt.format(rowTotal(state.filtered))} Miss Scans no recorte. Turnos, setores e líderes: HC Matinal. ${detail?`${fmtInt.format(detail.recoveredOccurrences)} ocorrências detalhadas por semana; ${fmtInt.format(detail.remainingGrouped)} ainda agrupadas na fonte. O detalhamento semanal exige o período completo e não altera os registros diários. `:''}TOs identificadas e exemplos de BR: OUT_12, com cobertura própria.`;
}

function filteredOfficialDetails(){
  const vals=Object.fromEntries(filterIds.map(id=>[id,$(id).value])),q=$('operatorSearch').value.trim().toLowerCase();
  return state.detailRows.filter(r=>productivityCohortMatches(r)&&(!vals.areaFilter||r.responsabilidade===vals.areaFilter)&&(!vals.processFilter||r.process_fail===vals.processFilter)&&(!vals.identFilter||r.identificacao===vals.identFilter)&&(!vals.turnoFilter||r.turno===vals.turnoFilter)&&(!vals.setorFilter||r.setor===vals.setorFilter)&&(!vals.liderFilter||r.lider_nome===vals.liderFilter)&&(!vals.tipoFilter||r.tipo_hc===vals.tipoFilter)&&(!q||`${r.operator_name} ${r.operator_original} ${r.opsid} ${r.lider_nome}`.toLowerCase().includes(q)));
}
function officialTOCount(person){
  if(!state.officialDetails?.available)return '—';
  const rows=filteredOfficialDetails().filter(r=>(state.rankArea==='all'||r.responsabilidade===state.rankArea)).filter(r=>(person.opsid&&String(r.opsid).toUpperCase()===String(person.opsid).toUpperCase())||normalizeName(r.operator_name)===normalizeName(person.name));
  if(!rows.length)return 'Sem dados';
  const count=new Set(rows.map(r=>r.socpacked_tonumber).filter(Boolean)).size;
  if(!count)return 'Não informada';
  return fmtInt.format(count)+(state.officialDetails.meta?.coverage?.complete?'':'*');
}
function renderOfficialDetails(){
  const panel=$('officialDetailsPanel');if(!panel)return;panel.hidden=!state.liveMeta?.official;if(panel.hidden)return;
  const rows=filteredOfficialDetails(),meta=state.officialDetails?.meta,coverage=meta?.coverage;
  const tos=new Set(rows.map(r=>r.socpacked_tonumber).filter(Boolean)),examples=new Set(rows.flatMap(r=>r.br_examples||[]));
  $('officialDetailsNote').textContent=!state.officialDetails?.available?'Aguardando sincronização OUT_12.':`OUT_12 • ${fmtInt.format(rows.length)} linhas no filtro • ${fmtInt.format(tos.size)} TOs identificadas • ${fmtInt.format(examples.size)} BRs de exemplo distintos. ${coverage?.complete?'Quantidades por dia conferem com a base oficial.':`Cobertura parcial/divergente no período: ${fmtInt.format(coverage?.detailOccurrences||0)} ocorrências na OUT_12 de ${fmtInt.format(coverage?.officialOccurrences||0)} na base oficial.`} TOs e BRs ausentes ou agrupados não são inventados. BRs de exemplo não representam a lista completa.`;
  $('officialDetailsBody').innerHTML=rows.slice(0,100).map(r=>`<tr><td>${escapeHtml(r.lmreceived_date)}</td><td>${escapeHtml(r.operator_name)}</td><td>${escapeHtml(r.turno)}</td><td>${escapeHtml(r.process_fail)}</td><td>${escapeHtml(r.lt_viagem||'—')}</td><td>${escapeHtml(r.socpacked_tonumber||'Não detalhada')}</td><td>${fmtInt.format(r.official_count)}</td><td>${escapeHtml((r.br_examples||[]).join(', ')||'Sem exemplo')}</td><td>${escapeHtml(r.detail_grouped?'Combinações agrupadas':r.detail_rule||'—')}</td></tr>`).join('')||'<tr><td colspan="9" class="empty">Nenhum detalhe OUT_12 disponível para este recorte.</td></tr>';
  $('officialDetailsLimit').textContent=rows.length>100?`Mostrando 100 de ${fmtInt.format(rows.length)} linhas. A exportação inclui todas as linhas filtradas.`:'';
  $('exportOfficialDetailsBtn').disabled=!rows.length;
}
function exportOfficialDetails(){
  exportCSV(filteredOfficialDetails().map(r=>({data:r.lmreceived_date,colaborador:r.operator_name,opsid:r.opsid,turno_hc:r.turno,setor_hc:r.setor,lider_hc:r.lider_nome,operacao:r.process_fail,lt:r.lt_viagem,to:r.socpacked_tonumber,miss_scans:r.official_count,brs_distintos_no_grupo:r.br_distinct_in_group,brs_exemplo:(r.br_examples||[]).join(' | '),combinacoes_agrupadas:r.detail_grouped,regra:r.detail_rule,nivel:r.detail_level,fonte:'OUT_12_COLABORADOR_LT_TO',atualizado_origem:r.source_created_at})),'misscan_out12_tos_brs_filtrados.csv');
}

function renderDestinations(){
  if(state.employeeCohort==='NEW'){if($('stationBars'))$('stationBars').innerHTML='<div class="empty">A fonte de destinos é agregada do MG4 e não permite separar novos colaboradores. Nenhum destino foi atribuído por suposição.</div>';if($('stationNote'))$('stationNote').textContent='Sem detalhamento por colaborador na fonte de destinos.';return;}
  const note=$('stationNote');
  if(!state.liveMeta?.official){if(note)note.textContent='Hubs com maior quantidade de BR';renderBars('stationBars',countBy('lmreceived_station'),10);return;}
  const data=state.destinations;
  const unsupported=['identFilter','turnoFilter','setorFilter','liderFilter','tipoFilter'].some(id=>$(id).value)||$('operatorSearch').value.trim();
  if(note)note.textContent='Destino planejado • MG4 • OUT_08 • totais semanais por operação';
  if(unsupported){$('stationBars').innerHTML='<div class="empty">A fonte de destinos não permite filtrar por colaborador, identificação, turno, setor, líder ou tipo de HC. Remova esses filtros para consultar.</div>';return;}
  if(!data?.available){$('stationBars').innerHTML='<div class="empty">Aguardando sincronização da aba OUT_08_DESTINO_ORIGEM.</div>';return;}
  const area=$('areaFilter').value,process=$('processFilter').value,destination=$('stationFilter').value;
  const totals=new Map();
  for(const r of data.rows){if(area&&r.area!==area||process&&(r.area==='ESTEIRA'?'Esteira':r.area==='EXPEDIÇÃO'?'Expedição':'Padrão/Não identificado')!==process||destination&&r.destination!==destination)continue;totals.set(r.destination,(totals.get(r.destination)||0)+r.count);}
  const total=[...totals.values()].reduce((a,b)=>a+b,0);
  const grouped=[...totals].filter(([name])=>/^(demais|outros) destinos$/i.test(name)).reduce((n,[,q])=>n+q,0);
  renderBars('stationBars',[...totals].filter(([name])=>!/^(demais|outros) destinos$/i.test(name)).sort((a,b)=>b[1]-a[1]),10,total);
  const periods=data.periods||[],dates=periods.flatMap(p=>[p.start,p.end]).sort();
  if(note)note.textContent+=dates.length?` • ${dates[0]} a ${dates.at(-1)} • ${fmtInt.format([...totals.values()].reduce((a,b)=>a+b,0))} ocorrências na fonte`:'';
  if(grouped&&note)note.textContent+=` • ${fmtInt.format(grouped)} em demais destinos, fora do ranking nominal`;
  if(data.excludedPeriods?.length){if(note)note.textContent+=' • períodos parciais ou sem cobertura excluídos';if(!periods.length)$('stationBars').innerHTML='<div class="empty">Selecione uma semana completa ou um período maior. Não há dados semanais completos disponíveis neste recorte.</div>';}
}

function renderAll(){
  renderCohortInfo();
  renderKPIs();
  renderBars('areaBars',countBy('responsabilidade'),8);
  renderBars('processBars',countBy('process_fail'),8);
  renderBars('turnoBars',countBy('turno',state.filtered.filter(r=>r.identificacao==='IDENTIFICADO')),8);
  renderBars('setorBars',countBy('setor',state.filtered.filter(r=>r.identificacao==='IDENTIFICADO')),8);
  renderBars('liderBars',countBy('lider_nome',state.filtered.filter(r=>r.identificacao==='IDENTIFICADO')),10);
  renderBars('statusBars',countBy('last_status'),10);
  renderDestinations();
  globalThis.MisscanOfficialAnalysis?.render({official:!!state.liveMeta?.official,destinations:state.destinations,details:state.officialDetails,rows:state.detailRows,meta:state.liveMeta});
  renderOfficialDetails();renderRanking();renderTreatments();renderProjection();
  if(state.liveMeta?.official){$('dataNote').textContent=officialDataNote();return;}
  const duplicateNote=state.sourceRows-state.raw.length;
  $('dataNote').textContent=`${fmtInt.format(state.filtered.length)} de ${fmtInt.format(state.raw.length)} BR únicos exibidos • ${fmtInt.format(state.sourceRows)} linhas de origem${duplicateNote>0?` • ${duplicateNote} duplicidade(s) de BR consolidada(s)`:''}. Regras: Packed TO = Expedição • Extra Parcel = Esteira • Whole TO/NA herda o único operator_fail válido do TO • 2+ operadores no mesmo BR = não identificado.`;
}

function exportCSV(rows,filename){
  if(!rows.length)return alert('Não há dados para exportar.');
  const headers=Object.keys(rows[0]);const esc=v=>`"${String(v??'').replaceAll('"','""')}"`;
  const csv=[headers.map(esc).join(','),...rows.map(r=>headers.map(h=>esc(r[h])).join(','))].join('\r\n');
  const blob=new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=filename;a.click();URL.revokeObjectURL(a.href);
}

function exportFiltered(){
  exportCSV(state.filtered.map(r=>({quantidade:rowWeight(r),fonte:r.attribution_source||(r.official_aggregate?'OUT_05 MG4':'LM'),granularidade:r.official_granularity||'day',periodo_inicio:r.official_period_start||r.lmreceived_date,periodo_fim:r.official_period_end||r.lmreceived_date,data:r.lmreceived_date,shipment_id:r.shipment_id,socpacked_tonumber:r.socpacked_tonumber,process_fail:r.process_fail,to_mis_status:r.to_mis_status,responsabilidade:r.responsabilidade,operator_fail:r.operator_original,operator_fail_efetivo:r.operator_fail,regra_atribuicao:r.attribution_source,identificacao:r.identificacao,colaborador:r.operator_name,opsid:r.opsid,turno:r.turno,setor:r.setor,lider:r.lider_nome,tipo_hc:r.tipo_hc,hc_status:r.hc_status,destino:r.lmreceived_station,last_status:r.last_status})),'misscan_tratado_filtrado.csv');
}

function exportPending(){
  exportCSV(hcPendingRows().map(x=>({colaborador:x.name,opsid:x.opsid,br:metricCount(x.br),status_hc:x.status,turno:x.turno,setor:x.setor,lider:x.lider})),'pendencias_base_hc.csv');
}



// ================= HISTÓRICO: TRATATIVAS + DIAS REINCIDENTE =================
// Mantém as mesmas opções de tratativa na tela principal e no Histórico Geral.
// Dias reincidente = dias corridos desde a última reincidência registrada.

function historyTreatmentRow(id){
  return state.treatmentSource.find(x=>x.id===id) || (()=>{
    const a=state.treatmentArchive?.[id];
    if(!a)return null;
    return {
      id,
      colaborador:a.colaborador||id,
      indicador:Number(a.latestIndicador)||0,
      miss_scan:Number(a.latestMissScan)||0,
      operacao:a.operacao||'NA',
      periodo:(a.periods||[]).at(-1)||'Histórico Geral',
      fonte_indicador:'Histórico Geral',
      turno:normalizeTurno(a.turno||''),
      setor:a.setor||'Não cadastrado',
      lider:a.lider||'Não cadastrado',
      lider_email:a.lider_email||'Não cadastrado',
      tipo_hc:a.tipo_hc||'Não cadastrado',
      hc_status:'Histórico'
    };
  })();
}

function recurrenceEvents(id){
  const p=progressFor(id);
  return (p.history||[])
    .filter(x=>/reincid/i.test(String(x.title||'')))
    .sort((a,b)=>String(b.at||'').localeCompare(String(a.at||'')));
}

function recurrenceDays(id){
  const last=recurrenceEvents(id)[0];
  if(!last?.at)return null;
  const d=new Date(last.at);
  if(Number.isNaN(d.getTime()))return null;
  return Math.max(0,Math.floor((Date.now()-d.getTime())/86400000));
}

function recurrenceSummaryHtml(id){
  const events=recurrenceEvents(id);
  const days=recurrenceDays(id);
  return `<div class="history-recurrence-summary">
    <span><b>Reincidências:</b> ${events.length}</span>
    <span><b>Dias reincidente:</b> ${days===null?'—':days+' dia(s)'}</span>
    <span><b>Última:</b> ${events[0]?.at?escapeHtml(brDate(events[0].at)):'—'}</span>
  </div>`;
}

function historyTreatmentActionsHtml(id){
  const p=progressFor(id),c=p.requiredCycle,d=p[`dialogue${c}`]||{},r=p[`recycle${c}`]||{};
  return `<div class="history-treatment-actions">
    <button class="mini-action" onclick="openDialogue('${id}',${c})">${d.done?'Diálogo realizado':'Realizar diálogo'}</button>
    <button class="mini-action" onclick="openRecycle('${id}',${c})">${r.done?'Reciclagem realizada':'Realizar reciclagem'}</button>
    <button class="mini-action" ${!cycleComplete(p,c)||c>=3?'disabled':''} onclick="registerRecurrence('${id}')">+ Reincidência</button>
  </div>`;
}


// ========================= TRATATIVAS V4 =========================
const TREATMENT_STORAGE='misscanTreatmentProgressV4';
const TREATMENT_DB='misscanTreatmentEvidenceV4';
const TREATMENT_STORE='files';
const TREATMENT_ARCHIVE_STORAGE='misscanTreatmentOffenderArchiveV1';
const TREATMENT_PIN_SESSION='misscanTreatmentWritePinV1';

function treatmentKey(name=''){return normalizeName(name)||String(name)}
function nowISO(){return new Date().toISOString()}
function brDate(v){if(!v)return '—';const d=new Date(v);return Number.isNaN(d.getTime())?v:d.toLocaleString('pt-BR')}

function loadTreatmentProgress(){
  try{state.treatmentProgress=JSON.parse(localStorage.getItem(TREATMENT_STORAGE)||'{}')}catch{state.treatmentProgress={}}
}
function saveTreatmentProgress(){localStorage.setItem(TREATMENT_STORAGE,JSON.stringify(state.treatmentProgress))}

function loadTreatmentArchive(){
  try{state.treatmentArchive=JSON.parse(localStorage.getItem(TREATMENT_ARCHIVE_STORAGE)||'{}')||{}}catch{state.treatmentArchive={}}
}
function saveTreatmentArchive(){
  localStorage.setItem(TREATMENT_ARCHIVE_STORAGE,JSON.stringify(state.treatmentArchive||{}));
}

function treatmentRecordTimestamp(value={}){
  const candidates=[value.updatedAt,value.lastSeen,value.completedAt];
  (value.history||[]).forEach(item=>candidates.push(item?.at));
  [1,2,3].forEach(c=>{
    candidates.push(value[`dialogue${c}`]?.updatedAt);
    candidates.push(value[`recycle${c}`]?.updatedAt);
    candidates.push(value[`recycle${c}`]?.completedAt);
  });
  return candidates.filter(Boolean).sort().at(-1)||'';
}

function uniqueObjects(items=[],keyFn){
  const map=new Map();
  items.filter(Boolean).forEach(item=>map.set(keyFn(item),item));
  return [...map.values()];
}

function mergeProgressRecord(local={},remote={}){
  const localNewer=treatmentRecordTimestamp(local)>=treatmentRecordTimestamp(remote);
  const newer=localNewer?local:remote,older=localNewer?remote:local;
  const merged={...older,...newer};
  merged.requiredCycle=Math.max(Number(local.requiredCycle)||1,Number(remote.requiredCycle)||1);
  merged.history=uniqueObjects([...(local.history||[]),...(remote.history||[])],x=>`${x.at||''}|${x.title||''}|${x.detail||''}`)
    .sort((a,b)=>String(b.at||'').localeCompare(String(a.at||''))).slice(0,100);
  [1,2,3].forEach(c=>{
    const ld=local[`dialogue${c}`]||{},rd=remote[`dialogue${c}`]||{};
    const lr=local[`recycle${c}`]||{},rr=remote[`recycle${c}`]||{};
    merged[`dialogue${c}`]=String(ld.updatedAt||'')>=String(rd.updatedAt||'')?{...rd,...ld}:{...ld,...rd};
    const linkedRemote=rr.source==='TRAINING_ATTENDANCE'&&rr.done&&!lr.done;
    const recycle=linkedRemote?{...lr,...rr}:String(lr.completedAt||lr.updatedAt||'')>=String(rr.completedAt||rr.updatedAt||'')?{...rr,...lr}:{...lr,...rr};
    recycle.signatures={...(lr.signatures||{}),...(rr.signatures||{})};
    merged[`recycle${c}`]=recycle;
  });
  merged.updatedAt=[treatmentRecordTimestamp(local),treatmentRecordTimestamp(remote)].filter(Boolean).sort().at(-1)||nowISO();
  return merged;
}

function mergeArchiveRecord(local={},remote={}){
  const localNewer=treatmentRecordTimestamp(local)>=treatmentRecordTimestamp(remote);
  const newer=localNewer?local:remote,older=localNewer?remote:local;
  const merged={...older,...newer};
  merged.periods=[...new Set([...(local.periods||[]),...(remote.periods||[])].filter(Boolean))];
  merged.indicators=uniqueObjects([...(local.indicators||[]),...(remote.indicators||[])],x=>`${x.at||''}|${x.periodo||''}|${x.indicador||0}|${x.miss_scan||0}`)
    .sort((a,b)=>String(a.at||'').localeCompare(String(b.at||''))).slice(-100);
  merged.firstSeen=[local.firstSeen,remote.firstSeen].filter(Boolean).sort().at(0)||nowISO();
  merged.lastSeen=[local.lastSeen,remote.lastSeen].filter(Boolean).sort().at(-1)||merged.firstSeen;
  merged.updatedAt=[treatmentRecordTimestamp(local),treatmentRecordTimestamp(remote)].filter(Boolean).sort().at(-1)||merged.lastSeen;
  return merged;
}

function ensureTreatmentLocalLoaded(){
  if(state.treatmentLoaded)return;
  loadTreatmentProgress();
  loadTreatmentArchive();
  state.treatmentLoaded=true;
}

document.addEventListener?.('misscan-training-saved',()=>{hydrateSharedTreatments();});

async function hydrateSharedTreatments(){
  ensureTreatmentLocalLoaded();
  try{
    const response=await fetch('/api/tratativas',{cache:'no-store',headers:{Accept:'application/json'}});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok)throw new Error(data.error||`Falha ao consultar histórico compartilhado (${response.status}).`);
    Object.entries(data.progress||{}).forEach(([id,value])=>{
      state.treatmentProgress[id]=mergeProgressRecord(state.treatmentProgress[id]||{},value||{});
    });
    Object.entries(data.archive||{}).forEach(([id,value])=>{
      state.treatmentArchive[id]=mergeArchiveRecord(state.treatmentArchive[id]||{},value||{});
    });
    state.treatmentSharedLoaded=true;
    saveTreatmentProgress();
    saveTreatmentArchive();
    renderTreatments();
    renderGlobalTreatmentHistory();
    return true;
  }catch(error){
    console.warn('TREATMENT_SHARED_READ_FAILED',error);
    return false;
  }
}

function treatmentPin(promptUser=false){
  const activePin=globalThis.MisscanTreatmentAccess?.pin();if(activePin)return activePin;
  let pin=sessionStorage.getItem(TREATMENT_PIN_SESSION)||'';
  if(!pin&&promptUser){
    pin=String(prompt('Digite o PIN de gravação das tratativas:')||'').trim();
    if(pin)sessionStorage.setItem(TREATMENT_PIN_SESSION,pin);
  }
  return pin;
}

async function sharedTreatmentRequest(path,body,{promptPin=true}={}){
  const pin=treatmentPin(promptPin);
  if(!pin)throw new Error('Gravação compartilhada cancelada: PIN não informado.');
  const response=await fetch(path,{
    method:'POST',
    headers:{'Content-Type':'application/json','x-treatment-pin':pin},
    body:JSON.stringify(body)
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok){
    if(response.status===401)sessionStorage.removeItem(TREATMENT_PIN_SESSION);
    throw new Error(data.error||`Falha ao salvar no histórico compartilhado (${response.status}).`);
  }
  return data;
}

async function syncTreatmentState(id,{promptPin=true}={}){
  ensureTreatmentLocalLoaded();
  // Reconcile with the latest shared copy immediately before writing so two
  // leaders working at the same time do not silently erase each other's history.
  await hydrateSharedTreatments();
  const full=!state.treatmentInitialPushDone;
  const progress=full?state.treatmentProgress:(state.treatmentProgress[id]?{[id]:state.treatmentProgress[id]}:{});
  const archive=full?state.treatmentArchive:(state.treatmentArchive[id]?{[id]:state.treatmentArchive[id]}:{});
  const result=await sharedTreatmentRequest('/api/tratativas',{action:'merge',progress,archive},{promptPin});
  state.treatmentInitialPushDone=true;
  state.treatmentSharedLoaded=true;
  return result;
}

async function syncTreatmentOrWarn(id){
  try{
    await syncTreatmentState(id,{promptPin:true});
    return true;
  }catch(error){
    alert(`O registro foi preservado neste navegador, mas ainda não foi sincronizado para os demais:\n${error.message}`);
    return false;
  }
}
function mergeTreatmentArchive(rows=[]){
  const stamp=nowISO();
  rows.forEach(row=>{
    if(!row?.id)return;
    const old=state.treatmentArchive[row.id]||{};
    const periods=new Set([...(old.periods||[]),row.periodo].filter(Boolean));
    const seenIndicators=[...(old.indicators||[])];
    const snapshot={at:stamp,periodo:row.periodo||'',indicador:Number(row.indicador)||0,miss_scan:Number(row.miss_scan)||0};
    const last=seenIndicators.at(-1);
    if(!last || last.periodo!==snapshot.periodo || last.indicador!==snapshot.indicador || last.miss_scan!==snapshot.miss_scan){
      seenIndicators.push(snapshot);
    }
    state.treatmentArchive[row.id]={
      ...old,
      id:row.id,
      colaborador:row.colaborador||old.colaborador||row.id,
      turno:normalizeTurno(row.turno||old.turno||''),
      setor:row.setor||old.setor||'Não cadastrado',
      lider:row.lider||old.lider||'Não cadastrado',
      lider_email:row.lider_email||old.lider_email||'Não cadastrado',
      operacao:row.operacao||old.operacao||'NA',
      tipo_hc:row.tipo_hc||old.tipo_hc||'Não cadastrado',
      firstSeen:old.firstSeen||stamp,
      lastSeen:stamp,
      updatedAt:stamp,
      latestIndicador:Number(row.indicador)||0,
      latestMissScan:Number(row.miss_scan)||0,
      periods:[...periods],
      indicators:seenIndicators.slice(-100)
    };
  });
  saveTreatmentArchive();
}
function archiveRowFor(id){
  return state.treatmentFiltered?.find(x=>x.id===id)||state.treatmentArchive?.[id]||state.treatmentSource.find(x=>x.id===id)||null;
}

function baseProgress(){
  return {requiredCycle:1,history:[],dialogue1:{},recycle1:{signatures:{}},dialogue2:{},recycle2:{signatures:{}},dialogue3:{},recycle3:{signatures:{}}};
}
function progressFor(id){
  if(!state.treatmentProgress[id])state.treatmentProgress[id]=baseProgress();
  const p=state.treatmentProgress[id];
  p.requiredCycle=Math.min(3,Math.max(1,Number(p.requiredCycle)||1));
  p.history=p.history||[];
  [1,2,3].forEach(c=>{p[`dialogue${c}`]=p[`dialogue${c}`]||{};p[`recycle${c}`]=p[`recycle${c}`]||{};p[`recycle${c}`].signatures=p[`recycle${c}`].signatures||{};});
  return p;
}
function addTreatmentHistory(id,title,detail=''){
  const p=progressFor(id),at=nowISO();p.history.unshift({at,title,detail});p.history=p.history.slice(0,100);p.updatedAt=at;saveTreatmentProgress();
}

function enrichTreatmentRow(r){
  const name=String(r.colaborador||r.Colaborador||r.nome||r.Nome||'').trim();
  const norm=treatmentKey(name);
  const hc=state.hcOpsMap?.get(String(r.opsid||'').toUpperCase())||state.hcMap.get(norm);
  let rawInd=r.indicador??r.Indicador??r.share??r.Share??r['Indicador (%)']??0;
  if(typeof rawInd==='string')rawInd=rawInd.replace('%','').replace(',','.').trim();
  const indicator=Number(rawInd)||0;
  const miss=Number(r.miss_scan??r['Miss Scan']??r.ocorrencias??r.Ocorrencias??r.ocorr??0)||0;
  return {
    id:norm,
    opsid:MisscanPresenceUI.opsid(r.opsid)||(!hc?.ambiguous?MisscanPresenceUI.opsid(hc?.opsid):''),
    colaborador:name||'Não identificado',
    indicador:indicator,
    miss_scan:miss,
    operacao:String(r.operacao||r['Operação dominante']||r.responsabilidade||'NA'),
    periodo:String(r.periodo||r.Periodo||r.Semana||''),
    fonte_indicador:String(r.fonte_indicador||r.Fonte||'Indicador importado'),
    turno:normalizeTurno(hc?.turno || r.turno || r.Turno || ''),
    setor:hc?hc.setor:'Não cadastrado',
    lider:hc?hc.lider_nome:'Não cadastrado',
    lider_email:hc?hc.lider_email:'Não cadastrado',
    tipo_hc:hc?'Fixo':'Diarista',
    hc_status:hc?(hc.ambiguous?'Ambíguo':'OK'):'Não cadastrado'
  };
}

function loadTreatmentRows(rows){
  state.treatmentSource=(rows||[]).map(enrichTreatmentRow).filter(x=>x.id&&x.colaborador!=='Não identificado');
  // Regra final de exibição: T4 = T2 e T5 = T3, independentemente da origem dos dados.
  state.treatmentSource.forEach(x=>{x.turno=normalizeTurno(x.turno)});
  ensureTreatmentLocalLoaded();
  mergeTreatmentArchive(state.treatmentSource.filter(x=>Number(x.indicador)>0.88));
  setupTreatmentFilters();
  renderTreatments();
  renderGlobalTreatmentHistory();
  if($('tratativas')?.classList.contains('active'))refreshTreatmentPresence();
}

function treatmentPresenceInfo(row){
  if(!/^T[1-5]$/.test(row.turno))return {status:'UNKNOWN',label:'Não confirmada',detail:'Turno não confirmado na HC',className:'unknown'};
  return MisscanPresenceUI.info(row,state.treatmentPresence);
}

async function refreshTreatmentPresence({pin=treatmentPin(false),force=false}={}){
  if(!pin||state.treatmentPresenceLoading||(!force&&Date.now()-state.treatmentPresenceFetchedAt<30000))return;
  state.treatmentPresenceLoading=true;
  state.treatmentPresenceError='';
  const button=$('treatPresenceRefresh');
  button.disabled=true;
  button.textContent='Consultando ABS…';
  try{
    const entries=[...new Map(state.treatmentSource.filter(row=>MisscanPresenceUI.opsid(row.opsid)&&/^T[1-5]$/.test(row.turno)).map(row=>[MisscanPresenceUI.key(row),{opsid:row.opsid,turno:row.turno}])).values()];
    const response=await fetch('/api/treatment-presence',{method:'POST',cache:'no-store',headers:{'content-type':'application/json','x-treatment-pin':pin},body:JSON.stringify({entries})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok){
      if(response.status===401)sessionStorage.removeItem(TREATMENT_PIN_SESSION);
      throw new Error(data.error||'Não foi possível consultar a presença ABS.');
    }
    state.treatmentPresence=Object.fromEntries((data.rows||[]).map(row=>[MisscanPresenceUI.key(row),row]));
    state.treatmentPresenceLoaded=true;
    state.treatmentPresenceFetchedAt=Date.now();
    sessionStorage.setItem(TREATMENT_PIN_SESSION,pin);
    $('treatPresenceAccess').hidden=true;
    $('treatPresencePin').value='';
    $('treatPresenceFilter').disabled=false;
  }catch(error){
    state.treatmentPresence={};
    state.treatmentPresenceLoaded=false;
    state.treatmentPresenceError=error.message;
  }finally{
    state.treatmentPresenceLoading=false;
    button.disabled=false;
    button.textContent=state.treatmentPresenceLoaded?'Atualizar presença':'Consultar presença';
    renderTreatments();
  }
}

function setupTreatmentFilters(){
  if(!$('treatTurnoFilter'))return;
  // Normaliza novamente aqui para impedir T4/T5 ou valores combinados no filtro.
  state.treatmentSource.forEach(x=>{x.turno=normalizeTurno(x.turno)});
  const turns=[...new Set(state.treatmentSource.map(x=>x.turno).filter(Boolean))].sort();
  const sectors=[...new Set(state.treatmentSource.map(x=>x.setor).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
  fillSelect('treatTurnoFilter',turns,'Todos');
  fillSelect('treatSetorFilter',sectors,'Todos');
}

function cycleComplete(p,c){return !!p[`dialogue${c}`]?.done && !!p[`recycle${c}`]?.done}
function treatmentStatus(row){
  const p=progressFor(row.id), c=p.requiredCycle;
  const d=p[`dialogue${c}`]||{}, r=p[`recycle${c}`]||{};
  if(!d.done)return {group:'PENDENTE',text:`Realizar ${c}º Diálogo de Perf.`,className:'status-link'};
  if(!r.done)return {group:'PENDENTE',text:`Realizar ${c}ª Reciclagem`,className:'status-link'};
  return {group:'MONITORAMENTO',text:'Em monitoramento',className:'status-monitor'};
}

function treatmentShareRows(turno){
  const totalRows=state.dailyRaw||state.raw||[];
  const total=rowTotal(totalRows),turnTotal=turno?rowTotal(totalRows.filter(r=>r.turno===turno)):null;
  return state.treatmentSource.map(x=>{
    const share=MisscanOfficialShare.calculate({numerator:x.miss_scan,total,turnTotal,turn:turno});
    return {...x,indicador:share.value,share_denominator:share.denominator,share_scope:share.scope};
  });
}

async function trainingMisscanParticipants({turno,pin,signal}){
  if(!state.treatmentSource.length&&!state.dailyRaw?.length&&!state.raw?.length)throw new Error('Carregue o período de MIS SCAN no painel antes de consultar.');
  const threshold=Number($('treatmentThreshold')?.value)||0.88;
  const candidates=treatmentShareRows(turno).filter(row=>row.turno===turno&&row.indicador>threshold);
  const entries=[...new Map(candidates.filter(row=>MisscanPresenceUI.opsid(row.opsid)).map(row=>[MisscanPresenceUI.key(row),{opsid:row.opsid,turno:row.turno}])).values()];
  if(!entries.length)return {ids:[],total:candidates.length};
  const response=await fetch('/api/treatment-presence',{method:'POST',cache:'no-store',headers:{'content-type':'application/json','x-treatment-pin':pin},body:JSON.stringify({entries}),signal});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw new Error(data.error||'Não foi possível consultar a presença no ABS.');
  const records=Object.fromEntries((data.rows||[]).map(row=>[MisscanPresenceUI.key(row),row]));
  return {ids:entries.filter(row=>MisscanPresenceUI.info(row,records).status==='PRESENT').map(row=>MisscanPresenceUI.opsid(row.opsid)),total:candidates.length};
}

function filteredTreatments(){
  if(!$('treatmentThreshold'))return [];
  const threshold=Number($('treatmentThreshold').value)||0.88;
  state.treatmentThreshold=threshold;
  const turno=$('treatTurnoFilter').value;
  const setor=$('treatSetorFilter').value;
  const status=$('treatStatusFilter').value;
  const presenceFilter=$('treatPresenceFilter')?.value||'';
  const q=$('treatSearch').value.trim().toLowerCase();
  if($('treatShareNote'))$('treatShareNote').textContent=`Share oficial: Miss Scans da pessoa ÷ total de Miss Scans do MG4 no período selecionado. Turno, liderança, setor, busca e status apenas organizam a lista. Corte: acima de ${fmtPct(threshold)}.`;
  return treatmentShareRows(turno).filter(x=>{
    const st=treatmentStatus(x);
    return employeeCohortMatches(x) && x.indicador>threshold && (!turno||x.turno===turno) && (!setor||x.setor===setor) && (!status||st.group===status) && MisscanPresenceUI.matches(presenceFilter,treatmentPresenceInfo(x),st.group==='PENDENTE') && (!q||`${x.colaborador} ${x.turno} ${x.setor} ${x.lider}`.toLowerCase().includes(q));
  }).sort((a,b)=>b.indicador-a.indicador||b.miss_scan-a.miss_scan);
}

function dialogueButton(row,c){
  const p=progressFor(row.id),d=p[`dialogue${c}`],enabled=c<=p.requiredCycle;
  if(!enabled)return `<button class="step-btn disabled" disabled>—</button>`;
  return `<button class="step-btn ${d.done?'done':'pending'}" onclick="openDialogue('${row.id}',${c})">${d.done?'Realizado':'Não realizado'}</button>`;
}
function recycleLabel(r){
  if(r.done)return [r.trainingEventId?'Concluída · turma':'Concluída','done'];
  if(r.infoSaved||r.evidenceCount||r.signatures?.colaborador||r.signatures?.responsavel)return ['Em andamento','recycle-ready'];
  return ['Não realizada','pending'];
}
function recycleButton(row,c){
  const p=progressFor(row.id),r=p[`recycle${c}`],enabled=c<=p.requiredCycle && !!p[`dialogue${c}`]?.done;
  const [label,cls]=recycleLabel(r);
  const hasRecord=!!r.done||!!r.infoSaved||Number(r.evidenceCount||0)>0||!!r.signatures?.colaborador||!!r.signatures?.responsavel;
  // A célula deve refletir uma reciclagem registrada pela coluna Ações mesmo
  // quando o diálogo ainda está pendente. O bloqueio permanece apenas para
  // iniciar uma reciclagem nova pelo fluxo principal.
  if(!enabled&&!hasRecord)return `<button class="step-btn disabled" disabled>—</button>`;
  return `<button class="step-btn ${cls}" onclick="openRecycle('${row.id}',${c})">${label}</button>`;
}

function renderTreatments(){
  if(!$('treatmentBody'))return;
  state.treatmentFiltered=filteredTreatments();
  const rows=state.treatmentFiltered;
  const pending=rows.filter(x=>treatmentStatus(x).group==='PENDENTE').length;
  const monitoring=rows.filter(x=>treatmentStatus(x).group==='MONITORAMENTO').length;
  const repeats=rows.filter(x=>progressFor(x.id).requiredCycle>1).length;
  const above1=rows.filter(x=>x.indicador>1).length;
  $('treatTotal').textContent=fmtInt.format(rows.length);$('treatPending').textContent=fmtInt.format(pending);$('treatMonitoring').textContent=fmtInt.format(monitoring);$('treatRepeat').textContent=fmtInt.format(repeats);$('treatAbove1').textContent=fmtInt.format(above1);
  $('treatCountLabel').textContent=`${rows.length} colaborador(es) acima de ${fmtPct(state.treatmentThreshold)} nos filtros atuais`;
  $('treatFooterCount').textContent=`${rows.length} colaboradores`;$('treatUpdatedAt').textContent=`Atualizado ${new Date().toLocaleString('pt-BR')}`;
  const presentPending=rows.filter(x=>treatmentStatus(x).group==='PENDENTE'&&treatmentPresenceInfo(x).status==='PRESENT').length;
  const stamps=[...new Set(Object.values(state.treatmentPresence).map(r=>r.generatedAt).filter(Boolean))].sort();
  const stamp=stamps[0];
  const fresh=Object.values(state.treatmentPresence).some(r=>Date.parse(r.validUntil)>Date.now());
  $('treatPresenceNote').textContent=state.treatmentPresenceError?`Consulta indisponível: ${state.treatmentPresenceError} Nenhuma presença foi presumida.`:state.treatmentPresenceLoaded?`${presentPending} pendente(s) presente(s) nos filtros atuais. ${fresh?'':'Presença indisponível ou desatualizada; nenhuma presença presumida. '}ABS sincronizada ${stamp?new Date(stamp).toLocaleString('pt-BR'):'sem data confirmada'}. Presença atual, independente do período de MIS SCAN; T3/T5 de madrugada usa a data de início do turno.`:'Consulte a ABS para localizar os pendentes presentes. A presença atual independe do período de MIS SCAN selecionado.';
  $('treatmentBody').innerHTML=rows.map((x,i)=>{
    const p=progressFor(x.id),st=treatmentStatus(x),rateCls=x.indicador>1?'':'near',presence=treatmentPresenceInfo(x);
    return `<tr>
      <td>${i+1}</td>
      <td><strong>${escapeHtml(x.colaborador)}</strong><div class="cell-sub">${escapeHtml(x.operacao)} • ${escapeHtml(x.tipo_hc)}</div>${admissionBadge(x)}</td>
      <td><span class="metric-rate ${rateCls}">${fmtPct(x.indicador)}</span></td>
      <td><strong>${fmtInt.format(x.miss_scan)}</strong></td>
      <td><span class="tag tag-good">${escapeHtml(x.turno)}</span></td>
      <td>${escapeHtml(x.setor)}</td>
      <td><strong>${escapeHtml(x.lider||'Não cadastrado')}</strong></td>
      <td><span class="presence-badge ${presence.className}">${escapeHtml(presence.label)}</span><div class="cell-sub">${escapeHtml(presence.detail)}</div></td>
      <td>${dialogueButton(x,1)}</td><td>${recycleButton(x,1)}</td>
      <td>${dialogueButton(x,2)}</td><td>${recycleButton(x,2)}</td>
      <td>${dialogueButton(x,3)}</td><td>${recycleButton(x,3)}</td>
      <td><span class="${st.className}">${escapeHtml(st.text)}</span></td>
      <td><div class="row-action-stack"><button class="mini-action" onclick="openOffenderHistory('${x.id}')">Histórico</button>${recurrenceSummaryHtml(x.id)}${historyTreatmentActionsHtml(x.id)}<button class="mini-action" onclick="registerRecurrence('${x.id}')">+ Reincidência</button><span class="cell-sub">Dias reincidente: ${recurrenceDays(x.id)===null?'—':recurrenceDays(x.id)+' dia(s)'}</span></div></td>
    </tr>`;
  }).join('')||'<tr><td colspan="16" class="empty">Nenhum colaborador atende aos filtros. Confirme a consulta ABS se estiver filtrando presença.</td></tr>';
  if($('globalHistoryModal')?.classList.contains('open'))renderGlobalTreatmentHistory();
  renderEvolution();
}

window.registerRecurrence=async id=>{
  const row=historyTreatmentRow(id);if(!row)return;
  if(!await globalThis.MisscanTreatmentAccess?.request({label:'Registrar reincidência',collaborator:row.colaborador}))return;
  try{
  const p=progressFor(id);
  if(!cycleComplete(p,p.requiredCycle))return alert('Conclua o ciclo atual antes de registrar uma reincidência.');
  if(p.requiredCycle>=3)return alert('O colaborador já está no 3º ciclo de tratativa.');
  p.requiredCycle++;
  addTreatmentHistory(id,'Reincidência registrada',`Novo ciclo: ${p.requiredCycle}`);
  saveTreatmentProgress();renderTreatments();
  await syncTreatmentOrWarn(id);
  }finally{globalThis.MisscanTreatmentAccess?.release();}
};

function modalRow(){return historyTreatmentRow(state.treatmentCurrent)}
function showModal(){const m=$('treatmentModal');m.classList.add('open');m.setAttribute('aria-hidden','false');document.body.style.overflow='hidden'}
function closeModal(){const m=$('treatmentModal');m.classList.remove('open');m.setAttribute('aria-hidden','true');document.body.style.overflow='';state.treatmentCurrent=null;state.treatmentMode=null;globalThis.MisscanTreatmentAccess?.release();}
function modalHeader(row,cycle,label){$('modalEyebrow').textContent=`${label} • CICLO ${cycle}`;$('modalTitle').textContent=row.colaborador;$('modalMeta').textContent=`Indicador ${fmtPct(row.indicador)} • ${row.turno} • ${row.setor} • Líder: ${row.lider}`}

window.openDialogue=async(id,cycle)=>{
  const row=historyTreatmentRow(id);if(!row)return;
  if(!await globalThis.MisscanTreatmentAccess?.request({label:'Diálogo de Performance',collaborator:row.colaborador}))return;
  state.treatmentCurrent=id;state.treatmentMode='dialogue';state.treatmentCycle=cycle;
  const d=progressFor(id)[`dialogue${cycle}`]||{};
  modalHeader(row,cycle,'DIÁLOGO DE PERFORMANCE');
  $('dialogueEditor').classList.remove('hidden');$('recycleEditor').classList.add('hidden');
  $('dialogueDate').value=d.date||new Date().toISOString().slice(0,10);
  $('dialogueResponsible').value=d.responsible||'';
  $('dialogueInstructorEmail').value=d.instructorEmail||localStorage.getItem('lastTreatmentInstructorEmail')||'';
  $('dialogueNotes').value=d.notes||'';
  $('dialogueEvidenceFile').value='';
  showModal();
  await refreshDialogueEvidenceStatus();
};

window.openRecycle=async(id,cycle)=>{
  const row=historyTreatmentRow(id);if(!row)return;
  if(!await globalThis.MisscanTreatmentAccess?.request({label:'Reciclagem',collaborator:row.colaborador}))return;
  state.treatmentCurrent=id;state.treatmentMode='recycle';state.treatmentCycle=cycle;
  const r=progressFor(id)[`recycle${cycle}`]||{};
  modalHeader(row,cycle,'RECICLAGEM');
  $('dialogueEditor').classList.add('hidden');$('recycleEditor').classList.remove('hidden');
  document.querySelectorAll('.inner-tab').forEach((b,i)=>b.classList.toggle('active',i===0));document.querySelectorAll('.inner-view').forEach((v,i)=>v.classList.toggle('active',i===0));
  $('recycleDate').value=r.date||new Date().toISOString().slice(0,10);
  $('recycleResponsible').value=r.responsible||'';
  $('recycleInstructorEmail').value=r.instructorEmail||localStorage.getItem('lastTreatmentInstructorEmail')||'';
  $('recycleTopic').value=r.topic||'';
  $('recycleCause').value=r.cause||'';
  $('recycleOrientation').value=r.orientation||'';
  $('recycleNotes').value=r.notes||'';
  for(const [id,key] of [['recycleStartTime','startTime'],['recycleVenue','venue'],['recycleDuration','duration'],['recycleAssessment','assessment'],['recycleAttendanceRole','attendanceRole']])$(id).value=r[key]||'';
  // Abre a reciclagem imediatamente. A consulta de evidências pode depender
  // do IndexedDB e da API compartilhada; ela nunca deve impedir o clique de
  // abrir o modal nos computadores dos líderes.
  showModal();
  refreshSignatureStatus();renderTreatmentHistory();renderRecycleChecklist();
  requestAnimationFrame(prepareSignatureCanvas);
  try{
    await refreshEvidenceList();
    renderRecycleChecklist();
  }catch(error){
    console.warn('RECYCLE_EVIDENCE_INITIAL_LOAD_FAILED',error);
    $('evidenceBadge').textContent=Number(r.evidenceCount)||0;
    $('evidenceList').innerHTML='<div class="empty">A reciclagem foi aberta. As evidências poderão ser carregadas novamente nesta aba.</div>';
  }
};


function isValidTreatmentEmail(value){
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value||'').trim());
}

async function notifyTreatmentEmail({row,eventType,cycle,instructorName,instructorEmail,details}){
  const payload={
    eventType,
    cycle,
    collaborator:row.colaborador,
    indicator:row.indicador,
    missScan:row.miss_scan,
    turno:row.turno,
    setor:row.setor,
    leaderName:row.lider,
    leaderEmail:row.lider_email,
    instructorName,
    instructorEmail,
    details:details||{},
    occurredAt:nowISO()
  };

  const response=await fetch('/api/notificar',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload)
  });

  let data={};
  try{data=await response.json()}catch{}
  if(!response.ok||!data.ok){
    throw new Error(data.error||`Falha no serviço de e-mail (${response.status}).`);
  }
  return data;
}

function emailRecipientsDescription(row,instructorEmail){
  const list=[];
  if(isValidTreatmentEmail(row.lider_email)) list.push(`líder: ${row.lider_email}`);
  if(isValidTreatmentEmail(instructorEmail) && !list.includes(`líder: ${instructorEmail}`)) list.push(`instrutor: ${instructorEmail}`);
  return list.join(' • ')||'nenhum destinatário válido';
}

async function refreshDialogueEvidenceStatus(){
  const row=modalRow();
  if(!row||state.treatmentMode!=='dialogue')return [];
  const c=state.treatmentCycle,d=progressFor(row.id)[`dialogue${c}`];
  const items=(await mergedTreatmentFiles(row.id,c))
    .filter(item=>item.kind==='dialogue-evidence')
    .sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
  d.evidenceCount=items.length;
  d.evidenceId=items[0]?.id||'';
  d.evidenceName=items[0]?.name||'';
  saveTreatmentProgress();
  $('dialogueEvidenceStatus').innerHTML=items.map(item=>`<div class="evidence-item"><div><strong>${escapeHtml(item.name)}</strong><small>Foto do diálogo • ${Math.max(1,Math.round((item.size||0)/1024))} KB • ${brDate(item.createdAt)}${item.shared?' • compartilhada':' • somente neste navegador'}</small></div><div class="evidence-item-actions"><button onclick="viewTreatmentFile('${item.id}')">Visualizar</button><button onclick="deleteTreatmentFile('${item.id}')">Excluir</button></div></div>`).join('')||'<div class="empty">Nenhuma foto anexada. A foto é obrigatória para concluir o diálogo.</div>';
  return items;
}

function showPendingDialogueEvidence(file){
  if(!file)return refreshDialogueEvidenceStatus();
  if(!String(file.type||'').startsWith('image/')){
    $('dialogueEvidenceFile').value='';
    alert('Selecione uma foto nos formatos JPG, PNG ou WEBP.');
    return refreshDialogueEvidenceStatus();
  }
  if(file.size>4*1024*1024){
    $('dialogueEvidenceFile').value='';
    alert('A foto ultrapassa 4 MB. Reduza o arquivo antes de anexar.');
    return refreshDialogueEvidenceStatus();
  }
  $('dialogueEvidenceStatus').innerHTML=`<div class="evidence-item"><div><strong>${escapeHtml(file.name)}</strong><small>Foto selecionada • ${Math.max(1,Math.round(file.size/1024))} KB • será enviada ao salvar</small></div></div>`;
}

async function saveDialogue(){
  const row=modalRow();if(!row)return;
  const p=progressFor(row.id),c=state.treatmentCycle,d=p[`dialogue${c}`];

  d.date=$('dialogueDate').value;
  d.responsible=$('dialogueResponsible').value.trim();
  d.instructorEmail=$('dialogueInstructorEmail').value.trim().toLowerCase();
  d.notes=$('dialogueNotes').value.trim();

  if(!d.date||!d.responsible||!d.instructorEmail)
    return alert('Preencha data, instrutor/responsável e e-mail do instrutor.');
  if(!isValidTreatmentEmail(d.instructorEmail))
    return alert('Informe um e-mail válido para o instrutor.');

  const selectedPhoto=$('dialogueEvidenceFile').files?.[0]||null;
  const existingPhotos=await mergedTreatmentFiles(row.id,c);
  const hasExistingPhoto=existingPhotos.some(item=>item.kind==='dialogue-evidence');
  if(!selectedPhoto&&!hasExistingPhoto)
    return alert('Anexe a foto do diálogo realizado pelo líder. A foto é obrigatória para salvar a evidência.');

  localStorage.setItem('lastTreatmentInstructorEmail',d.instructorEmail);

  let photoSyncError=null;
  if(selectedPhoto){
    const evidenceId=crypto.randomUUID();
    const record={
      id:evidenceId,treatmentId:row.id,cycle:c,kind:'dialogue-evidence',
      name:selectedPhoto.name,type:selectedPhoto.type||'image/jpeg',size:selectedPhoto.size,
      createdAt:nowISO(),blob:selectedPhoto
    };
    await dbPut(record);
    d.evidenceId=evidenceId;
    d.evidenceName=selectedPhoto.name;
    d.evidenceCount=(Number(d.evidenceCount)||0)+1;
    addTreatmentHistory(row.id,`Foto anexada — ${c}º diálogo`,selectedPhoto.name);
    try{await saveSharedTreatmentFile(record)}catch(error){photoSyncError=error}
  }

  d.done=true;
  d.updatedAt=nowISO();
  addTreatmentHistory(row.id,`${c}º diálogo realizado`,`${d.responsible} • ${d.date}`);
  saveTreatmentProgress();

  try{
    const mail=await notifyTreatmentEmail({
      row,
      eventType:'DIALOGO',
      cycle:c,
      instructorName:d.responsible,
      instructorEmail:d.instructorEmail,
      details:{date:d.date,notes:d.notes||'Evidência fotográfica anexada.',evidenceName:d.evidenceName||''}
    });
    d.emailQueued=true;
    d.emailSent=false;
    d.emailQueuedAt=nowISO();
    d.emailRecipients=mail.recipients||[];
    addTreatmentHistory(
      row.id,
      `E-mail na fila — ${c}º diálogo`,
      (mail.recipients||[]).join(', ')||emailRecipientsDescription(row,d.instructorEmail)
    );
  }catch(err){
    d.emailSent=false;
    d.emailError=err.message;
    addTreatmentHistory(row.id,`Falha no e-mail — ${c}º diálogo`,err.message);
    alert(`O diálogo foi salvo, mas não foi possível colocar o e-mail na fila:\n${err.message}`);
  }

  saveTreatmentProgress();
  await syncTreatmentOrWarn(row.id);
  if(photoSyncError)alert(`O diálogo foi salvo neste navegador, mas a foto ainda não foi compartilhada:\n${photoSyncError.message}`);
  closeModal();
  renderTreatments();
}

window.printRecycleAttendance=()=>{
  const row=modalRow();if(!row||state.treatmentMode!=='recycle')return;
  MisscanAttendance.print({
    topic:$('recycleTopic').value.trim(),date:$('recycleDate').value,
    instructor:$('recycleResponsible').value.trim(),notes:$('recycleOrientation').value.trim(),
    startTime:$('recycleStartTime').value,venue:$('recycleVenue').value.trim(),
    duration:$('recycleDuration').value,assessment:$('recycleAssessment').value,
    attendanceRole:$('recycleAttendanceRole').value.trim(),participants:[{name:row.colaborador}]
  });
};

async function saveRecycleInfo(){
  const row=modalRow();if(!row)return;
  const p=progressFor(row.id),c=state.treatmentCycle,r=p[`recycle${c}`];
  Object.assign(r,{
    date:$('recycleDate').value,
    responsible:$('recycleResponsible').value.trim(),
    instructorEmail:$('recycleInstructorEmail').value.trim().toLowerCase(),
    topic:$('recycleTopic').value.trim(),
    cause:$('recycleCause').value.trim(),
    orientation:$('recycleOrientation').value.trim(),
    notes:$('recycleNotes').value.trim(),
    startTime:$('recycleStartTime').value,
    venue:$('recycleVenue').value.trim(),
    duration:$('recycleDuration').value,
    assessment:$('recycleAssessment').value,
    attendanceRole:$('recycleAttendanceRole').value.trim()
  });
  if(!r.date||!r.responsible||!r.instructorEmail||!r.topic||!r.orientation)
    return alert('Preencha data, instrutor/responsável, e-mail do instrutor, tema e orientação aplicada.');
  if(!isValidTreatmentEmail(r.instructorEmail))
    return alert('Informe um e-mail válido para o instrutor.');
  localStorage.setItem('lastTreatmentInstructorEmail',r.instructorEmail);
  r.infoSaved=true;r.updatedAt=nowISO();addTreatmentHistory(row.id,`${c}ª reciclagem — informações salvas`,`${r.responsible} • ${r.topic}`);saveTreatmentProgress();renderRecycleChecklist();
  await syncTreatmentOrWarn(row.id);
}
function recycleRequirements(r){return {info:!!r.infoSaved,evidence:(Number(r.evidenceCount)||0)>0,colab:!!r.signatures?.colaborador,resp:!!r.signatures?.responsavel}}
function renderRecycleChecklist(){
  const row=modalRow();if(!row||state.treatmentMode!=='recycle')return;const r=progressFor(row.id)[`recycle${state.treatmentCycle}`],q=recycleRequirements(r);
  $('recycleChecklist').innerHTML=`<strong>Requisitos para conclusão</strong><br><span class="${q.info?'check-ok':'check-bad'}">${q.info?'✓':'✕'} Informações da reciclagem</span><br><span class="${q.evidence?'check-ok':'check-bad'}">${q.evidence?'✓':'✕'} Pelo menos 1 evidência / lista anexada</span><br><span class="${q.colab?'check-ok':'check-bad'}">${q.colab?'✓':'✕'} Assinatura do colaborador</span><br><span class="${q.resp?'check-ok':'check-bad'}">${q.resp?'✓':'✕'} Assinatura do responsável</span>`;
}
async function completeRecycle(){
  const row=modalRow();if(!row)return;
  const p=progressFor(row.id),c=state.treatmentCycle,r=p[`recycle${c}`],q=recycleRequirements(r);

  if(!Object.values(q).every(Boolean))
    return alert('A reciclagem só pode ser concluída após informações, evidência e as duas assinaturas.');
  if(!r.instructorEmail||!isValidTreatmentEmail(r.instructorEmail))
    return alert('Informe e salve o e-mail do instrutor antes de concluir a reciclagem.');

  r.done=true;
  r.completedAt=nowISO();
  addTreatmentHistory(row.id,`${c}ª reciclagem concluída`,'Evidência e assinaturas validadas.');
  saveTreatmentProgress();

  try{
    const mail=await notifyTreatmentEmail({
      row,
      eventType:'RECICLAGEM',
      cycle:c,
      instructorName:r.responsible,
      instructorEmail:r.instructorEmail,
      details:{
        date:r.date,
        topic:r.topic,
        cause:r.cause,
        orientation:r.orientation,
        notes:r.notes,
        evidenceCount:Number(r.evidenceCount)||0
      }
    });
    r.emailQueued=true;
    r.emailSent=false;
    r.emailQueuedAt=nowISO();
    r.emailRecipients=mail.recipients||[];
    addTreatmentHistory(
      row.id,
      `E-mail na fila — ${c}ª reciclagem`,
      (mail.recipients||[]).join(', ')||emailRecipientsDescription(row,r.instructorEmail)
    );
  }catch(err){
    r.emailSent=false;
    r.emailError=err.message;
    addTreatmentHistory(row.id,`Falha no e-mail — ${c}ª reciclagem`,err.message);
    alert(`A reciclagem foi concluída, mas não foi possível colocar o e-mail na fila:\n${err.message}`);
  }

  saveTreatmentProgress();
  await syncTreatmentOrWarn(row.id);
  closeModal();
  renderTreatments();
}

function openEvidenceDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(TREATMENT_DB,1);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains(TREATMENT_STORE)){const s=db.createObjectStore(TREATMENT_STORE,{keyPath:'id'});s.createIndex('treatmentCycle',['treatmentId','cycle']);}};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);})}
async function dbPut(record){const db=await openEvidenceDB();return new Promise((resolve,reject)=>{const tx=db.transaction(TREATMENT_STORE,'readwrite');tx.objectStore(TREATMENT_STORE).put(record);tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)})}
async function dbDelete(id){const db=await openEvidenceDB();return new Promise((resolve,reject)=>{const tx=db.transaction(TREATMENT_STORE,'readwrite');tx.objectStore(TREATMENT_STORE).delete(id);tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)})}
async function dbGet(id){const db=await openEvidenceDB();return new Promise((resolve,reject)=>{const tx=db.transaction(TREATMENT_STORE,'readonly'),req=tx.objectStore(TREATMENT_STORE).get(id);req.onsuccess=()=>{db.close();resolve(req.result)};req.onerror=()=>reject(req.error)})}
async function dbList(treatmentId,cycle){const db=await openEvidenceDB();return new Promise((resolve,reject)=>{const tx=db.transaction(TREATMENT_STORE,'readonly'),req=tx.objectStore(TREATMENT_STORE).index('treatmentCycle').getAll([treatmentId,cycle]);req.onsuccess=()=>{db.close();resolve(req.result||[])};req.onerror=()=>reject(req.error)})}

function blobToBase64(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result||'').split(',').at(-1)||'');
    reader.onerror=()=>reject(reader.error||new Error('Falha ao ler o arquivo.'));
    reader.readAsDataURL(blob);
  });
}
function base64ToBlob(base64,type='application/octet-stream'){
  const binary=atob(base64),parts=[];
  for(let offset=0;offset<binary.length;offset+=65536){
    const slice=binary.slice(offset,offset+65536),bytes=new Uint8Array(slice.length);
    for(let i=0;i<slice.length;i++)bytes[i]=slice.charCodeAt(i);
    parts.push(bytes);
  }
  return new Blob(parts,{type});
}
async function saveSharedTreatmentFile(record){
  if(Number(record.size||record.blob?.size||0)>4*1024*1024)throw new Error('O arquivo ultrapassa 4 MB. Reduza-o antes de compartilhar.');
  const fileBase64=await blobToBase64(record.blob);
  return sharedTreatmentRequest('/api/tratativas-evidencia',{
    action:'save',id:record.id,treatmentId:record.treatmentId,cycle:record.cycle,
    kind:record.kind,signatureType:record.signatureType||null,name:record.name,
    type:record.type,size:record.size,createdAt:record.createdAt,fileBase64
  },{promptPin:true});
}
async function listSharedTreatmentFiles(treatmentId,cycle){
  const query=new URLSearchParams({treatmentId,cycle:String(cycle)});
  const response=await fetch(`/api/tratativas-evidencia?${query}`,{cache:'no-store',headers:{Accept:'application/json'}});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw new Error(data.error||`Falha ao listar arquivos compartilhados (${response.status}).`);
  return data.items||[];
}
async function mergedTreatmentFiles(treatmentId,cycle){
  const localItems=await dbList(treatmentId,cycle);
  let remoteItems=[];
  try{remoteItems=await listSharedTreatmentFiles(treatmentId,cycle)}catch(error){console.warn('TREATMENT_FILES_READ_FAILED',error)}
  const merged=new Map(remoteItems.map(item=>[item.id,{...item,shared:true}]));
  localItems.forEach(item=>merged.set(item.id,{...merged.get(item.id),...item,local:true}));
  return [...merged.values()];
}

async function addEvidenceFile(file){
  const row=modalRow();if(!row||!file)return;const c=state.treatmentCycle,id=crypto.randomUUID();
  const record={id,treatmentId:row.id,cycle:c,kind:'evidence',name:file.name,type:file.type||'application/octet-stream',size:file.size,createdAt:nowISO(),blob:file};
  await dbPut(record);
  const r=progressFor(row.id)[`recycle${c}`];r.evidenceCount=(Number(r.evidenceCount)||0)+1;addTreatmentHistory(row.id,`Evidência anexada — ${c}ª reciclagem`,file.name);saveTreatmentProgress();await refreshEvidenceList();renderRecycleChecklist();
  try{
    await saveSharedTreatmentFile(record);
    await syncTreatmentState(row.id,{promptPin:false});
    await refreshEvidenceList();
  }catch(error){
    alert(`A evidência foi preservada neste navegador, mas ainda não foi compartilhada:\n${error.message}`);
  }
}
async function refreshEvidenceList(){
  const row=modalRow();if(!row||state.treatmentMode!=='recycle')return;
  const allItems=await mergedTreatmentFiles(row.id,state.treatmentCycle);
  const items=allItems.filter(x=>x.kind==='evidence').sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
  $('evidenceBadge').textContent=items.length;const r=progressFor(row.id)[`recycle${state.treatmentCycle}`];r.evidenceCount=items.length;
  allItems.filter(x=>x.kind==='signature').forEach(x=>{
    if(x.signatureType)r.signatures[x.signatureType]=true;
  });
  saveTreatmentProgress();
  $('evidenceList').innerHTML=items.map(x=>`<div class="evidence-item"><div><strong>${escapeHtml(x.name)}</strong><small>${escapeHtml(x.type||'arquivo')} • ${Math.max(1,Math.round((x.size||0)/1024))} KB • ${brDate(x.createdAt)}${x.shared?' • compartilhado':' • somente neste navegador'}</small></div><div class="evidence-item-actions"><button onclick="viewTreatmentFile('${x.id}')">Visualizar</button><button onclick="deleteTreatmentFile('${x.id}')">Excluir</button></div></div>`).join('')||'<div class="empty">Nenhuma evidência anexada neste ciclo.</div>';
}
window.viewTreatmentFile=async id=>{
  let x=await dbGet(id);
  if(!x?.blob){
    const query=new URLSearchParams({id,includeFile:'1'}),response=await fetch(`/api/tratativas-evidencia?${query}`,{cache:'no-store'});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok)return alert(data.error||'Não foi possível abrir o arquivo.');
    x=data.item;x.blob=base64ToBlob(x.fileBase64,x.type);
    await dbPut({...x,blob:x.blob,fileBase64:undefined});
  }
  const url=URL.createObjectURL(x.blob);window.open(url,'_blank');setTimeout(()=>URL.revokeObjectURL(url),60000);
};
window.deleteTreatmentFile=async id=>{
  if(!confirm('Excluir este arquivo para todos os usuários?'))return;
  try{
    const mode=state.treatmentMode;
    await sharedTreatmentRequest('/api/tratativas-evidencia',{action:'delete',id},{promptPin:true});
    await dbDelete(id);
    const row=modalRow();
    if(mode==='dialogue')await refreshDialogueEvidenceStatus();
    else{await refreshEvidenceList();renderRecycleChecklist()}
    if(row){addTreatmentHistory(row.id,'Evidência removida',id);await syncTreatmentState(row.id,{promptPin:false})}
  }catch(error){alert(`O arquivo não foi excluído:\n${error.message}`)}
};

let sigCtx=null,sigDrawing=false,sigDirty=false;
function prepareSignatureCanvas(){
  const canvas=$('signatureCanvas');if(!canvas)return;sigCtx=canvas.getContext('2d');sigCtx.lineWidth=3;sigCtx.lineCap='round';sigCtx.strokeStyle='#0b1f35';clearSignature();
}
function canvasPoint(ev){const c=$('signatureCanvas'),r=c.getBoundingClientRect(),p=ev.touches?.[0]||ev;return {x:(p.clientX-r.left)*c.width/r.width,y:(p.clientY-r.top)*c.height/r.height}}
function sigStart(ev){ev.preventDefault();sigDrawing=true;sigDirty=true;const p=canvasPoint(ev);sigCtx.beginPath();sigCtx.moveTo(p.x,p.y)}
function sigMove(ev){if(!sigDrawing)return;ev.preventDefault();const p=canvasPoint(ev);sigCtx.lineTo(p.x,p.y);sigCtx.stroke()}
function sigEnd(){sigDrawing=false}
function clearSignature(){const c=$('signatureCanvas');if(!c||!sigCtx)return;sigCtx.clearRect(0,0,c.width,c.height);sigDirty=false}
async function saveSignature(){
  const row=modalRow();if(!row||!sigDirty)return alert('Faça a assinatura no campo antes de salvar.');const c=state.treatmentCycle,type=$('signatureType').value,canvas=$('signatureCanvas');
  const blob=await new Promise(res=>canvas.toBlob(res,'image/png'));const id=`sig-${row.id}-${c}-${type}`,record={id,treatmentId:row.id,cycle:c,kind:'signature',signatureType:type,name:`assinatura_${type}.png`,type:'image/png',size:blob.size,createdAt:nowISO(),blob};await dbPut(record);
  const r=progressFor(row.id)[`recycle${c}`];r.signatures=r.signatures||{};r.signatures[type]=true;r.signatures[`${type}At`]=nowISO();addTreatmentHistory(row.id,`Assinatura registrada — ${type}`,`${c}ª reciclagem`);saveTreatmentProgress();clearSignature();refreshSignatureStatus();renderRecycleChecklist();
  try{
    await saveSharedTreatmentFile(record);
    await syncTreatmentState(row.id,{promptPin:false});
  }catch(error){
    alert(`A assinatura foi preservada neste navegador, mas ainda não foi compartilhada:\n${error.message}`);
  }
}
function refreshSignatureStatus(){
  const row=modalRow();if(!row)return;const r=progressFor(row.id)[`recycle${state.treatmentCycle}`],s=r.signatures||{};
  $('sigStatusColab').textContent=`Colaborador: ${s.colaborador?'assinado':'pendente'}`;$('sigStatusColab').classList.toggle('signed',!!s.colaborador);$('sigStatusResp').textContent=`Responsável: ${s.responsavel?'assinado':'pendente'}`;$('sigStatusResp').classList.toggle('signed',!!s.responsavel);
}
function renderTreatmentHistory(){
  const row=modalRow();if(!row)return;const hist=progressFor(row.id).history||[];$('treatmentHistory').innerHTML=hist.map(x=>`<div class="history-item"><strong>${escapeHtml(x.title)}</strong><span>${brDate(x.at)}</span><p>${escapeHtml(x.detail||'')}</p></div>`).join('')||'<div class="empty">Ainda não há histórico registrado.</div>';
}

function treatmentTimelineDetails(id){
  const p=progressFor(id);
  const events=[];
  [1,2,3].forEach(c=>{
    const d=p[`dialogue${c}`]||{};
    if(d.done||d.date||d.notes||d.responsible){
      events.push({
        type:'Diálogo',cycle:c,date:d.date||d.updatedAt||'',at:d.updatedAt||d.date||'',responsible:d.responsible||'—',
        title:`${c}º Diálogo de Performance`,detail:d.notes||'',email:d.instructorEmail||''
      });
    }
    const r=p[`recycle${c}`]||{};
    if(r.done||r.infoSaved||r.date||r.topic||r.orientation||r.responsible){
      const detail=[r.topic&&`Tema: ${r.topic}`,r.cause&&`Causa: ${r.cause}`,r.orientation&&`Orientação: ${r.orientation}`,r.notes&&`Obs.: ${r.notes}`].filter(Boolean).join(' • ');
      events.push({
        type:'Reciclagem',cycle:c,date:r.date||r.completedAt||r.updatedAt||'',at:r.completedAt||r.updatedAt||r.date||'',responsible:r.responsible||'—',
        title:`${c}ª Reciclagem${r.done?' concluída':r.infoSaved?' em andamento':''}`,detail,email:r.instructorEmail||'',evidenceCount:Number(r.evidenceCount)||0,
        signedColab:!!r.signatures?.colaborador,signedResp:!!r.signatures?.responsavel
      });
    }
  });
  return events.sort((a,b)=>String(b.at||b.date).localeCompare(String(a.at||a.date)));
}

function historyStatusFor(id){
  const p=progressFor(id);
  const c=p.requiredCycle||1;
  if(cycleComplete(p,c))return 'Em monitoramento';
  if(p[`dialogue${c}`]?.done)return `Pendente ${c}ª reciclagem`;
  return `Pendente ${c}º diálogo`;
}

function globalHistoryRows(){
  const sourceIds=new Set(state.treatmentSource.map(x=>x.id));
  const ids=new Set([...Object.keys(state.treatmentArchive||{}),...Object.keys(state.treatmentProgress||{}),...sourceIds]);
  const q=String($('historyGlobalSearch')?.value||'').trim().toLowerCase();
  return [...ids].map(id=>{
    const meta=archiveRowFor(id)||{id,colaborador:id};
    const p=progressFor(id);
    const events=treatmentTimelineDetails(id);
    const lastEvent=events[0]||p.history?.[0]||null;
    return {
      id,
      ...meta,
      turno:normalizeTurno(meta.turno||''),
      ciclo:p.requiredCycle||1,
      dialogos:[1,2,3].filter(c=>!!p[`dialogue${c}`]?.done).length,
      reciclagens:[1,2,3].filter(c=>!!p[`recycle${c}`]?.done).length,
      status:historyStatusFor(id),
      lastTreatment:lastEvent?.at||lastEvent?.date||'',
      lastTreatmentTitle:lastEvent?.title||'Sem tratativa registrada',
      hasTreatment:events.length>0 || (p.history||[]).length>0
    };
  }).filter(x=>!q||`${x.colaborador} ${x.turno} ${x.setor} ${x.lider} ${x.operacao} ${x.status}`.toLowerCase().includes(q))
    .sort((a,b)=>String(b.lastTreatment||b.lastSeen||'').localeCompare(String(a.lastTreatment||a.lastSeen||''))||String(a.colaborador).localeCompare(String(b.colaborador),'pt-BR'));
}

function renderGlobalTreatmentHistory(){
  const body=$('globalHistoryBody');if(!body)return;
  const rows=globalHistoryRows();
  $('globalHistoryCount').textContent=`${rows.length} colaborador(es) registrados no histórico`;
  body.innerHTML=rows.map((x,i)=>`<tr>
    <td>${i+1}</td>
    <td><strong>${escapeHtml(x.colaborador||x.id)}</strong><div class="cell-sub">${escapeHtml(x.operacao||'NA')} • ${escapeHtml(x.tipo_hc||'—')}</div></td>
    <td><span class="tag tag-good">${escapeHtml(x.turno||'—')}</span></td>
    <td>${escapeHtml(x.setor||'—')}</td>
    <td>${escapeHtml(x.lider||'—')}</td>
    <td>${escapeHtml((x.periods||[]).join(', ')||'—')}</td>
    <td>${fmtPct(Number(x.latestIndicador)||0)}</td>
    <td>${fmtInt.format(Number(x.latestMissScan)||0)}</td>
    <td>${x.dialogos}</td>
    <td>${x.reciclagens}</td>
    <td>${x.ciclo}</td>
    <td>${escapeHtml(x.status)}</td>
    <td>${x.lastTreatment?escapeHtml(brDate(x.lastTreatment)):escapeHtml(x.lastTreatmentTitle)}</td>
    <td><button class="mini-action" onclick="openOffenderHistory('${x.id}')">Ver histórico</button>${recurrenceSummaryHtml(x.id)}${historyTreatmentActionsHtml(x.id)}</td>
  </tr>`).join('')||'<tr><td colspan="14" class="empty">Nenhum colaborador encontrado no histórico.</td></tr>';
}

window.openGlobalTreatmentHistory=()=>{
  renderGlobalTreatmentHistory();
  const m=$('globalHistoryModal');m.classList.add('open');m.setAttribute('aria-hidden','false');document.body.style.overflow='hidden';
};
function closeGlobalTreatmentHistory(){
  const m=$('globalHistoryModal');if(!m)return;m.classList.remove('open');m.setAttribute('aria-hidden','true');document.body.style.overflow='';
}
window.openOffenderHistory=id=>{
  const meta=archiveRowFor(id)||{id,colaborador:id,turno:'—',setor:'—',lider:'—',operacao:'—'};
  const p=progressFor(id);
  const events=treatmentTimelineDetails(id);
  $('offenderHistoryTitle').textContent=meta.colaborador||id;
  $('offenderHistoryMeta').textContent=`${normalizeTurno(meta.turno||'—')} • ${meta.setor||'—'} • Líder: ${meta.lider||'—'} • Ciclo atual: ${p.requiredCycle||1}`;
  const indicatorHistory=(meta.indicators||[]).slice().reverse().map(x=>`<div class="history-item"><strong>Ofensor ${escapeHtml(x.periodo||'período registrado')}</strong><span>${brDate(x.at)}</span><p>Indicador ${fmtPct(Number(x.indicador)||0)} • ${fmtInt.format(Number(x.miss_scan)||0)} Miss Scan</p></div>`).join('');
  const actions=events.map(x=>`<div class="history-item"><strong>${escapeHtml(x.title)}</strong><span>${escapeHtml(x.date?brDate(x.date):brDate(x.at))}</span><p><b>Responsável:</b> ${escapeHtml(x.responsible||'—')}${x.email?` • ${escapeHtml(x.email)}`:''}<br>${escapeHtml(x.detail||'')}${x.type==='Reciclagem'?`<br>Evidências: ${x.evidenceCount||0} • Assinaturas: colaborador ${x.signedColab?'✓':'✕'} / responsável ${x.signedResp?'✓':'✕'}`:''}</p></div>`).join('');
  const audit=(p.history||[]).map(x=>`<div class="history-item"><strong>${escapeHtml(x.title)}</strong><span>${brDate(x.at)}</span><p>${escapeHtml(x.detail||'')}</p></div>`).join('');
  $('offenderHistoryContent').innerHTML=`
    <div class="history-detail-section"><h3>Tratativas realizadas</h3>${actions||'<div class="empty">Nenhuma tratativa realizada até o momento.</div>'}</div>
    <div class="history-detail-section"><h3>Ocorrências como ofensor</h3>${indicatorHistory||'<div class="empty">Sem snapshot histórico disponível.</div>'}</div>
    <div class="history-detail-section"><h3>Log completo</h3>${audit||'<div class="empty">Sem eventos adicionais.</div>'}</div>`;
  const m=$('offenderHistoryModal');m.classList.add('open');m.setAttribute('aria-hidden','false');document.body.style.overflow='hidden';
};
function closeOffenderHistory(){
  const m=$('offenderHistoryModal');if(!m)return;m.classList.remove('open');m.setAttribute('aria-hidden','true');document.body.style.overflow='';
}

function parseTreatmentCSV(text){
  const first=(text.split(/\r?\n/)[0]||'');const delimiter=(first.match(/;/g)||[]).length>(first.match(/,/g)||[]).length?';':',';
  const rows=[];let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i],n=text[i+1];if(quoted){if(c==='"'&&n==='"'){field+='"';i++}else if(c==='"')quoted=false;else field+=c}else{if(c==='"')quoted=true;else if(c===delimiter){row.push(field);field=''}else if(c==='\n'){row.push(field.replace(/\r$/,''));rows.push(row);row=[];field=''}else field+=c}}
  if(field||row.length){row.push(field);rows.push(row)}
  const clean=rows.filter(r=>r.some(x=>String(x).trim()));const headers=(clean.shift()||[]).map(x=>x.trim());return clean.map(r=>Object.fromEntries(headers.map((h,i)=>[h,(r[i]??'').trim()])));
}

function exportTreatmentList(){exportCSV(state.treatmentFiltered.map(x=>{const p=progressFor(x.id),st=treatmentStatus(x);return {colaborador:x.colaborador,indicador_pct:x.indicador,miss_scan:x.miss_scan,turno:x.turno,setor:x.setor,tipo_hc:x.tipo_hc,ciclo:p.requiredCycle,status:st.text,periodo:x.periodo,fonte:x.fonte_indicador}}),'tratativas_colaboradores.csv')}
function generateTreatmentReport(){
  const rows=state.treatmentFiltered;if(!rows.length)return alert('Não há colaboradores para o relatório.');const body=rows.map((x,i)=>{const p=progressFor(x.id),st=treatmentStatus(x);return `<tr><td>${i+1}</td><td>${escapeHtml(x.colaborador)}</td><td>${fmtPct(x.indicador)}</td><td>${x.miss_scan}</td><td>${escapeHtml(x.turno)}</td><td>${escapeHtml(x.setor)}</td><td>${p.requiredCycle}</td><td>${escapeHtml(st.text)}</td></tr>`}).join('');const w=window.open('','_blank');w.document.write(`<!doctype html><html><head><title>Relatório de Tratativas</title><style>body{font-family:Arial;padding:30px;color:#10233f}h1{margin-bottom:4px}p{color:#667}table{width:100%;border-collapse:collapse;margin-top:20px}th{background:#184a86;color:white}th,td{padding:9px;border:1px solid #ddd;text-align:left}</style></head><body><h1>Relatório de Tratativas Mis-Scan</h1><p>Meta de corte: ${fmtPct(state.treatmentThreshold)} • Gerado em ${new Date().toLocaleString('pt-BR')}</p><table><thead><tr><th>#</th><th>Colaborador</th><th>Indicador</th><th>Miss Scan</th><th>Turno</th><th>Setor</th><th>Ciclo</th><th>Status</th></tr></thead><tbody>${body}</tbody></table><script>window.onload=()=>window.print()<\/script></body></html>`);w.document.close();
}
function openFirstPendingEvidence(){
  const row=state.treatmentFiltered.find(x=>{const p=progressFor(x.id),c=p.requiredCycle;return p[`dialogue${c}`]?.done&&!p[`recycle${c}`]?.done})||state.treatmentFiltered[0];if(!row)return alert('Nenhum colaborador em tratativa.');const p=progressFor(row.id),c=p.requiredCycle;if(!p[`dialogue${c}`]?.done)return openDialogue(row.id,c);openRecycle(row.id,c);
}

const TARGET_MISSCAN = 0.88;

function rateBlock(turno){
  if(turno==='T4') return 'T2';
  if(turno==='T5') return 'T3';
  return turno;
}

function updateRateWindowButtons(){
  document.querySelectorAll('.rate-window-btn').forEach(b=>{
    b.classList.toggle('active',Number(b.dataset.days)===Number(state.rateWindowDays));
  });
}

function loadCalendarPreferences(){
  state.rateWindowDays=Number(localStorage.getItem('misscanRateWindowV65')||14);
  if(![7,14,30].includes(state.rateWindowDays)) state.rateWindowDays=14;
  updateRateWindowButtons();
}

function saveCalendarPreferences(){
  localStorage.setItem('misscanRateWindowV65',String(state.rateWindowDays||14));
}

function riskForRate(rate,target=TARGET_MISSCAN){
  if(!Number.isFinite(rate)) return {key:'na',label:'Sem cálculo',cls:'tag-na'};
  if(rate<=target) return {key:'good',label:'Dentro da meta',cls:'tag-good'};
  return {key:'bad',label:'Acima da meta',cls:'tag-bad'};
}

function renderCalendarSourceStatus(mode='ok',message='',detail=''){
  const dot=$('calendarLiveDot');
  if(dot){
    dot.classList.remove('loading','error');
    if(mode==='loading')dot.classList.add('loading');
    if(mode==='error')dot.classList.add('error');
  }
  if($('calendarSource'))$('calendarSource').textContent=message||'GEROT automática';
  if($('calendarUpdated'))$('calendarUpdated').textContent=detail||'db_volume_overall + db_volume_forecast';
}

function renderAutoRates(){
  ['T1','T2','T3'].forEach(t=>{
    const r=state.autoRates?.[t];
    const rateEl=$(`autoRate${t}`),detail=$(`autoRate${t}Detail`);
    if(rateEl) rateEl.textContent=r&&Number.isFinite(r.rate)?fmtPct(r.rate):'—';
    if(detail){
      detail.textContent=r
        ?`${fmtInt.format(r.misscan||0)} Misscan ÷ ${fmtInt.format(Math.round(r.volumeReal||0))} SOC_Packed`
        :'Aguardando histórico';
    }
  });

  const g=state.autoRateMeta?.general;
  if($('autoRateGeneral')) $('autoRateGeneral').textContent=g&&Number.isFinite(g.rate)?fmtPct(g.rate):'—';
  if($('autoRateGeneralDetail')){
    $('autoRateGeneralDetail').textContent=g
      ?`${fmtInt.format(g.misscan||0)} Misscan ÷ ${fmtInt.format(Math.round(g.volumeReal||0))} SOC_Packed INTER-SOC`
      :'Aguardando histórico';
  }

  if($('autoRateMeta')){
    const m=state.autoRateMeta||{};
    const pending=Number(m.general?.pendingMisscanNoProcessed||0);
    $('autoRateMeta').textContent=m.periodLabel
      ?`Base ${m.days} dias • ${m.periodLabel} • Oficial MG4 ÷ SOC_Packed INTER-SOC • ${m.coverage?.matchedDays??0}/${m.days} dias conferidos${pending?` • ${fmtInt.format(pending)} Misscan sem volume do dia`:''}`
      :'Fonte: Matinal/LM + GEROT db_volume_forecast • INTER-SOC • Total (F)';
  }

  updateRateWindowButtons();
  renderCalendarHistory();
  renderCalendarWeeks();
}

async function loadAutoRates({silent=true,fresh=false}={}){
  try{
    const {data}=await fetchJsonResilientV68(
      `/api/taxas?days=${encodeURIComponent(state.rateWindowDays)}${fresh?'&fresh=1':''}`,
      {cache:'no-store'},
      3
    );
    state.autoRates=data.rates||null;
    state.autoRateMeta={
      days:data.days,
      start:data.start,
      end:data.end,
      periodLabel:data.periodLabel,
      target:Number(data.target??TARGET_MISSCAN),
      source:data.source||'GEROT - MG4',
      coverage:data.coverage||{},
      projectionBasis:data.projectionBasis||{},
      scopeNote:data.scopeNote||'',
      general:data.general||null,
      daily:data.daily||[],
      weekly:data.weekly||[],
      productionMeta:data.productionMeta||{},
      mapping:data.mapping||{}
    };
    renderAutoRates();
    renderForecastTable();
    renderProjection();
    return true;
  }catch(err){
    console.error('Taxa automática V6.5',err);
    {
      state.autoRateMeta=null;
      state.autoRates=null;
      renderAutoRates();
      renderForecastTable();
      renderProjection();
    }
    if(!silent)alert(`Falha ao carregar taxa real automática:
${err.message}`);
    return false;
  }
}

function calcForecastDay(x){
  const baseRate=state.autoRateMeta?.general?.rate;
  const volume=Number(x?.volume||x?.total||0);
  const projectedMiss=Number.isFinite(baseRate)?volume*baseRate/100:NaN;
  const allowedMiss=Math.floor(volume*TARGET_MISSCAN/100+1e-9);
  const gap=Number.isFinite(projectedMiss)?projectedMiss-allowedMiss:NaN;
  return {...x,volume,baseRate,projectedMiss,allowedMiss,gap};
}

function renderCalendarHistory(){
  if(!$('calendarHistoryBody'))return;
  const rows=[...(state.autoRateMeta?.daily||[])].reverse();
  $('calendarHistoryBody').innerHTML=rows.map(d=>{
    const risk=riskForRate(d.rate,TARGET_MISSCAN);
    const t1=d.blocks?.T1?.volumeReal;
    const t2=d.blocks?.T2?.volumeReal;
    const t3=d.blocks?.T3?.volumeReal;
    return `<tr>
      <td><strong>${escapeHtml(String(d.date||'').split('-').reverse().join('/'))}</strong></td>
      <td>${escapeHtml(d.week||'—')}</td>
      <td>${Number.isFinite(d.misscan)?fmtInt.format(d.misscan):'—'}</td>
      <td>${Number.isFinite(d.volumeReal)?fmtInt.format(Math.round(d.volumeReal)):'—'}</td>
      <td><strong>${fmtPct(d.rate)}</strong></td>
      <td>${Number.isFinite(t1)?fmtInt.format(Math.round(t1)):'—'}</td>
      <td>${Number.isFinite(t2)?fmtInt.format(Math.round(t2)):'—'}</td>
      <td>${Number.isFinite(t3)?fmtInt.format(Math.round(t3)):'—'}</td>
      <td>${Number.isFinite(d.forecastVolume)?fmtInt.format(d.forecastVolume):'—'}</td>
      <td>${Number.isFinite(d.forecastGap)?`${d.forecastGap>0?'+':''}${fmtInt.format(d.forecastGap)}`:'—'}</td>
      <td><span class="tag ${risk.cls}">${d.eligible?risk.label:escapeHtml(d.coverageStatus||'Sem dados compatíveis')}</span></td>
    </tr>`;
  }).join('')||'<tr><td colspan="11" class="empty">Ainda não há casamento diário entre ocorrências e volume realizado.</td></tr>';
}

function renderCalendarWeeks(){
  if(!$('calendarWeekBody'))return;
  const rows=[...(state.autoRateMeta?.weekly||[])].reverse();
  $('calendarWeekBody').innerHTML=rows.map(w=>{
    const risk=riskForRate(w.rate,TARGET_MISSCAN);
    return `<tr>
      <td><strong>${escapeHtml(w.week||'—')}</strong></td>
      <td>${fmtInt.format(Number(w.misscan||0))}</td>
      <td>${fmtInt.format(Math.round(Number(w.volumeReal||0)))}</td>
      <td><span class="tag ${risk.cls}">${fmtPct(w.rate)}</span></td>
      <td>${fmtPct(TARGET_MISSCAN)}</td><td>${w.days||0} conferido(s) • ${w.excludedDays||0} excluído(s)</td>
    </tr>`;
  }).join('')||'<tr><td colspan="6" class="empty">Sem semanas consolidadas.</td></tr>';
}

function renderForecastTable(){
  if(!$('forecastBody'))return;
  const rows=(state.forecastAuto||[]).map(calcForecastDay);
  $('forecastBody').innerHTML=rows.map(x=>{
    const risk=riskForRate(x.baseRate,TARGET_MISSCAN);
    const gapText=Number.isFinite(x.gap)
      ?`${x.gap>=0?'+':''}${fmtInt.format(Math.round(x.gap))}`
      :'—';
    return `<tr>
      <td><strong>${escapeHtml(String(x.date||'').split('-').reverse().join('/'))}</strong></td>
      <td>${escapeHtml(x.week||'—')}</td>
      <td>${fmtInt.format(Math.round(x.volume||0))}</td>
      <td><strong>${fmtPct(x.baseRate)}</strong></td>
      <td>${Number.isFinite(x.projectedMiss)?fmtInt.format(Math.round(x.projectedMiss)):'—'}</td>
      <td>${fmtInt.format(Math.round(x.allowedMiss||0))}</td>
      <td><strong class="${Number.isFinite(x.gap)?(x.gap>0?'gap-positive':'gap-negative'):''}">${gapText}</strong></td>
      <td><span class="tag ${risk.cls}">${Number.isFinite(x.baseRate)?`Cenário: ${risk.label.toLowerCase()}`:'Sem base histórica'}</span></td>
    </tr>`;
  }).join('')||'<tr><td colspan="8" class="empty">Nenhum Forecast futuro disponível na GEROT.</td></tr>';
}

function renderProjection(){
  const rows=(state.forecastAuto||[]).map(calcForecastDay);
  const historicalRate=state.autoRateMeta?.general?.rate;
  const futureVolume=rows.reduce((sum,x)=>sum+Number(x.volume||0),0);
  const projected=rows.reduce((sum,x)=>sum+(Number.isFinite(x.projectedMiss)?x.projectedMiss:0),0);
  const allowed=rows.reduce((sum,x)=>sum+Number(x.allowedMiss||0),0);
  const gap=rows.length&&Number.isFinite(historicalRate)?projected-allowed:NaN;
  const riskDays=Number.isFinite(historicalRate)?(historicalRate>TARGET_MISSCAN?rows.length:0):null;

  if($('calTarget'))$('calTarget').textContent=fmtPct(TARGET_MISSCAN);
  if($('calHistoricalRate'))$('calHistoricalRate').textContent=fmtPct(historicalRate);
  if($('calFutureVolume'))$('calFutureVolume').textContent=fmtInt.format(Math.round(futureVolume));
  if($('calProjectedMiss'))$('calProjectedMiss').textContent=rows.length&&Number.isFinite(historicalRate)?fmtInt.format(Math.round(projected)):'—';
  if($('calAllowedMiss'))$('calAllowedMiss').textContent=rows.length?fmtInt.format(Math.round(allowed)):'—';
  if($('calGap')){
    $('calGap').textContent=Number.isFinite(gap)?`${gap>=0?'+':''}${fmtInt.format(Math.round(gap))}`:'—';
    $('calGap').classList.toggle('gap-positive',Number.isFinite(gap)&&gap>0);
    $('calGap').classList.toggle('gap-negative',Number.isFinite(gap)&&gap<=0);
  }
  if($('calGapDetail'))$('calGapDetail').textContent=Number.isFinite(gap)?(gap>0?'Misscans acima do limite':'folga vs limite'):'aguardando histórico';
  if($('calRiskDays'))$('calRiskDays').textContent=riskDays===null||!rows.length?'—':`${fmtInt.format(riskDays)} / ${rows.length}`;

  if($('calendarSummaryText')){
    const hist=state.autoRateMeta?.periodLabel||'histórico ainda indisponível';
    const future=state.calendarMeta?.periodStart&&state.calendarMeta?.periodEnd
      ?`${state.calendarMeta.periodStart.split('-').reverse().join('/')} a ${state.calendarMeta.periodEnd.split('-').reverse().join('/')}`
      :'forecast futuro';
    $('calendarSummaryText').textContent=`Histórico ${hist} • ${state.autoRateMeta?.coverage?.matchedDays??0}/${state.autoRateMeta?.days??0} dias conferidos • Forecast ${future} • Cenário por referência histórica, não previsão estatística • Meta ${fmtPct(TARGET_MISSCAN)}`;
  }
}

async function loadCalendarizationAuto({silent=true,fresh=false}={}){
  renderCalendarSourceStatus('loading','Atualizando GEROT...','Lendo Forecast Total diário');
  try{
    const {data}=await fetchJsonResilientV68(
      `/api/calendarizacao?days=21${fresh?'&fresh=1':''}`,
      {cache:'no-store'},
      3
    );
    state.forecastAuto=data.rows||[];
    state.calendarMeta=data.meta||{};
    const updated=state.calendarMeta.receivedAt?new Date(state.calendarMeta.receivedAt).toLocaleString('pt-BR'):'—';
    renderCalendarSourceStatus(
      'ok',
      `${state.forecastAuto.length} dia(s) planejado(s) • GEROT`,
      `db_volume_forecast • INTER-SOC • Total (F) • atualizado ${updated}`
    );
    renderForecastTable();
    renderProjection();
    return true;
  }catch(err){
    console.error('Calendarização V6.5',err);
    renderCalendarSourceStatus(
      'error',
      state.forecastAuto.length?'Último forecast mantido':'GEROT indisponível',
      err.message
    );
    if(!state.forecastAuto.length){
      renderForecastTable();
      renderProjection();
    }
    if(!silent)alert(`Falha na Calendarização V6.5:
${err.message}`);
    return false;
  }
}

async function refreshCalendarizationV65({silent=true,fresh=false}={}){
  const [calendar,rates]=await Promise.all([
    loadCalendarizationAuto({silent,fresh}),
    loadAutoRates({silent,fresh})
  ]);
  return calendar===true&&rates===true;
}

// ================= MATRIZ DE EVOLUÇÃO AUTOMÁTICA V6.15 =================
function evolutionIsAboveTarget(metric){
  const share=Number(metric?.share);
  const target=Number(state.evolutionTarget)||0.88;
  return Number.isFinite(share)&&share>target;
}

function evolutionHasHistoricalOffense(row){
  return state.evolutionWeeks.some(({week})=>evolutionIsAboveTarget(row.weeks?.[week]));
}

const EVOLUTION_CACHE_STORAGE='misscanEvolutionSnapshotV616';

function restoreEvolutionSnapshot(){
  try{
    const snapshot=JSON.parse(localStorage.getItem(EVOLUTION_CACHE_STORAGE)||'null');
    if(!Array.isArray(snapshot?.rows)||!Array.isArray(snapshot?.weeks)||!snapshot.weeks.length)return false;
    state.evolution=snapshot.rows;
    state.evolutionWeeks=snapshot.weeks;
    state.evolutionMeta=snapshot.meta||{};
    state.evolutionTarget=Number.isFinite(Number(snapshot.target))?Number(snapshot.target):0.88;
    return true;
  }catch{return false}
}

function persistEvolutionSnapshot(){
  try{
    localStorage.setItem(EVOLUTION_CACHE_STORAGE,JSON.stringify({
      rows:state.evolution,
      weeks:state.evolutionWeeks,
      meta:state.evolutionMeta,
      target:state.evolutionTarget,
      savedAt:new Date().toISOString()
    }));
  }catch{}
}

function evolutionMetrics(row){
  const comparable=state.evolutionWeeks.slice(-6).map(w=>w.week);
  const metrics=comparable.map(week=>row.weeks?.[week]);
  const qualified=metrics.map(metric=>evolutionIsAboveTarget(metric));
  const rates=metrics.map((metric,index)=>qualified[index]?Number(metric?.share)||0:0);
  const missScans=metrics.map((metric,index)=>qualified[index]?Number(metric?.missScan)||0:0);
  const presence=qualified.filter(Boolean).length;
  const total=missScans.reduce((sum,value)=>sum+value,0);
  const peak=Math.max(0,...missScans);
  const previous=rates.slice(0,3).reduce((sum,value)=>sum+value,0);
  const recent=rates.slice(3).reduce((sum,value)=>sum+value,0);
  const trend=presence<2?'—':recent>previous*1.1?'Piora aparente':recent<previous*.9?'Melhora aparente':'Estável';
  const status=presence>=5?'Crônico':presence>=3?'Recorrente':presence===2?'Intermitente':presence===1?'Pontual':'Sem classificação';
  return {presence,total,peak,trend,status};
}

function evolutionOperation(row){
  let esteira=0,expedicao=0;
  Object.values(row.weeks||{}).forEach(metric=>{
    esteira+=Number(metric?.esteira)||0;
    expedicao+=Number(metric?.expedicao)||0;
  });
  return expedicao>=esteira?'EXPEDIÇÃO':'ESTEIRA';
}

function evolutionTreatment(row){
  const id=treatmentKey(row.colaborador||row.key);
  const progress=state.treatmentProgress?.[id];
  if(progress){
    const cycle=Math.min(3,Math.max(1,Number(progress.requiredCycle)||1));
    if(!progress[`dialogue${cycle}`]?.done)return `${cycle}º Diálogo pendente`;
    if(!progress[`recycle${cycle}`]?.done)return `${cycle}ª Reciclagem pendente`;
    return 'Em monitoramento';
  }
  const latest=state.evolutionWeeks.at(-1)?.week;
  const share=Number(row.weeks?.[latest]?.share);
  return Number.isFinite(share)&&share>state.evolutionTarget
    ?'1º Diálogo pendente'
    :'Acompanhar evolução';
}

function evolutionTone(value=''){
  if(/Piora|Crônico/i.test(value))return 'evolution-danger';
  if(/Melhora|monitoramento/i.test(value))return 'evolution-good';
  if(/Recorrente|Intermitente|pendente/i.test(value))return 'evolution-warning';
  return 'evolution-neutral';
}

function renderEvolutionTurnFilter(){
  const select=$('evolutionTurno');
  if(!select)return;
  const selected=select.value;
  const turns=[...new Set(['T1','T2','T3',...state.evolution.map(row=>normalizeTurno(row.turno)),...(selected?[selected]:[])])].sort((a,b)=>a.localeCompare(b,'pt-BR'));
  const labels={T2:'T2 (inclui T4)',T3:'T3 (inclui T5)'};
  const options='<option value="">Todos</option>'+turns.map(turn=>`<option value="${escapeHtml(turn)}">${escapeHtml(labels[turn]||turn)}</option>`).join('');
  if(select.innerHTML!==options)select.innerHTML=options;
  select.value=selected;
}

function filteredEvolution(){
  const scope=$('evolutionScope')?.value||'ALL';
  const operation=$('evolutionOperation')?.value||'';
  const turno=$('evolutionTurno')?.value||'';
  const status=$('evolutionStatus')?.value||'';
  const trend=$('evolutionTrend')?.value||'';
  const treatment=$('evolutionTreatment')?.value||'';
  const search=String($('evolutionSearch')?.value||'').trim().toLowerCase();
  const latest=state.evolutionWeeks.at(-1)?.week;
  return state.evolution.map(row=>MisscanOfficialShare.weeklyRow(row,state.evolutionWeeks,{turn:turno,operation})).filter(row=>{
    const metrics=evolutionMetrics(row);
    const current=evolutionIsAboveTarget(row.weeks?.[latest]);
    const scopeOk=(scope==='ALL'&&evolutionHasHistoricalOffense(row))||(scope==='CURRENT'&&current)||(scope==='RECURRENT'&&['Crônico','Recorrente'].includes(metrics.status));
    const currentTreatment=evolutionTreatment(row);
    return employeeCohortMatches(row)&&scopeOk
      &&(!operation||Object.values(row.weeks||{}).some(metric=>metric.missScan>0))
      &&(!turno||normalizeTurno(row.turno)===turno)
      &&(!status||metrics.status===status)
      &&(!trend||metrics.trend===trend)
      &&(!treatment||currentTreatment===treatment)
      &&(!search||`${row.colaborador} ${row.opsid} ${row.lider} ${row.setor}`.toLowerCase().includes(search));
  }).sort((a,b)=>Number(b.weeks?.[latest]?.share||0)-Number(a.weeks?.[latest]?.share||0)||evolutionMetrics(b).total-evolutionMetrics(a).total||String(a.colaborador).localeCompare(String(b.colaborador),'pt-BR'));
}

function renderEvolution(){
  if(!$('evolutionBody')||!$('evolutionHead'))return;
  renderEvolutionTurnFilter();
  const weeks=state.evolutionWeeks;
  const latest=weeks.at(-1)?.week;
  const rows=filteredEvolution();
  if($('evolutionSourceNote'))$('evolutionSourceNote').textContent=`Share oficial por semana: BRs da pessoa ${$('evolutionOperation').value?'na operação selecionada ':''}÷ ${$('evolutionOperation').value?'total da operação selecionada no MG4':'total do MG4'}. Corte acima de ${fmtPct(state.evolutionTarget)}. Turno, liderança e busca não alteram a referência.`;
  const metrics=rows.map(row=>evolutionMetrics(row));
  const current=rows.filter(row=>evolutionIsAboveTarget(row.weeks?.[latest])).length;
  const chronic=metrics.filter(item=>item.status==='Crônico').length;
  const recurrent=metrics.filter(item=>item.status==='Recorrente').length;
  const worse=metrics.filter(item=>item.trend==='Piora aparente').length;

  $('evolutionTotal').textContent=fmtInt.format(rows.length);
  $('evolutionCurrent').textContent=fmtInt.format(current);
  $('evolutionCurrentWeek').textContent=latest||'—';
  $('evolutionChronic').textContent=fmtInt.format(chronic);
  $('evolutionRecurrent').textContent=fmtInt.format(recurrent);
  $('evolutionWorse').textContent=fmtInt.format(worse);
  $('evolutionCountLabel').textContent=weeks.length
    ?`${rows.length} ofensor(es) acima de ${fmtPct(state.evolutionTarget)} • ${weeks[0].week} a ${latest}`
    :'Aguardando dados semanais...';

  $('evolutionHead').innerHTML=`<tr><th>Colaborador</th><th>Operação</th>${weeks.map(w=>`<th>${escapeHtml(w.week)}</th>`).join('')}<th>Aparições</th><th>Tendência</th><th>Status</th><th>Tratativa atual</th></tr>`;
  $('evolutionBody').innerHTML=rows.map(row=>{
    const item=evolutionMetrics(row);
    const weekCells=weeks.map(week=>{
      const metric=row.weeks?.[week.week];
      return `<td class="evolution-week">${metric?`<strong>${fmtInt.format(metric.missScan)}</strong><span>${Number.isFinite(metric.share)?fmtPct(metric.share):'sem volume'}</span>`:'—'}</td>`;
    }).join('');
    const action=evolutionTreatment(row),displayOperation=$('evolutionOperation').value||evolutionOperation(row);
    return `<tr>
      <td><div class="evolution-name">${escapeHtml(row.colaborador)}</div><div class="evolution-sub">${escapeHtml(row.opsid||'Sem OpsID')} • ${escapeHtml(row.turno)} • ${escapeHtml(row.lider)}</div></td>
      <td><span class="evolution-pill ${displayOperation==='EXPEDIÇÃO'?'evolution-neutral':'evolution-warning'}">${escapeHtml(displayOperation)}</span></td>
      ${weekCells}
      <td><strong>${item.presence}</strong></td>
      <td><span class="evolution-pill ${evolutionTone(item.trend)}">${escapeHtml(item.trend)}</span></td>
      <td><span class="evolution-pill ${evolutionTone(item.status)}">${escapeHtml(item.status)}</span></td>
      <td><span class="evolution-pill evolution-action ${evolutionTone(action)}">${escapeHtml(action)}</span></td>
    </tr>`;
  }).join('')||`<tr><td colspan="${weeks.length+6}" class="empty">Nenhum colaborador encontrado nos filtros atuais.</td></tr>`;
}

async function refreshEvolution({silent=true,fresh=false}={}){
  if(state.evolutionRefreshing)return;
  state.evolutionRefreshing=true;
  const button=$('refreshEvolutionBtn');
  if(button)button.disabled=true;
  if($('evolutionUpdated'))$('evolutionUpdated').textContent='Atualizando histórico...';
  try{
    const timeoutSignal=typeof AbortSignal!=='undefined'&&typeof AbortSignal.timeout==='function'
      ?AbortSignal.timeout(45000)
      :undefined;
    const {data}=await fetchJsonResilientV68(
      `/api/evolucao?weeks=8${fresh?'&fresh=1':''}`,
      {cache:'no-store',headers:{Accept:'application/json'},signal:timeoutSignal},
      3
    );
    state.evolution=data.rows||[];
    state.evolutionWeeks=data.weeks||[];
    state.evolutionMeta=data.meta||{};
    state.evolutionTarget=Number.isFinite(Number(data.target))?Number(data.target):0.88;
    persistEvolutionSnapshot();
    const generated=state.evolutionMeta.generatedAt?new Date(state.evolutionMeta.generatedAt).toLocaleString('pt-BR'):'—';
    if($('evolutionUpdated'))$('evolutionUpdated').textContent=`Atualizado ${generated}`;
    if($('evolutionSourceNote'))$('evolutionSourceNote').textContent=`Indicador: ${state.evolutionMeta.shareSource||'BRs do colaborador ÷ total de Miss Scans da semana'}. Ofensor somente acima de ${fmtPct(state.evolutionTarget)}. Período ${state.evolutionMeta.periodStart||'—'} a ${state.evolutionMeta.periodEnd||'—'}.`;
    renderEvolution();
    return true;
  }catch(error){
    console.error('EVOLUCAO_V615_FRONTEND_ERROR',error);
    if($('evolutionUpdated'))$('evolutionUpdated').textContent=
      state.evolution.length?'Última matriz mantida':'Falha na atualização';
    if($('evolutionSourceNote'))$('evolutionSourceNote').textContent=
      state.evolution.length
        ?`Falha temporária; os últimos dados válidos continuam exibidos. ${error.message}`
        :`Não foi possível atualizar a matriz: ${error.message}`;
    renderEvolution();
    if(!silent)alert(`Falha ao atualizar a matriz:\n${error.message}`);
    return false;
  }finally{
    state.evolutionRefreshing=false;
    if(button)button.disabled=false;
  }
}

function exportEvolution(){
  const weeks=state.evolutionWeeks.map(item=>item.week);
  const rows=filteredEvolution().map(row=>{
    const metrics=evolutionMetrics(row);
    const out={colaborador:row.colaborador,opsid:row.opsid,turno:row.turno,setor:row.setor,lider:row.lider,operacao:$('evolutionOperation').value||evolutionOperation(row)};
    weeks.forEach(week=>{
      out[`${week}_miss_scan`]=row.weeks?.[week]?.missScan??'';
      out[`${week}_percentual`]=row.weeks?.[week]?.share??'';
      out[`${week}_base_share`]=row.weeks?.[week]?.shareDenominator??'';
      out[`${week}_referencia_share`]=row.weeks?.[week]?.shareScope??'';
      out[`${week}_volume_expedido`]=row.weeks?.[week]?.volume??'';
    });
    return {...out,aparicoes:metrics.presence,total:metrics.total,pico:metrics.peak,tendencia:metrics.trend,status:metrics.status,tratativa_atual:evolutionTreatment(row)};
  });
  exportCSV(rows,'matriz_evolucao_ofensores_mg4.csv');
}
// ================= FIM MATRIZ DE EVOLUÇÃO V6.15 =================


function tabs(){
  document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{
    state.employeeCohort='MAIN';
    $('newHireBanner').hidden=state.employeeCohort!=='NEW';
    $('mainCohortNote').hidden=state.employeeCohort==='NEW'||!['produtividade','tratativas','evolucao'].includes(b.dataset.tab);
    document.body.classList.toggle('new-hires-active',state.employeeCohort==='NEW');
    document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===b));
    document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===(state.employeeCohort==='NEW'?state.newHireView:b.dataset.tab)));
    applyFilters();
    if(b.dataset.tab==='novos'){showNewHirePanel(state.newHireView);return;}
    if(b.dataset.tab==='calendarizacao'){refreshCalendarizationV65({silent:true})}
    if(b.dataset.tab==='tratativas'){renderTreatments();hydrateSharedTreatments();refreshTreatmentPresence();}
    if(b.dataset.tab==='evolucao'){
      if(state.evolution.length)renderEvolution();
      else refreshEvolution({silent:true});
    }
  }));
}



function periodQuery(){
  const preset=state.datePreset||'LAST_7';
  if(preset==='CUSTOM' && state.dateFrom && state.dateTo){
    return `from=${encodeURIComponent(state.dateFrom)}&to=${encodeURIComponent(state.dateTo)}`;
  }
  return `preset=${encodeURIComponent(preset)}`;
}

function syncPeriodControlsFromMeta(){
  const meta=state.liveMeta||{};

  if(meta.periodPreset) state.datePreset=meta.periodPreset;
  if(meta.periodStart) state.dateFrom=meta.periodStart;
  if(meta.periodEnd) state.dateTo=meta.periodEnd;

  if($('datePreset')) $('datePreset').value=state.datePreset||'LAST_7';
  if($('dateFrom')) $('dateFrom').value=state.dateFrom||'';
  if($('dateTo')) $('dateTo').value=state.dateTo||'';

  if($('periodSummary')) $('periodSummary').textContent=meta.periodLabel||'Período não definido';
  if($('historyBounds')){
    const active=Number(meta.historyActiveDays||0);
    const calendar=Number(meta.historyCalendarDays||0);
    const backfill=meta.backfill||{};
    const progress=backfill.status==='RUNNING' && Number.isFinite(Number(backfill.progressPct))
      ? ` • carga ${Number(backfill.progressPct).toLocaleString('pt-BR')}%`
      : '';
    $('historyBounds').textContent=
      `Histórico LM: ${meta.historyLabel||'—'}${active?` • ${fmtInt.format(active)} dias com Misscan`:''}${calendar?` • ${fmtInt.format(calendar)} dias de intervalo`:''}${progress}`;
  }
}

function cancelLivePeriodEdit(){
  liveLoads.cancel();
  state.liveRefreshing=false;
  if($('refreshDataBtn'))$('refreshDataBtn').disabled=state.forceRefreshing;
  setLiveStatus('ok','Período selecionado','Clique em Aplicar período para carregar as datas escolhidas');
}

function applyPeriodFromControls(){
  const preset=$('datePreset').value||'LAST_7';
  if(preset==='CUSTOM'){
    const from=$('dateFrom').value;
    const to=$('dateTo').value;
    if(!from||!to) return alert('Informe data inicial e data final.');
    state.dateFrom=from<=to?from:to;
    state.dateTo=from<=to?to:from;
    $('dateFrom').value=state.dateFrom;
    $('dateTo').value=state.dateTo;
  }
  state.datePreset=preset;

  localStorage.setItem('misscanPeriodPresetV61',state.datePreset);
  localStorage.setItem('misscanPeriodFromV61',state.dateFrom||'');
  localStorage.setItem('misscanPeriodToV61',state.dateTo||'');

  refreshLiveData({silent:false});
}

function restorePeriodPreference(){
  const preset=localStorage.getItem('misscanPeriodPresetV61');
  const from=localStorage.getItem('misscanPeriodFromV61');
  const to=localStorage.getItem('misscanPeriodToV61');

  if(preset) state.datePreset=preset;
  if(from) state.dateFrom=from;
  if(to) state.dateTo=to;
}

function setLiveStatus(mode,text,detail=''){
  const dot=$('liveDot'),status=$('liveStatus'),updated=$('liveUpdated');
  if(dot){
    dot.classList.remove('loading','error');
    if(mode==='loading')dot.classList.add('loading');
    if(mode==='error')dot.classList.add('error');
  }
  if(status)status.textContent=text;
  if(updated)updated.textContent=detail||'Google Sheets • automático';
}

function liveTreatmentRows(){
  const source=state.dailyRaw||state.raw;
  const identified=source.filter(r=>r.identificacao==='IDENTIFICADO' && (r.official_aggregate||r.responsabilidade!=='NA'));
  const total=(state.liveMeta?.official?rowTotal(source):rowTotal(identified))||1;
  const groups=new Map();

  identified.forEach(r=>{
    const id=normalizeName(r.operator_name);
    if(!id)return;
    if(!groups.has(id)){
      groups.set(id,{
        colaborador:r.operator_name,
        opsid:r.opsid,
        miss_scan:0,
        areaCounts:{},
        periodo:state.liveMeta?.periodLabel||'Janela automática'
      });
    }
    const g=groups.get(id);
    g.miss_scan+=rowWeight(r);
    g.areaCounts[r.responsabilidade]=(g.areaCounts[r.responsabilidade]||0)+rowWeight(r);
  });

  return [...groups.values()].map(g=>{
    const operacao=Object.entries(g.areaCounts)
      .sort((a,b)=>b[1]-a[1])[0]?.[0]||'NA';

    return {
      colaborador:g.colaborador,
      opsid:g.opsid,
      miss_scan:g.miss_scan,
      indicador:g.miss_scan/total*100,
      operacao,
      periodo:g.periodo,
      fonte_indicador:'Share Misscan por período'
    };
  });
}


function sleepV67(ms){
  return new Promise(resolve=>setTimeout(resolve,ms));
}

async function fetchJsonResilientV68(url,options={},attempts=2){
  return MisscanDateLoader.fetchJson(url,options,Math.min(attempts,2));
}

function dateKeysBetweenV68(from,to,limit=370){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to))return [];
  const current=new Date(`${from}T12:00:00Z`);
  const end=new Date(`${to}T12:00:00Z`);
  const out=[];
  while(current<=end&&out.length<limit){
    out.push(current.toISOString().slice(0,10));
    current.setUTCDate(current.getUTCDate()+1);
  }
  return out;
}

function dataChunksV68(meta={}){
  const from=String(meta.periodStart||'');
  const to=String(meta.periodEnd||'');
  // Mantém o período escolhido no cabeçalho, mas consulta apenas o histórico disponível.
  const start=meta.historyStart&&meta.historyStart>from?meta.historyStart:from;
  const end=meta.historyEnd&&meta.historyEnd<to?meta.historyEnd:to;
  const range=dateKeysBetweenV68(start,end,730);
  if(range.length===730&&range.at(-1)<end)throw new Error('Selecione um período de até 730 dias.');
  const dayStats=meta.dayStats||{};
  const dayOnly=meta.storageGranularity==='day-v1';
  const available=new Set(Array.isArray(meta.days)?meta.days:Object.keys(dayStats));
  const days=dayOnly&&available.size
    ?range.filter(day=>available.has(day))
    :range;
  const chunks=[];
  let current=null;

  for(const day of days){
    const estimated=Math.max(1,Number(dayStats?.[day]?.rows||900));
    if(!current||current.days>=2||current.rows+estimated>1800){
      if(current)chunks.push(current);
      current={from:day,to:day,days:1,rows:estimated};
    }else{
      current.to=day;
      current.days++;
      current.rows+=estimated;
    }
  }
  if(current)chunks.push(current);
  return chunks;
}

async function mapLimitV68(items,limit,worker){
  const output=new Array(items.length);
  let cursor=0;
  async function run(){
    while(cursor<items.length){
      const index=cursor++;
      output[index]=await worker(items[index],index);
    }
  }
  await Promise.all(
    Array.from({length:Math.min(Math.max(1,limit),items.length)},run)
  );
  return output;
}

async function loadLiveDataV68({fresh=false,signal,baseQuery=periodQuery()}={}){
  const metaUrl=`/api/dados?${baseQuery}&meta_only=1&include_hc=0${fresh?'&fresh=1':''}`;
  const {data:head}=await fetchJsonResilientV68(metaUrl,{
    headers:{Accept:'application/json'},
    cache:'no-store',signal
  },2);

  if(signal?.aborted)throw new DOMException('Carga cancelada.','AbortError');
  const meta=head.meta||{};
  if(meta.official){
    const {data}=await fetchJsonResilientV68(`/api/dados?${baseQuery}&include_hc=1&individualize=1`,{headers:{Accept:'application/json'},cache:'no-store',signal},2);
    try{const {data:detail}=await fetchJsonResilientV68(`/api/official-details?from=${data.meta.periodStart}&to=${data.meta.periodEnd}`,{headers:{Accept:'application/json'},cache:'no-store',signal},1);data.officialDetails=detail;}catch(error){if(signal?.aborted)throw error;data.officialDetails={available:false,error:error.message};}
    return data;
  }
  if(!state.raw.length){
    if($('periodSummary'))$('periodSummary').textContent=meta.periodLabel||'Período identificado';
    if($('dateFrom'))$('dateFrom').value=meta.periodStart||'';
    if($('dateTo'))$('dateTo').value=meta.periodEnd||'';
  }
  setLiveStatus('loading','Carregando período...','Histórico identificado. Consultando registros.');
  liveBlockCache.useRevision(JSON.stringify([meta.receivedAt,meta.updatedAt,meta.historyEnd,meta.historyRows]));
  const {data:hcData}=await fetchJsonResilientV68(`/api/dados?hc_only=1${fresh?'&fresh=1':''}`,{
    headers:{Accept:'application/json'},cache:'no-store',signal
  },2);
  const chunks=dataChunksV68(meta);
  let completed=0;
  const parts=await mapLimitV68(chunks,1,async chunk=>{
    if(signal?.aborted)throw new DOMException('Carga cancelada.','AbortError');
    const key=`${chunk.from}_${chunk.to}`;
    const cached=!fresh?liveBlockCache.get(key):null;
    if(cached!==null){completed++;return cached;}
    const query=`from=${encodeURIComponent(chunk.from)}&to=${encodeURIComponent(chunk.to)}&include_hc=0`;
    let data;
    try {
      ({data}=await fetchJsonResilientV68(`/api/dados?${query}${fresh?'&fresh=1':''}`,{
        headers:{Accept:'application/json'},cache:'no-store',signal
      },2));
    } catch(error) {
      if(signal?.aborted||chunk.from===chunk.to||error?.status&&![429,500,502,503,504].includes(error.status))throw error;
      // Uma resposta grande ou lenta não impede a recuperação por dias menores.
      setLiveStatus('loading','Recuperando consulta...',`Reconsultando ${chunk.from} a ${chunk.to} por dia`);
      const rows=[];
      for(const day of dateKeysBetweenV68(chunk.from,chunk.to,3)){
        const {data:part}=await fetchJsonResilientV68(`/api/dados?from=${day}&to=${day}&include_hc=0${fresh?'&fresh=1':''}`,{
          headers:{Accept:'application/json'},cache:'no-store',signal
        },1);
        rows.push(...(part.misscan||[]));
      }
      data={misscan:rows};
    }
    if(signal?.aborted)throw new DOMException('Carga cancelada.','AbortError');
    liveBlockCache.put(key,data.misscan||[]);
    completed++;
    setLiveStatus('loading','Carregando período...',`${completed}/${chunks.length} blocos carregados`);
    return data.misscan||[];
  });

  const misscan=parts.flat().sort((a,b)=>
    String(a?.lmreceived_date||'').localeCompare(String(b?.lmreceived_date||''))
  );

  return {
    ok:true,
    hc:hcData.hc||[],
    misscan,
    meta:{
      ...meta,
      metaOnly:false,
      physicalPeriodRows:misscan.length,
      returnedMisscanRecords:misscan.length,
      requestChunks:chunks.length
    }
  };
}

async function forceRefreshSourcesV67({silent=false}={}){
  if(state.forceRefreshing)return;
  state.forceRefreshing=true;

  const btn=$('refreshDataBtn');
  const calBtn=$('refreshCalendarBtn');
  const oldBtnText=btn?.textContent||'Atualizar agora';
  const oldCalText=calBtn?.textContent||'Atualizar Calendarização';

  if(btn){
    btn.disabled=true;
    btn.textContent='Solicitando...';
  }
  if(calBtn){
    calBtn.disabled=true;
    calBtn.textContent='Solicitando...';
  }

  setLiveStatus(
    'loading',
    'Solicitando atualização...',
    'Criando pedido na fila privada'
  );

  try{
    const res=await fetch('/api/refresh-source',{
      method:'POST',
      cache:'no-store',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({action:'all',from:state.dateFrom||'',to:state.dateTo||''})
    });

    let data={};
    try{data=await res.json()}catch{}

    if(!res.ok||!data.ok){
      throw new Error(
        data.error||
        `Falha ao solicitar atualização (${res.status}).`
      );
    }

    const requestId=data.requestId;
    if(!requestId){
      throw new Error(
        'Pedido criado sem requestId.'
      );
    }

    if(btn)btn.textContent='Na fila...';
    if(calBtn)calBtn.textContent='Na fila...';

    let finalRequest=null;

    for(let attempt=1;attempt<=100;attempt++){
      await sleepV67(3000);

      const statusRes=await fetch(
        `/api/refresh-source?requestId=${encodeURIComponent(requestId)}&t=${Date.now()}`,
        {cache:'no-store'}
      );

      let statusData={};
      try{statusData=await statusRes.json()}catch{}

      if(!statusRes.ok||!statusData.ok){
        continue;
      }

      const req=statusData.request||{};
      finalRequest=req;
      const status=String(
        req.status||'PENDING'
      ).toUpperCase();

      if(status==='PENDING'){
        setLiveStatus(
          'loading',
          'Atualização na fila...',
          'Apps Script consulta a fila a cada 1 minuto'
        );
        if(btn)btn.textContent='Na fila...';
        if(calBtn)calBtn.textContent='Na fila...';
      }

      if(status==='RUNNING'){
        setLiveStatus(
          'loading',
          'Sincronizando fontes...',
          'Lendo Matinal/LM + GEROT'
        );
        if(btn)btn.textContent='Sincronizando...';
        if(calBtn)calBtn.textContent='Sincronizando...';
      }

      if(
        ['DONE','PARTIAL','ERROR'].includes(status)
      ){
        break;
      }
    }

    const finalStatus=String(
      finalRequest?.status||''
    ).toUpperCase();

    if(
      ['DONE','PARTIAL'].includes(finalStatus)
    ){
      await Promise.all([
        refreshLiveData({silent:true,fresh:true}),
        refreshCalendarizationV65({silent:true,fresh:true}),
        refreshEvolution({silent:true,fresh:true})
      ]);

      const result=finalRequest?.result||{};
      const lm=result.lm||'';
      const gerot=result.gerot||'';

      if(finalStatus==='DONE'){
        const uniqueLm=Number(result?.lmStats?.uniqueRows||0);
        setLiveStatus(
          'ok',
          'Dados online',
          `${uniqueLm?`${fmtInt.format(uniqueLm)} BR únicos • `:''}Matinal + GEROT sincronizados ${new Date().toLocaleString('pt-BR')}`
        );
      }else{
        setLiveStatus(
          'loading',
          'Atualização parcial',
          `Matinal: ${lm} • GEROT: ${gerot}`
        );

        if(!silent){
          alert(
            'A atualização terminou parcialmente.\n'+
            `Matinal: ${lm}\n`+
            `GEROT: ${gerot}\n`+
            (finalRequest?.error||'')
          );
        }
      }

    }else if(finalStatus==='ERROR'){
      throw new Error(
        finalRequest?.error||
        'Apps Script não conseguiu atualizar.'
      );
    }else{
      setLiveStatus(
        'loading',
        'Atualização ainda na fila',
        'O pedido continua ativo.'
      );

      if(!silent){
        alert(
          'O pedido foi criado e continua na fila. '+
          'O Apps Script processa automaticamente.'
        );
      }
    }

  }catch(err){
    console.error(
      'Atualizar agora V6.7',
      err
    );

    setLiveStatus(
      'error',
      'Falha ao atualizar',
      err.message
    );

    if(!silent){
      alert(
        `Falha no Atualizar agora:\n${err.message}`
      );
    }
  }finally{
    state.forceRefreshing=false;

    if(btn){
      btn.disabled=false;
      btn.textContent=oldBtnText;
    }

    if(calBtn){
      calBtn.disabled=false;
      calBtn.textContent=oldCalText;
    }
  }
}

function livePeriodDeadlineMs(query=''){
  const params=new URLSearchParams(query);
  if(params.get('preset')==='ALL')return 600000;
  const from=params.get('from'),to=params.get('to');
  const days=from&&to?Math.abs(new Date(to+'T12:00:00Z')-new Date(from+'T12:00:00Z'))/86400000+1:0;
  return days>31?600000:params.get('preset')==='LAST_30'||days>7?300000:120000;
}

async function refreshLiveData({silent=false,fresh=false}={}){
  // A seleção mais recente substitui a anterior, inclusive durante o boot.
  const load=liveLoads.begin();
  const query=periodQuery();
  let timedOut=false;
  const deadlineMs=livePeriodDeadlineMs(query);
  const deadline=setTimeout(()=>{timedOut=true;load.cancel();},deadlineMs);
  state.liveRefreshing=true;

  const btn=$('refreshDataBtn');
  if(btn)btn.disabled=true;
  setLiveStatus('loading','Atualizando...','Consultando histórico dinâmico da LM');

  try{
    const [data,admissions]=await Promise.all([loadLiveDataV68({fresh,signal:load.signal,baseQuery:query}),loadAdmissions(load.signal)]);
    if(!load.current())return false;

    acceptAdmissions(admissions);
    state.liveMeta=data.meta||{};
    state.destinations=data.destinations||null;
    syncPeriodControlsFromMeta();

    buildHCMap(data.hc||[]);
    state.officialDetails=data.officialDetails||null;
    state.detailRows=(data.officialDetails?.rows||[]).map(enrich);
    loadMisscanRows(data.individualizedRows||data.misscan||[],data.misscan||[]);
    loadTreatmentRows(liveTreatmentRows());

    const syncStamp=
      state.liveMeta.receivedAt||
      state.liveMeta.updatedAt||
      state.liveMeta.generatedAt;
    const generated=syncStamp
      ?new Date(syncStamp).toLocaleString('pt-BR')
      :new Date().toLocaleString('pt-BR');

    setLiveStatus('ok','Dados online',`Atualizado ${generated}`);

    if($('hcSourceInfo')){
      $('hcSourceInfo').textContent=
        `${fmtInt.format(state.liveMeta.hcRecords??(data.hc||[]).length)} colaboradores • Base de HC 26`;
    }

    if($('misscanSourceInfo')){
      $('misscanSourceInfo').textContent=
        `${fmtInt.format(rowTotal(data.misscan||[]))} Miss Scans • ${state.liveMeta?.official?'Oficial MG4':'LM'}`;
    }

    if($('dataWindowInfo')){
      $('dataWindowInfo').textContent=
        state.liveMeta.periodLabel||'período selecionado';
    }

    if($('historySourceInfo')){
      const active=Number(state.liveMeta.historyActiveDays||0);
      const totalRows=Number(state.liveMeta.historyRows||0);
      $('historySourceInfo').textContent=
        `${state.liveMeta.historyLabel||'—'}${active?` • ${fmtInt.format(active)} dias`:''}${totalRows?` • ${fmtInt.format(totalRows)} BR históricos`:''}`;
    }

    if($('dataNote')){
      const active=Number(state.liveMeta.historyActiveDays||0);
      const calendar=Number(state.liveMeta.historyCalendarDays||0);
      const months=Number(state.liveMeta.historyMonths||state.liveMeta.months?.length||0);
      const backfill=state.liveMeta.backfill||{};
      const backfillText=backfill.status==='RUNNING'
        ? ` • reconstrução do histórico em andamento${Number.isFinite(Number(backfill.progressPct))?` (${Number(backfill.progressPct).toLocaleString('pt-BR')}%)`:''}`
        : '';
      $('dataNote').textContent=
        `${state.liveMeta?.official?officialDataNote():'Histórico LM V6.13.'} ${fmtInt.format(rowTotal(state.raw))} Miss Scans no período ${state.liveMeta?.periodLabel||'selecionado'}${active?` • ${fmtInt.format(active)} dias com Misscan no histórico`:''}${calendar?` • ${fmtInt.format(calendar)} dias de intervalo`:''}${months?` • ${fmtInt.format(months)} mês(es) indexado(s)`:''}${backfillText}.`;
    }
    return true;
  }catch(err){
    if(!load.current()||(err.name==='AbortError'&&!timedOut))return false;
    if(timedOut)err=new Error(`O período não terminou de carregar em ${deadlineMs/60000} minutos. Clique em Aplicar período para retomar os blocos já recebidos.`);
    console.error(err);
    setLiveStatus(
      'error',
      state.raw.length?'Últimos dados mantidos':'Falha na atualização',
      err.message
    );
    if(!state.raw.length&&$('periodSummary'))$('periodSummary').textContent='Falha ao carregar o período — clique em Aplicar período para tentar novamente';
    if($('dataNote')){
      $('dataNote').textContent=
        state.raw.length
          ?`A atualização encontrou uma falha temporária, mas os últimos ${fmtInt.format(state.raw.length)} BR carregados foram mantidos na tela. ${err.message}`
          :`Não foi possível atualizar automaticamente: ${err.message}`;
    }
    if(!silent)alert(`Falha na atualização automática:\n${err.message}`);
    return false;
  }finally{
    clearTimeout(deadline);
    load.cancel();
    if(load.current()){
      state.liveRefreshing=false;
      if(btn)btn.disabled=state.forceRefreshing;
    }
  }
}

async function checkSourceRevision(){
  const {data}=await fetchJsonResilientV68('/api/dados?revision=1',{
    cache:'no-store',headers:{Accept:'application/json'}
  },2);
  return data.revision;
}

async function boot(){
  tabs();
  $('newHireProductivity').onclick=()=>showNewHirePanel('produtividade');
  $('newHireTreatments').onclick=()=>showNewHirePanel('tratativas');
  $('newHireReviewSearch').oninput=renderCohortInfo;
  setInterval(()=>{const day=globalThis.MisscanNewHirePolicy.today();if(day!==state.cohortToday){state.cohortToday=day;applyFilters();renderEvolution();}},60000);
  loadCalendarPreferences();restorePeriodPreference();
  const initialEvolution=restoreEvolutionSnapshot();
  if(initialEvolution)renderEvolution();
  filterIds.forEach(id=>$(id).addEventListener('change',applyFilters));
  $('operatorSearch').addEventListener('input',applyFilters);$('resetBtn').addEventListener('click',()=>resetFilterValues(true));$('exportBtn').addEventListener('click',exportFiltered);$('exportOfficialDetailsBtn')?.addEventListener('click',exportOfficialDetails);
  $('refreshDataBtn').addEventListener('click',()=>forceRefreshSourcesV67({silent:false}));
  $('applyPeriodBtn').addEventListener('click',applyPeriodFromControls);
  $('datePreset').addEventListener('change',()=>{
    state.datePreset=$('datePreset').value;
    if(state.datePreset!=='CUSTOM') applyPeriodFromControls();
    else cancelLivePeriodEdit();
  });
  ['dateFrom','dateTo'].forEach(id=>$(id).addEventListener('change',()=>{
    $('datePreset').value='CUSTOM';
    state.datePreset='CUSTOM';
    cancelLivePeriodEdit();
  }));
  document.querySelectorAll('.rank-pill').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.rank-pill').forEach(x=>x.classList.toggle('active',x===b));state.rankArea=b.dataset.rank;renderRanking()}));


  // Tratativas V4
  ['treatmentThreshold','treatTurnoFilter','treatSetorFilter','treatStatusFilter','treatPresenceFilter'].forEach(id=>$(id).addEventListener('change',renderTreatments));
  $('treatSearch').addEventListener('input',renderTreatments);
  $('treatResetBtn').addEventListener('click',()=>{$('treatmentThreshold').value='0.88';$('treatTurnoFilter').value='';$('treatSetorFilter').value='';$('treatStatusFilter').value='';$('treatPresenceFilter').value='';$('treatSearch').value='';renderTreatments()});
  $('treatPresenceRefresh').addEventListener('click',()=>{
    const pin=treatmentPin(false);
    if(pin)refreshTreatmentPresence({pin,force:true});
    else{$('treatPresenceAccess').hidden=false;$('treatPresencePin').focus();}
  });
  $('treatPresenceAccess').addEventListener('submit',event=>{event.preventDefault();refreshTreatmentPresence({pin:$('treatPresencePin').value.trim(),force:true});});
  setInterval(()=>{if(!document.hidden&&$('tratativas')?.classList.contains('active')){hydrateSharedTreatments();refreshTreatmentPresence();}},60000);

  // Matriz de evolução V6.15
  ['evolutionScope','evolutionOperation','evolutionTurno','evolutionStatus','evolutionTrend','evolutionTreatment'].forEach(id=>$(id)?.addEventListener('change',renderEvolution));
  $('evolutionSearch')?.addEventListener('input',renderEvolution);
  $('evolutionResetBtn')?.addEventListener('click',()=>{
    $('evolutionScope').value='ALL';
    $('evolutionOperation').value='';
    $('evolutionTurno').value='';
    $('evolutionStatus').value='';
    $('evolutionTrend').value='';
    $('evolutionTreatment').value='';
    $('evolutionSearch').value='';
    renderEvolution();
  });
  $('refreshEvolutionBtn')?.addEventListener('click',()=>refreshEvolution({silent:false,fresh:true}));
  $('exportEvolutionBtn')?.addEventListener('click',exportEvolution);

  $('historyGlobalBtn')?.addEventListener('click',openGlobalTreatmentHistory);
  $('closeGlobalHistoryModal')?.addEventListener('click',closeGlobalTreatmentHistory);
  $('globalHistoryModal')?.addEventListener('click',e=>{if(e.target===$('globalHistoryModal'))closeGlobalTreatmentHistory()});
  $('historyGlobalSearch')?.addEventListener('input',renderGlobalTreatmentHistory);
  $('exportGlobalHistoryBtn')?.addEventListener('click',()=>{
    const rows=globalHistoryRows().map(x=>({colaborador:x.colaborador,turno:x.turno,setor:x.setor,lider:x.lider,operacao:x.operacao,periodos:(x.periods||[]).join(' / '),ultimo_indicador_pct:x.latestIndicador,ultimo_miss_scan:x.latestMissScan,dialogos_realizados:x.dialogos,reciclagens_concluidas:x.reciclagens,ciclo_atual:x.ciclo,status:x.status,ultima_tratativa:x.lastTreatmentTitle,data_ultima_tratativa:x.lastTreatment?brDate(x.lastTreatment):''}));
    exportCSV(rows,'historico_geral_tratativas_misscan.csv');
  });
  $('closeOffenderHistoryModal')?.addEventListener('click',closeOffenderHistory);
  $('offenderHistoryModal')?.addEventListener('click',e=>{if(e.target===$('offenderHistoryModal'))closeOffenderHistory()});

  $('exportTreatBtn').addEventListener('click',exportTreatmentList);
  $('generateReportBtn').addEventListener('click',generateTreatmentReport);
  $('registerEvidenceBtn').addEventListener('click',openFirstPendingEvidence);
  $('closeTreatmentModal').addEventListener('click',closeModal);
  $('treatmentModal').addEventListener('click',e=>{if(e.target===$('treatmentModal'))closeModal()});
  $('saveDialogueBtn').addEventListener('click',saveDialogue);
  $('dialogueEvidenceFile').addEventListener('change',e=>showPendingDialogueEvidence(e.target.files?.[0]||null));
  $('saveRecycleInfoBtn').addEventListener('click',saveRecycleInfo);
  $('completeRecycleBtn').addEventListener('click',completeRecycle);
  $('evidenceFile').addEventListener('change',async e=>{const f=e.target.files[0];if(f)await addEvidenceFile(f);e.target.value=''});
  document.querySelectorAll('.inner-tab').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.inner-tab').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.inner-view').forEach(v=>v.classList.toggle('active',v.id===b.dataset.inner));if(b.dataset.inner==='recycleEvidence')refreshEvidenceList();if(b.dataset.inner==='recycleHistory')renderTreatmentHistory();if(b.dataset.inner==='recycleSignatures'){refreshSignatureStatus();prepareSignatureCanvas()}}));
  const sigCanvas=$('signatureCanvas');['pointerdown'].forEach(ev=>sigCanvas.addEventListener(ev,sigStart));['pointermove'].forEach(ev=>sigCanvas.addEventListener(ev,sigMove));['pointerup','pointercancel','pointerleave'].forEach(ev=>sigCanvas.addEventListener(ev,sigEnd));
  $('clearSignatureBtn').addEventListener('click',clearSignature);$('saveSignatureBtn').addEventListener('click',saveSignature);

  $('refreshCalendarBtn').addEventListener('click',()=>forceRefreshSourcesV67({silent:false}));
  document.querySelectorAll('.rate-window-btn').forEach(b=>b.addEventListener('click',()=>{
    state.rateWindowDays=Number(b.dataset.days)||14;
    saveCalendarPreferences();
    updateRateWindowButtons();
    loadAutoRates({silent:false});
  }));
  refreshEvolution({silent:true});
  const [initialLive,initialCalendar]=await Promise.all([
    refreshLiveData({silent:true}),
    refreshCalendarizationV65({silent:true})
  ]);
  await hydrateSharedTreatments();
  const initialRevision=await checkSourceRevision().catch(()=>'');
  const refreshController=MisscanRefreshPolicy.create({
    revision:initialLive&&initialCalendar&&initialEvolution?initialRevision:'',
    visible:()=>!document.hidden,
    blocked:()=>state.liveRefreshing||state.evolutionRefreshing||state.forceRefreshing,
    check:checkSourceRevision,
    refresh:async()=>{
      const [live,calendar,evolution]=await Promise.all([
        refreshLiveData({silent:true,fresh:true}),
        refreshCalendarizationV65({silent:true,fresh:true}),
        refreshEvolution({silent:true,fresh:true})
      ]);
      return live===true&&calendar===true&&evolution===true;
    },
    onError:error=>setLiveStatus('error','Falha na verificação',error.message)
  });
  setInterval(()=>refreshController.tick(),5*60*1000);
  let admissionsChecking=false;
  setInterval(async()=>{if(document.hidden||admissionsChecking||state.liveRefreshing)return;admissionsChecking=true;try{const data=await loadAdmissions();if(data.ok&&data.generatedAt!==state.admissionsMeta?.generatedAt){acceptAdmissions(data);applyFilters();renderEvolution();}}finally{admissionsChecking=false;}},5*60*1000);
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden)refreshController.tick();
  });

}
boot();
