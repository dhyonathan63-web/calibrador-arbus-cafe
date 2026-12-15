(function () {
  'use strict';

  // =========================================================================
  // 1. CONSTANTES E ESTADO PADRÃO
  // =========================================================================
  const STORAGE_KEY = 'calibrador_arbus_cafe_v5';
  const PROFILES_KEY = 'calibrador_arbus_cafe_profiles_v1';
  const IOS_DISMISSED_KEY = 'calibrador_arbus_cafe_ios_dismissed';

  const DEFAULTS = {
    vazao: 400,
    tanque: 2000,
    rua: 3.5,         // REGRA EXPLÍCITA: 1 passada = 3,5 m (1,75 m/lado)
    lados: 2,         // 2 = Rua inteira (3,5 m) | 1 = Bordadura (1,75 m)
    bicosLado: 10,
    dist: 50,
    tempo: 23,
    compRua: 200,
    efic: 78,
    displayMode: 'time', // 'time' (23 s) | 'min' (60 s)
    provMode: 'fast',    // 'fast' | 'each'
    provType: 'bico',    // 'bico' | 'lado'
    provVal: 350,
    bicosMedidos: [350, 350, 350, 350, 350, 350, 350, 350, 350, 350],
    areaTalhao: 15,
    produtos: [
      { id: 1, nome: 'Fungicida (exemplo)', dose: 0.5, unit: 'L/ha' },
      { id: 2, nome: 'Foliar / Adjuvante (exemplo)', dose: 1.0, unit: 'L/ha' }
    ],
    copa: { pTop: 40, pMid: 35, pBot: 25, bTop: 4, bMid: 3, bBot: 3 }
  };

  // Referência de pontas cone vazio (vazão em L/min a 100 PSI)
  const NOZZLES_DB = [
    { name: 'Jacto JA-1 (Azul)',      q100: 0.45 },
    { name: 'Jacto JA-1.5 (Marrom)',  q100: 0.65 },
    { name: 'Jacto JA-2 (Preto)',     q100: 0.85 },
    { name: 'Jacto JA-3 (Laranja)',   q100: 1.25 },
    { name: 'Jacto JA-4 (Vermelho)',  q100: 1.70 },
    { name: 'Albuz ATR Amarela',      q100: 0.72 },
    { name: 'Albuz ATR Laranja',      q100: 0.96 },
    { name: 'Albuz ATR Vermelha',     q100: 1.35 },
    { name: 'Albuz ATR Verde',        q100: 1.75 }
  ];

  let state = loadState();
  let profiles = loadProfiles();
  let editingProdId = null;
  let resetTimer = null;
  let deferredInstallPrompt = null;
  let swReady = false;

  // Estado do cronômetro
  let swRunning = false;
  let swStartTs = 0;
  let swElapsed = 0;
  let swRaf = null;

  // =========================================================================
  // 2. UTILITÁRIOS E PERSISTÊNCIA OFFLINE
  // =========================================================================
  function $(id) { return document.getElementById(id); }

  function normalizeState(rawObj) {
    const base = JSON.parse(JSON.stringify(DEFAULTS));
    if (!rawObj || typeof rawObj !== 'object') return base;
    return Object.assign({}, base, rawObj, {
      copa: Object.assign({}, DEFAULTS.copa, rawObj.copa || {}),
      produtos: Array.isArray(rawObj.produtos) ? rawObj.produtos : base.produtos,
      bicosMedidos: Array.isArray(rawObj.bicosMedidos) ? rawObj.bicosMedidos : base.bicosMedidos
    });
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return normalizeState(JSON.parse(raw));
    } catch (err) {
      console.warn('Falha ao ler localStorage:', err);
    }
    return JSON.parse(JSON.stringify(DEFAULTS));
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('Falha ao salvar localStorage:', err);
    }
  }

  function loadProfiles() {
    try {
      const raw = localStorage.getItem(PROFILES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (err) {
      console.warn('Falha ao ler perfis:', err);
    }
    return [];
  }

  function saveProfiles() {
    try {
      localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
    } catch (err) {
      console.warn('Falha ao salvar perfis:', err);
    }
  }

  function fmt(num, dec = 2) {
    if (!isFinite(num)) return '0';
    return num.toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }

  function fmtInt(num) {
    if (!isFinite(num)) return '0';
    return Math.round(num).toLocaleString('pt-BR');
  }

  function fmtTimeHM(minutes) {
    if (!isFinite(minutes) || minutes <= 0) return '0min';
    const totalMin = Math.round(minutes);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return h > 0 ? `${h}h ${String(m).padStart(2, '0')}min` : `${m}min`;
  }

  function fmtTempoS(s) {
    return Number.isInteger(s) ? String(s) : fmt(s, 1);
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  function showToast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 2500);
  }

  async function copyTextSafe(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        showToast('Resumo copiado para WhatsApp!');
        return;
      } catch (err) {
        // Fallback abaixo
      }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) {
        showToast('Resumo copiado para WhatsApp!');
        return;
      }
    } catch (err) {
      console.warn('Fallback copy falhou:', err);
    }
    showToast('Não foi possível copiar automaticamente.');
  }

  // =========================================================================
  // 3. MOTOR DE CÁLCULO (1 PASSADA = 3,5 m | NUNCA DOBRAR PARA 7 m)
  // =========================================================================
  function compute() {
    const vazao = Math.max(10, Number(state.vazao) || 400);
    const tanque = Math.max(50, Number(state.tanque) || 2000);
    const rua = Math.max(0.5, Number(state.rua) || 3.5);
    const lados = state.lados === 1 ? 1 : 2;
    const bicosLado = Math.max(1, Math.round(Number(state.bicosLado) || 10));
    const totalBicos = bicosLado * lados;
    const dist = Math.max(5, Number(state.dist) || 50);
    const tempo = Math.max(1, Number(state.tempo) || 23);
    const compRua = Math.max(10, Number(state.compRua) || 200);
    const efic = Math.min(100, Math.max(20, Number(state.efic) || 78));

    // 1 passada completa (2 lados) = rua (3,5 m); 1 lado (bordadura) = rua / 2 (1,75 m)
    const larguraEfetiva = lados === 2 ? rua : rua / 2;
    const areaDistM2 = dist * larguraEfetiva;
    const areaDistHa = areaDistM2 / 10000;

    // Volumes coletados no tempo cronometrado (ex: 23 s)
    const volTotalDistL = areaDistHa * vazao;
    const volTotalDistMl = volTotalDistL * 1000;
    const volLadoDistL = volTotalDistL / lados;
    const volLadoDistMl = volLadoDistL * 1000;
    const volBicoDistMl = volTotalDistMl / totalBicos;

    // Velocidade real
    const velMs = dist / tempo;
    const velKmh = velMs * 3.6;

    // Vazões equivalentes por minuto (60 s)
    const vazaoTotalLmin = (volTotalDistL / tempo) * 60;
    const vazaoLadoLmin = vazaoTotalLmin / lados;
    const vazaoBicoLmin = vazaoTotalLmin / totalBicos;
    const vazaoBicoMlmin = vazaoBicoLmin * 1000;

    // Rendimento do tanque e da máquina
    const haPorTanque = tanque / vazao;
    const metrosPorTanque = (haPorTanque * 10000) / larguraEfetiva;
    const ruasPorTanque = metrosPorTanque / compRua;
    const minPorTanque = tanque / vazaoTotalLmin;
    const haHoraTeorico = (velKmh * larguraEfetiva) / 10;
    const haHoraEfetivo = haHoraTeorico * (efic / 100);

    return {
      vazao, tanque, rua, lados, bicosLado, totalBicos, dist, tempo, compRua, efic,
      larguraEfetiva, areaDistM2, areaDistHa,
      volTotalDistL, volTotalDistMl, volLadoDistL, volLadoDistMl, volBicoDistMl,
      velMs, velKmh,
      vazaoTotalLmin, vazaoLadoLmin, vazaoBicoLmin, vazaoBicoMlmin,
      haPorTanque, metrosPorTanque, ruasPorTanque, minPorTanque,
      haHoraTeorico, haHoraEfetivo
    };
  }

  // =========================================================================
  // 4. SINCRONIZAÇÃO E RENDERIZAÇÃO
  // =========================================================================
  function updateChipActive(containerId, currentVal) {
    document.querySelectorAll(`#${containerId} .chip`).forEach(btn => {
      btn.classList.toggle('active', Math.abs(Number(btn.dataset.val) - Number(currentVal)) < 0.001);
    });
  }

  function syncInputsFromState() {
    $('inVazao').value = state.vazao;
    $('slVazao').value = Math.min(800, Math.max(150, state.vazao));
    $('inTanque').value = state.tanque;
    $('slTanque').value = Math.min(4000, Math.max(400, state.tanque));
    $('inRua').value = state.rua;
    $('inBicosLado').value = state.bicosLado;
    $('inDist').value = state.dist;
    $('inTempo').value = state.tempo;
    $('inCompRua').value = state.compRua;
    $('inEfic').value = state.efic;
    $('slEfic').value = state.efic;
    $('inArea').value = state.areaTalhao;
    $('provType').value = state.provType;
    $('provVal').value = state.provVal;

    $('cPctTop').value = state.copa.pTop;
    $('cPctMid').value = state.copa.pMid;
    $('cPctBot').value = state.copa.pBot;
    $('cBTop').value = state.copa.bTop;
    $('cBMid').value = state.copa.bMid;
    $('cBBot').value = state.copa.bBot;

    updateChipActive('chipsVazao', state.vazao);
    updateChipActive('chipsTanque', state.tanque);
    updateChipActive('chipsRua', state.rua);

    $('btnLados2').classList.toggle('active', state.lados === 2);
    $('btnLados1').classList.toggle('active', state.lados === 1);
    $('modeTimeBtn').classList.toggle('active', state.displayMode === 'time');
    $('modeMinBtn').classList.toggle('active', state.displayMode === 'min');
    $('provModeFast').classList.toggle('active', state.provMode === 'fast');
    $('provModeEach').classList.toggle('active', state.provMode === 'each');
    $('provFastWrap').style.display = state.provMode === 'fast' ? 'block' : 'none';
    $('provEachWrap').style.display = state.provMode === 'each' ? 'block' : 'none';
  }

  function renderAll() {
    const c = compute();
    const tStr = fmtTempoS(c.tempo);
    const isMin = state.displayMode === 'min';
    const meiaRua = fmt(c.rua / 2, 2);

    // Cabeçalho e faixa da passada
    $('topSub').textContent = c.lados === 2
      ? `1 passada completa = ${fmt(c.rua, 1)} m (${meiaRua} m/lado) • ${c.totalBicos} bicos ativos`
      : `Bordadura 1 lado = ${meiaRua} m (metade da rua ${fmt(c.rua, 1)} m) • ${c.totalBicos} bicos ativos`;

    $('ruleText').innerHTML = c.lados === 2
      ? `1 passada = <strong>${fmt(c.rua, 1)} m</strong> (${meiaRua} m/lado) • ${fmtInt(c.dist)} m = <strong>${fmt(c.areaDistM2, 0)} m²</strong> (${fmt(c.areaDistHa, 4)} ha)`
      : `1 lado (bordadura) = <strong>${meiaRua} m</strong> • ${fmtInt(c.dist)} m = <strong>${fmt(c.areaDistM2, 1)} m²</strong> (${fmt(c.areaDistHa, 4)} ha)`;

    $('ruleBadge').textContent = `${c.lados} ${c.lados === 2 ? 'LADOS' : 'LADO'} • ${fmtInt(c.vazao)} L/HA • ${fmtInt(c.tanque)} L`;

    // Painel Hero
    $('modeTimeBtn').textContent = `Coleta em ${tStr} s (${fmtInt(c.dist)} m)`;
    $('modeMinBtn').textContent = 'Coleta em 60 s (1 min)';
    $('heroMeta').textContent = `${fmtInt(c.vazao)} L/ha • Rua ${fmt(c.rua, 1)} m`;

    if (!isMin) {
      $('heroTitle').textContent = `QUANTO COLETAR EM ${tStr} SEGUNDOS (${fmtInt(c.dist)} M)`;
      const tolMin = Math.round(c.volBicoDistMl * 0.95);
      const tolMax = Math.round(c.volBicoDistMl * 1.05);

      $('resBicoVal').textContent = fmtInt(c.volBicoDistMl);
      $('resBicoUnit').textContent = 'mL';
      $('resTimePill1').textContent = `em ${tStr} s`;
      $('resBicoTol').textContent = `Tolerância ±5%: ${fmtInt(tolMin)}–${fmtInt(tolMax)} mL`;
      $('resBicoAlt').textContent = `Em 1 min: ${fmt(c.vazaoBicoLmin, 3)} L/min (${fmtInt(c.vazaoBicoMlmin)} mL/min)`;

      $('resLadoLabel').textContent = `Por Lado (${c.bicosLado} Bicos)`;
      $('resLadoVal').textContent = fmt(c.volLadoDistL, 2);
      $('resLadoUnit').textContent = 'L';
      $('resTimePill2').textContent = `em ${tStr} s`;
      $('resLadoMl').innerHTML = `<strong>${fmtInt(c.volLadoDistMl)} mL</strong> por lado`;
      $('resLadoAlt').textContent = `Em 1 min: ${fmt(c.vazaoLadoLmin, 2)} L/min por lado`;

      $('resTotalLabel').textContent = `Total Máquina (${c.totalBicos} Bicos)`;
      $('resTotalVal').textContent = fmt(c.volTotalDistL, 2);
      $('resTotalUnit').textContent = 'L';
      $('resTimePill3').textContent = `em ${tStr} s`;
      $('resTotalMl').innerHTML = `<strong>${fmtInt(c.volTotalDistMl)} mL</strong> no total`;
      $('resTotalAlt').textContent = `Em 1 min: ${fmt(c.vazaoTotalLmin, 2)} L/min total`;

      $('canopyTip').innerHTML = `<strong>Pontas diferentes na copa?</strong> A soma dos ${c.bicosLado} bicos de cada lado precisa fechar em <strong>${fmt(c.volLadoDistL, 2)} L (${fmtInt(c.volLadoDistMl)} mL) em ${tStr} s</strong>.`;
    } else {
      $('heroTitle').textContent = 'QUANTO COLETAR EM 60 SEGUNDOS (1 MINUTO)';
      const tolMin = Math.round(c.vazaoBicoMlmin * 0.95);
      const tolMax = Math.round(c.vazaoBicoMlmin * 1.05);

      $('resBicoVal').textContent = fmtInt(c.vazaoBicoMlmin);
      $('resBicoUnit').textContent = 'mL';
      $('resTimePill1').textContent = 'em 60 s';
      $('resBicoTol').textContent = `Tolerância ±5%: ${fmtInt(tolMin)}–${fmtInt(tolMax)} mL`;
      $('resBicoAlt').textContent = `Em ${tStr} s (${fmtInt(c.dist)} m): ${fmtInt(c.volBicoDistMl)} mL por bico`;

      $('resLadoLabel').textContent = `Por Lado (${c.bicosLado} Bicos)`;
      $('resLadoVal').textContent = fmt(c.vazaoLadoLmin, 2);
      $('resLadoUnit').textContent = 'L';
      $('resTimePill2').textContent = 'em 60 s';
      $('resLadoMl').innerHTML = `<strong>${fmtInt(c.vazaoLadoLmin * 1000)} mL</strong> por lado`;
      $('resLadoAlt').textContent = `Em ${tStr} s: ${fmt(c.volLadoDistL, 2)} L por lado`;

      $('resTotalLabel').textContent = `Total Máquina (${c.totalBicos} Bicos)`;
      $('resTotalVal').textContent = fmt(c.vazaoTotalLmin, 2);
      $('resTotalUnit').textContent = 'L';
      $('resTimePill3').textContent = 'em 60 s';
      $('resTotalMl').innerHTML = `<strong>${fmtInt(c.vazaoTotalLmin * 1000)} mL</strong> no total`;
      $('resTotalAlt').textContent = `Em ${tStr} s: ${fmt(c.volTotalDistL, 2)} L total`;

      $('canopyTip').innerHTML = `<strong>Pontas diferentes na copa?</strong> A soma dos ${c.bicosLado} bicos de cada lado precisa fechar em <strong>${fmt(c.vazaoLadoLmin, 2)} L/min</strong> (ou <strong>${fmt(c.volLadoDistL, 2)} L em ${tStr} s</strong>).`;
    }

    // 4 Mini-cards do trator
    $('mTanqueHa').textContent = `${fmt(c.haPorTanque, 2)} ha`;
    $('mTanqueM').textContent = `${fmtInt(c.metrosPorTanque)} m • ${fmt(c.ruasPorTanque, 1)} ruas`;
    $('mVel').textContent = `${fmt(c.velKmh, 2)} km/h`;
    $('mTempoTanque').textContent = fmtTimeHM(c.minPorTanque);
    $('mHaHora').textContent = `${fmt(c.haHoraEfetivo, 2)} ha/h`;
    $('mHaHoraSub').textContent = `teórico ${fmt(c.haHoraTeorico, 2)} ha/h (${c.efic}%)`;

    // Alerta de velocidade no café
    const speedCard = $('speedCard');
    const speedBanner = $('speedBanner');
    speedCard.classList.remove('ideal', 'high', 'low');
    speedBanner.classList.remove('ideal', 'high', 'low');

    if (c.velKmh > 6.5) {
      speedCard.classList.add('high');
      speedBanner.classList.add('high');
      $('mVelStatus').textContent = 'Alta p/ café (ideal 4,5–6,5)';
      speedBanner.innerHTML = `<strong>Atenção à velocidade (${fmt(c.velKmh, 2)} km/h):</strong> acima do ideal para turboatomizador no café (4,5 a 6,5 km/h). Pode reduzir a penetração do vento na copa. Se baixar a marcha, a meta de <strong>${fmtInt(c.volBicoDistMl)} mL/bico</strong> nos ${fmtInt(c.dist)} m continua igual — muda apenas o tempo cronometrado.`;
    } else if (c.velKmh < 4.5) {
      speedCard.classList.add('low');
      speedBanner.classList.add('low');
      $('mVelStatus').textContent = 'Baixa (alta penetração)';
      speedBanner.innerHTML = `<strong>Velocidade baixa (${fmt(c.velKmh, 2)} km/h):</strong> ótima penetração de gotas em cafeeiro fechado, porém com menor rendimento de campo (${fmt(c.haHoraEfetivo, 2)} ha/h).`;
    } else {
      speedCard.classList.add('ideal');
      speedBanner.classList.add('ideal');
      $('mVelStatus').textContent = 'Faixa ideal p/ café ✓';
      speedBanner.innerHTML = `<strong>Velocidade na faixa ideal (${fmt(c.velKmh, 2)} km/h):</strong> ótimo equilíbrio entre penetração do ar da turbina na copa do café e rendimento (${fmt(c.haHoraEfetivo, 2)} ha/h).`;
    }

    $('swDistLbl').textContent = fmtInt(c.dist);

    renderNozzles(c);
    renderProveta(c);
    renderCalda(c);
    renderCopa(c);
    renderReferenceTables(c);
    renderPrintSheet(c);
    saveState();
  }

  function renderNozzles(c) {
    const tStr = fmtTempoS(c.tempo);
    $('nozzleDesc').textContent = `Pressão estimada para entregar ${fmtInt(c.volBicoDistMl)} mL em ${tStr} s (${fmt(c.vazaoBicoLmin, 3)} L/min) por bico. Faixa verde = ideal para Arbus (100–220 PSI).`;
    $('thNozCol').textContent = `Coleta ${tStr} s`;

    $('nozzleTableBody').innerHTML = NOZZLES_DB.map(nz => {
      const psi = 100 * Math.pow(c.vazaoBicoLmin / nz.q100, 2);
      const bar = psi / 14.5038;
      let statusHtml = '';
      let cls = '';
      if (psi >= 100 && psi <= 220) {
        statusHtml = '<span class="pill pill-ok">Ideal</span>';
        cls = 'row-highlight';
      } else if (psi >= 70 && psi < 100) {
        statusHtml = '<span class="pill pill-low">Pressão baixa</span>';
      } else if (psi > 220 && psi <= 290) {
        statusHtml = '<span class="pill pill-warn">Pressão alta</span>';
      } else if (psi < 70) {
        statusHtml = '<span class="pill pill-bad">Muito aberta</span>';
        cls = 'row-warn';
      } else {
        statusHtml = '<span class="pill pill-bad">Muito fechada</span>';
        cls = 'row-warn';
      }
      return `<tr class="${cls}">
        <td>${nz.name}</td>
        <td>${psi > 600 ? '> 600' : fmtInt(psi)} PSI</td>
        <td>${bar > 41 ? '> 41' : fmt(bar, 1)} bar</td>
        <td>${fmtInt(c.volBicoDistMl)} mL</td>
        <td>${statusHtml}</td>
      </tr>`;
    }).join('');
  }

  function ensureBicosArray(count, targetMl) {
    if (!Array.isArray(state.bicosMedidos)) state.bicosMedidos = [];
    while (state.bicosMedidos.length < count) state.bicosMedidos.push(Math.round(targetMl));
    if (state.bicosMedidos.length > count) state.bicosMedidos = state.bicosMedidos.slice(0, count);
  }

  function renderProveta(c) {
    const tStr = fmtTempoS(c.tempo);
    $('provDesc').innerHTML = `Meça com água limpa durante <strong>${tStr} segundos</strong> na rotação de trabalho e lance o valor abaixo para conferir a vazão real.`;
    $('provValLabel').textContent = state.provType === 'bico'
      ? `Coleta média de 1 bico em ${tStr} s (mL)`
      : `Soma de 1 lado (${c.bicosLado} bicos) em ${tStr} s (mL)`;

    ensureBicosArray(c.bicosLado, c.volBicoDistMl);

    const listEl = $('bicosList');
    if (listEl.children.length !== c.bicosLado) {
      listEl.innerHTML = '';
      for (let i = 0; i < c.bicosLado; i++) {
        const pos = i === 0 ? ' (Topo)' : (i === c.bicosLado - 1 ? ' (Saia)' : '');
        const row = document.createElement('div');
        row.className = 'nozzle-row';
        row.innerHTML = `
          <span style="font-size:12px;font-weight:800;">Bico ${i + 1}${pos}</span>
          <input type="number" class="input-box tabular bico-in" data-idx="${i}" min="0" step="5" value="${state.bicosMedidos[i]}" />
          <span class="pill pill-ok" id="bicoSt-${i}" style="text-align:center;">OK</span>
        `;
        listEl.appendChild(row);
      }
      listEl.querySelectorAll('.bico-in').forEach(inp => {
        inp.addEventListener('input', e => {
          const idx = Number(e.target.dataset.idx);
          state.bicosMedidos[idx] = Math.max(0, Number(e.target.value) || 0);
          renderProveta(compute());
          saveState();
        });
      });
    } else {
      listEl.querySelectorAll('.bico-in').forEach(inp => {
        const idx = Number(inp.dataset.idx);
        if (document.activeElement !== inp) inp.value = state.bicosMedidos[idx];
      });
    }

    let volLadoRealMl = 0;
    if (state.provMode === 'fast') {
      const val = Math.max(0, Number(state.provVal) || 0);
      volLadoRealMl = state.provType === 'bico' ? val * c.bicosLado : val;
    } else {
      volLadoRealMl = state.bicosMedidos.reduce((acc, v, idx) => {
        const st = $(`bicoSt-${idx}`);
        if (st) {
          const diff = c.volBicoDistMl > 0 ? ((v - c.volBicoDistMl) / c.volBicoDistMl) * 100 : 0;
          if (Math.abs(diff) <= 5) {
            st.className = 'pill pill-ok';
            st.textContent = 'OK';
          } else if (diff < -5) {
            st.className = 'pill pill-low';
            st.textContent = `${fmt(diff, 0)}% Baixo`;
          } else {
            st.className = 'pill pill-bad';
            st.textContent = `+${fmt(diff, 0)}% Alto`;
          }
        }
        return acc + (Number(v) || 0);
      }, 0);
    }

    const volTotalRealL = (volLadoRealMl * c.lados) / 1000;
    const vazaoRealLha = c.areaDistHa > 0 ? volTotalRealL / c.areaDistHa : 0;
    const desvioPct = c.vazao > 0 ? ((vazaoRealLha - c.vazao) / c.vazao) * 100 : 0;
    const tanqueRealHa = vazaoRealLha > 0 ? c.tanque / vazaoRealLha : 0;

    $('provRealLha').textContent = `${fmt(vazaoRealLha, 0)} L/ha`;
    $('provMetaCmp').textContent = `Meta: ${fmtInt(c.vazao)} L/ha`;
    $('provDesvio').textContent = `${desvioPct > 0 ? '+' : ''}${fmt(desvioPct, 1)}%`;
    $('provTanqueReal').textContent = `${fmt(tanqueRealHa, 2)} ha`;

    const clamped = Math.max(-20, Math.min(20, desvioPct));
    const leftPct = 50 + (clamped / 20) * 50;
    const marker = $('devMarker');
    marker.style.left = `${leftPct}%`;

    if (Math.abs(desvioPct) <= 5) {
      $('provStatusTxt').textContent = 'Dentro da faixa (±5%) ✓';
      $('provAcao').textContent = 'Manter regulagem';
      $('provAcaoSub').textContent = 'Pronto para aplicar';
      marker.style.background = '#1b5e35';
    } else if (desvioPct < -5) {
      $('provStatusTxt').textContent = 'Abaixo da meta';
      $('provAcao').textContent = 'Subir pressão';
      $('provAcaoSub').textContent = 'ou conferir filtro/ponta';
      marker.style.background = '#0c4a8a';
    } else {
      $('provStatusTxt').textContent = 'Acima da meta';
      $('provAcao').textContent = 'Baixar pressão';
      $('provAcaoSub').textContent = 'ou trocar ponta gasta';
      marker.style.background = '#b91c1c';
    }
  }

  function formatProdQty(dosePerHa, ha, unit) {
    const raw = dosePerHa * ha;
    if (unit === 'mL/ha') return raw >= 1000 ? `${fmt(raw / 1000, 2)} L` : `${fmtInt(raw)} mL`;
    if (unit === 'L/ha') return raw < 1 ? `${fmtInt(raw * 1000)} mL` : `${fmt(raw, 2)} L`;
    if (unit === 'g/ha') return raw >= 1000 ? `${fmt(raw / 1000, 2)} kg` : `${fmtInt(raw)} g`;
    if (unit === 'kg/ha') return raw < 1 ? `${fmtInt(raw * 1000)} g` : `${fmt(raw, 2)} kg`;
    return fmt(raw, 2);
  }

  function renderCalda(c) {
    const area = Math.max(0.1, Number(state.areaTalhao) || 15);
    const totalCalda = area * c.vazao;
    const tanquesCheios = Math.floor(totalCalda / c.tanque + 1e-9);
    let parcialL = totalCalda - tanquesCheios * c.tanque;
    if (parcialL < 1) parcialL = 0;
    const parcialHa = parcialL / c.vazao;
    const tempoTotalMin = (area / c.haHoraEfetivo) * 60;

    $('cTotalL').textContent = `${fmtInt(totalCalda)} L`;
    $('cAreaSub').textContent = `para ${fmt(area, 1)} ha`;
    $('cCheios').textContent = `${tanquesCheios}`;
    $('cCheiosHa').textContent = `${fmt(c.haPorTanque, 2)} ha cada`;
    $('cParcialL').textContent = `${fmtInt(parcialL)} L`;
    $('cParcialHa').textContent = `${fmt(parcialHa, 2)} ha restante`;
    $('cTempoTotal').textContent = fmtTimeHM(tempoTotalMin);

    const listEl = $('prodList');
    if (!state.produtos.length) {
      listEl.innerHTML = '<div style="text-align:center;color:var(--muted);padding:14px;font-size:13px;">Nenhum produto cadastrado ainda.</div>';
      return;
    }

    listEl.innerHTML = state.produtos.map(p => `
      <div class="prod-item">
        <div class="prod-top">
          <div>
            <div class="prod-name">${escapeHtml(p.nome)}</div>
            <div class="prod-dose">Dose: ${fmt(p.dose, 2)} ${p.unit}</div>
          </div>
          <div class="prod-actions">
            <button type="button" class="btn-mini" data-edit="${p.id}">Editar</button>
            <button type="button" class="btn-mini del" data-del="${p.id}">Excluir</button>
          </div>
        </div>
        <div class="prod-stats tabular">
          <div class="ps-box">
            <div class="ps-k">1 Tanque (${fmtInt(c.tanque)} L)</div>
            <div class="ps-v">${formatProdQty(p.dose, c.haPorTanque, p.unit)}</div>
          </div>
          <div class="ps-box">
            <div class="ps-k">Arremate (${fmtInt(parcialL)} L)</div>
            <div class="ps-v">${parcialL > 0 ? formatProdQty(p.dose, parcialHa, p.unit) : '—'}</div>
          </div>
          <div class="ps-box">
            <div class="ps-k">Total (${fmt(area, 1)} ha)</div>
            <div class="ps-v">${formatProdQty(p.dose, area, p.unit)}</div>
          </div>
        </div>
      </div>
    `).join('');

    listEl.querySelectorAll('[data-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.edit);
        const p = state.produtos.find(x => x.id === id);
        if (!p) return;
        editingProdId = id;
        $('inProdNome').value = p.nome;
        $('inProdDose').value = p.dose;
        $('inProdUnit').value = p.unit;
        $('prodFormTitle').textContent = 'Editando Produto';
        $('btnSaveProd').textContent = 'Salvar Alteração';
        $('btnCancelEdit').style.display = 'inline-block';
      });
    });

    listEl.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.del);
        state.produtos = state.produtos.filter(x => x.id !== id);
        if (editingProdId === id) resetProdForm();
        renderAll();
      });
    });
  }

  function resetProdForm() {
    editingProdId = null;
    $('inProdNome').value = '';
    $('inProdDose').value = '';
    $('inProdUnit').value = 'L/ha';
    $('prodFormTitle').textContent = 'Adicionar Produto';
    $('btnSaveProd').textContent = 'Adicionar à Receita';
    $('btnCancelEdit').style.display = 'none';
  }

  function renderCopa(c) {
    const tStr = fmtTempoS(c.tempo);
    const { pTop, pMid, pBot, bTop, bMid, bBot } = state.copa;
    const sumPct = pTop + pMid + pBot;
    const sumB = bTop + bMid + bBot;

    $('copaDesc').textContent = `Divide os ${fmt(c.volLadoDistL, 2)} L (${fmtInt(c.volLadoDistMl)} mL) de cada lado em ${tStr} s entre topo, meio e saia.`;
    $('thCopaBico').textContent = `Por Bico (${tStr} s)`;
    $('thCopaTotal').textContent = `Terço (${tStr} s)`;
    $('svgTop').textContent = `${pTop}%`;
    $('svgMid').textContent = `${pMid}%`;
    $('svgBot').textContent = `${pBot}%`;

    const warn = $('copaWarn');
    const msgs = [];
    if (Math.abs(sumPct - 100) > 0.1) msgs.push(`A soma das porcentagens está em ${sumPct}% (ajuste para fechar em 100%).`);
    if (sumB !== c.bicosLado) msgs.push(`A soma de bicos na copa (${sumB}) difere dos bicos por lado (${c.bicosLado}).`);
    if (msgs.length) {
      warn.style.display = 'block';
      warn.textContent = msgs.join(' ');
    } else {
      warn.style.display = 'none';
    }

    const tiers = [
      { nome: 'Topo (Superior)', pct: pTop, b: bTop },
      { nome: 'Meio (Médio)',    pct: pMid, b: bMid },
      { nome: 'Saia (Inferior)', pct: pBot, b: bBot }
    ];

    let html = tiers.map(tr => {
      const volTierMl = c.volLadoDistMl * (tr.pct / 100);
      const volBicoMl = tr.b > 0 ? volTierMl / tr.b : 0;
      const lMinBico = (volBicoMl / 1000 / c.tempo) * 60;
      return `<tr>
        <td><strong>${tr.nome}</strong> (${tr.pct}%)</td>
        <td>${tr.b}</td>
        <td><strong>${fmtInt(volBicoMl)} mL</strong></td>
        <td>${fmtInt(volTierMl)} mL</td>
        <td>${fmt(lMinBico, 3)} L/min</td>
      </tr>`;
    }).join('');

    html += `<tr class="row-highlight">
      <td>Total 1 Lado</td>
      <td>${sumB}</td>
      <td>Média ${fmtInt(c.volBicoDistMl)} mL</td>
      <td>${fmt(c.volLadoDistL, 2)} L</td>
      <td>${fmt(c.vazaoLadoLmin, 2)} L/min</td>
    </tr>`;

    $('copaTableBody').innerHTML = html;
  }

  function renderReferenceTables(c) {
    const tStr = fmtTempoS(c.tempo);
    $('tabVazaoDesc').textContent = `Mantendo rua de ${fmt(c.rua, 1)} m (${c.lados} ${c.lados === 2 ? 'lados' : 'lado'}), tanque de ${fmtInt(c.tanque)} L e ${fmtInt(c.dist)} m em ${tStr} s.`;
    $('thTvBico').textContent = `Bico (${tStr} s)`;
    $('thTvLado').textContent = `Lado (${tStr} s)`;

    const vazoes = [200, 250, 300, 350, 400, 450, 500, 600];
    if (!vazoes.includes(Math.round(c.vazao))) {
      vazoes.push(Math.round(c.vazao));
      vazoes.sort((a, b) => a - b);
    }

    $('tabVazaoBody').innerHTML = vazoes.map(v => {
      const totL = c.areaDistHa * v;
      const ladoL = totL / c.lados;
      const bicoMl = (totL * 1000) / c.totalBicos;
      const lMin = (bicoMl / 1000 / c.tempo) * 60;
      const haT = c.tanque / v;
      const active = Math.abs(v - c.vazao) < 0.5 ? 'row-highlight' : '';
      return `<tr class="${active}">
        <td>${v} L/ha</td>
        <td><strong>${fmtInt(bicoMl)} mL</strong></td>
        <td>${fmt(ladoL, 2)} L</td>
        <td>${fmt(lMin, 3)}</td>
        <td>${fmt(haT, 2)} ha</td>
      </tr>`;
    }).join('');

    $('tabVelDesc').textContent = `A coleta em mL nos ${fmtInt(c.dist)} m continua igual (${fmtInt(c.volBicoDistMl)} mL/bico) — muda apenas o tempo nos ${fmtInt(c.dist)} m e a vazão da ponta em L/min.`;
    $('thVelTempo').textContent = `Tempo ${fmtInt(c.dist)} m`;

    const speeds = [4.0, 4.5, 5.0, 5.5, 6.0, 6.5, 7.0, 7.83];
    $('tabVelBody').innerHTML = speeds.map(sp => {
      const tSec = c.dist / (sp / 3.6);
      const lMin = (c.volBicoDistMl / 1000 / tSec) * 60;
      const haH = ((sp * c.larguraEfetiva) / 10) * (c.efic / 100);
      let badge = '<span class="pill pill-ok">Ideal</span>';
      if (sp < 4.5) badge = '<span class="pill pill-low">Lenta</span>';
      else if (sp > 6.5) badge = '<span class="pill pill-warn">Alta</span>';
      const isNear = Math.abs(sp - c.velKmh) < 0.25 ? 'row-highlight' : '';
      return `<tr class="${isNear}">
        <td>${fmt(sp, sp === 7.83 ? 2 : 1)} km/h</td>
        <td><strong>${fmt(tSec, 1)} s</strong></td>
        <td>${fmt(lMin, 3)} L/min</td>
        <td>${fmt(haH, 2)} ha/h</td>
        <td>${badge}</td>
      </tr>`;
    }).join('');
  }

  function renderPrintSheet(c) {
    const tStr = fmtTempoS(c.tempo);
    const area = Math.max(0.1, Number(state.areaTalhao) || 15);
    const totalCalda = area * c.vazao;
    const cheios = Math.floor(totalCalda / c.tanque + 1e-9);
    let parcialL = totalCalda - cheios * c.tanque;
    if (parcialL < 1) parcialL = 0;
    const parcialHa = parcialL / c.vazao;
    const dataHoje = new Date().toLocaleDateString('pt-BR');

    const prodRows = state.produtos.length
      ? state.produtos.map(p => `
          <tr>
            <td>${escapeHtml(p.nome)}</td>
            <td>${fmt(p.dose, 2)} ${p.unit}</td>
            <td><strong>${formatProdQty(p.dose, c.haPorTanque, p.unit)}</strong></td>
            <td>${parcialL > 0 ? formatProdQty(p.dose, parcialHa, p.unit) : '—'}</td>
            <td>${formatProdQty(p.dose, area, p.unit)}</td>
          </tr>
        `).join('')
      : '<tr><td colspan="5" style="text-align:center;">Sem produtos lançados</td></tr>';

    $('printSheet').innerHTML = `
      <div class="p-head">
        <div>
          <h1>FICHA DE CALIBRAÇÃO — ARBUS CAFÉ</h1>
          <div>Regra da passada: 1 passada = ${fmt(c.rua, 1)} m (${fmt(c.rua / 2, 2)} m/lado) • ${c.lados} ${c.lados === 2 ? 'lados abertos' : 'lado (bordadura)'} • ${c.totalBicos} bicos ativos</div>
        </div>
        <div style="text-align:right;font-size:9.5pt;">
          <strong>Data:</strong> ${dataHoje}<br>
          <strong>Vazão:</strong> ${fmtInt(c.vazao)} L/ha | <strong>Tanque:</strong> ${fmtInt(c.tanque)} L
        </div>
      </div>

      <div class="p-grid">
        <div class="p-box main">
          <div class="p-k">Coleta por Bico (${tStr} s / ${fmtInt(c.dist)} m)</div>
          <div class="p-v">${fmtInt(c.volBicoDistMl)} mL</div>
          <div class="p-s">Tolerância ±5%: ${fmtInt(c.volBicoDistMl * 0.95)}–${fmtInt(c.volBicoDistMl * 1.05)} mL • ${fmt(c.vazaoBicoLmin, 3)} L/min</div>
        </div>
        <div class="p-box">
          <div class="p-k">Coleta por Lado (${c.bicosLado} bicos em ${tStr} s)</div>
          <div class="p-v">${fmt(c.volLadoDistL, 2)} L</div>
          <div class="p-s">${fmtInt(c.volLadoDistMl)} mL • ${fmt(c.vazaoLadoLmin, 2)} L/min</div>
        </div>
        <div class="p-box">
          <div class="p-k">Total Máquina (${c.totalBicos} bicos em ${tStr} s)</div>
          <div class="p-v">${fmt(c.volTotalDistL, 2)} L</div>
          <div class="p-s">${fmtInt(c.volTotalDistMl)} mL • ${fmt(c.vazaoTotalLmin, 2)} L/min</div>
        </div>
      </div>

      <div class="p-sec">
        <h2>1. Parâmetros Operacionais do Trator</h2>
        <table>
          <tr>
            <th>Velocidade Real</th><td>${fmt(c.velKmh, 2)} km/h (${fmtInt(c.dist)} m em ${tStr} s)</td>
            <th>Rendimento / Tanque</th><td><strong>${fmt(c.haPorTanque, 2)} ha</strong> (${fmtInt(c.metrosPorTanque)} m / ${fmt(c.ruasPorTanque, 1)} ruas)</td>
          </tr>
          <tr>
            <th>Tempo Pulverizando / Tanque</th><td>${fmtTimeHM(c.minPorTanque)} contínuos</td>
            <th>Capacidade de Campo</th><td>${fmt(c.haHoraEfetivo, 2)} ha/h efetivo (${c.efic}%) • ${fmt(c.haHoraTeorico, 2)} ha/h teórico</td>
          </tr>
        </table>
      </div>

      <div class="p-sec">
        <h2>2. Receita de Calda — Talhão de ${fmt(area, 1)} ha (${cheios} tanques cheios${parcialL > 0 ? ' + arremate de ' + fmtInt(parcialL) + ' L' : ''})</h2>
        <table>
          <thead>
            <tr>
              <th>Produto</th>
              <th>Dose/ha</th>
              <th>1 Tanque (${fmtInt(c.tanque)} L)</th>
              <th>Arremate (${fmtInt(parcialL)} L)</th>
              <th>Total (${fmt(area, 1)} ha)</th>
            </tr>
          </thead>
          <tbody>${prodRows}</tbody>
        </table>
      </div>

      <div class="p-foot">
        <div class="p-sign">Operador / Tratorista</div>
        <div class="p-sign">Responsável Técnico / Conferência</div>
      </div>
    `;
  }

  function buildWhatsAppText() {
    const c = compute();
    const tStr = fmtTempoS(c.tempo);
    const area = Math.max(0.1, Number(state.areaTalhao) || 15);
    const totalCalda = area * c.vazao;
    const cheios = Math.floor(totalCalda / c.tanque + 1e-9);
    let parcialL = totalCalda - cheios * c.tanque;
    if (parcialL < 1) parcialL = 0;
    const parcialHa = parcialL / c.vazao;

    const lines = [
      '*CALIBRAÇÃO ARBUS CAFÉ*',
      `Vazão: *${fmtInt(c.vazao)} L/ha* | Tanque: *${fmtInt(c.tanque)} L*`,
      `Rua: *${fmt(c.rua, 1)} m* (${c.lados === 2 ? '2 lados = ' + fmt(c.rua, 1) + ' m' : '1 lado = ' + fmt(c.rua / 2, 2) + ' m'})`,
      `Bicos ativos: *${c.totalBicos}* (${c.bicosLado}/lado)`,
      `Velocidade: *${fmt(c.velKmh, 2)} km/h* (${fmtInt(c.dist)} m em ${tStr} s)`,
      '',
      `*COLETA EM ${tStr} SEGUNDOS (${fmtInt(c.dist)} m):*`,
      `• Por bico (iguais): *${fmtInt(c.volBicoDistMl)} mL* (±5%: ${fmtInt(c.volBicoDistMl * 0.95)}–${fmtInt(c.volBicoDistMl * 1.05)} mL)`,
      `• Por lado (${c.bicosLado} bicos): *${fmt(c.volLadoDistL, 2)} L* (${fmtInt(c.volLadoDistMl)} mL)`,
      `• Total máquina: *${fmt(c.volTotalDistL, 2)} L*`,
      `• Vazão/min: ${fmt(c.vazaoBicoLmin, 3)} L/min por bico | ${fmt(c.vazaoTotalLmin, 2)} L/min total`,
      '',
      '*RENDIMENTO DO TRATOR:*',
      `• 1 tanque (${fmtInt(c.tanque)} L): *${fmt(c.haPorTanque, 2)} ha* (${fmtInt(c.metrosPorTanque)} m)`,
      `• Capacidade efetiva: *${fmt(c.haHoraEfetivo, 2)} ha/h*`
    ];

    if (state.produtos.length) {
      lines.push('', `*CALDA — 1 TANQUE (${fmtInt(c.tanque)} L = ${fmt(c.haPorTanque, 2)} ha):*`);
      state.produtos.forEach(p => {
        lines.push(`• ${p.nome}: *${formatProdQty(p.dose, c.haPorTanque, p.unit)}* (${fmt(p.dose, 2)} ${p.unit})`);
      });
      if (parcialL > 0) {
        lines.push(`Talhão ${fmt(area, 1)} ha: ${cheios} tanques + arremate de ${fmtInt(parcialL)} L (${fmt(parcialHa, 2)} ha).`);
      }
    }
    return lines.join('\n');
  }

  // =========================================================================
  // 5. PERFIS OFFLINE (TALHÕES / MÁQUINAS) E BACKUP JSON
  // =========================================================================
  function renderProfilesList() {
    const listEl = $('profilesList');
    if (!profiles.length) {
      listEl.innerHTML = '<div style="text-align:center;color:var(--muted);padding:14px;font-size:13px;">Nenhum perfil salvo ainda. Digite um nome acima e toque em "Salvar Atual".</div>';
      return;
    }

    listEl.innerHTML = profiles.map(pr => `
      <div class="profile-item">
        <div>
          <div class="prod-name">${escapeHtml(pr.name)}</div>
          <div class="profile-meta tabular">${fmtInt(pr.data.vazao)} L/ha • Tanque ${fmtInt(pr.data.tanque)} L • Rua ${fmt(pr.data.rua, 1)} m • ${pr.savedAt}</div>
        </div>
        <div class="prod-actions">
          <button type="button" class="btn-mini" data-load-profile="${pr.id}">Carregar</button>
          <button type="button" class="btn-mini del" data-del-profile="${pr.id}">Excluir</button>
        </div>
      </div>
    `).join('');

    listEl.querySelectorAll('[data-load-profile]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.loadProfile);
        const pr = profiles.find(x => x.id === id);
        if (!pr) return;
        state = normalizeState(JSON.parse(JSON.stringify(pr.data)));
        resetProdForm();
        syncInputsFromState();
        renderAll();
        closeProfilesModal();
        showToast(`Perfil "${pr.name}" carregado!`);
      });
    });

    listEl.querySelectorAll('[data-del-profile]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.delProfile);
        profiles = profiles.filter(x => x.id !== id);
        saveProfiles();
        renderProfilesList();
        showToast('Perfil removido.');
      });
    });
  }

  function openProfilesModal() {
    renderProfilesList();
    $('profilesModal').classList.add('open');
  }

  function closeProfilesModal() {
    $('profilesModal').classList.remove('open');
  }

  function exportBackupJson() {
    const payload = {
      app: 'Calibrador Arbus Café',
      exportedAt: new Date().toISOString(),
      currentState: state,
      profiles
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `arbus-cafe-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Backup JSON baixado!');
  }

  function importBackupJson(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (parsed.currentState) {
          state = normalizeState(parsed.currentState);
        }
        if (Array.isArray(parsed.profiles)) {
          profiles = parsed.profiles;
          saveProfiles();
        }
        syncInputsFromState();
        renderAll();
        renderProfilesList();
        showToast('Backup importado com sucesso!');
      } catch (err) {
        showToast('Arquivo de backup inválido.');
      }
    };
    reader.readAsText(file);
  }

  // =========================================================================
  // 6. PWA: SERVICE WORKER, STATUS OFFLINE E INSTALAÇÃO
  // =========================================================================
  function updateNetworkStatus() {
    const pill = $('offlinePill');
    const txt = $('offlinePillText');
    if (!navigator.onLine) {
      pill.classList.add('is-offline');
      txt.textContent = 'Modo Offline ✓';
    } else {
      pill.classList.remove('is-offline');
      txt.textContent = swReady ? 'Offline Pronto ✓' : '100% Offline';
    }
  }

  function openInstallModal() {
    const body = $('installModalBody');
    const nativeBtn = $('btnNativeInstallModal');
    const isFile = location.protocol === 'file:';
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isAndroid = /android/i.test(navigator.userAgent);

    if (deferredInstallPrompt) {
      nativeBtn.style.display = 'block';
    } else {
      nativeBtn.style.display = 'none';
    }

    let html = '';
    if (isFile) {
      html += `
        <div class="alert-box high">
          <strong>Aberto como arquivo local (file://):</strong> os navegadores só liberam a instalação do app quando aberto em <strong>localhost</strong> ou em um link <strong>HTTPS</strong>.
          <br>No Windows, execute <strong>iniciar-app.bat</strong> ou publique a pasta em um link HTTPS (Netlify / GitHub Pages).
        </div>
      `;
    }

    if (isIos) {
      html += `
        <div class="install-step">
          <strong>iPhone / iPad (Safari):</strong>
          <ol>
            <li>Abra este endereço no navegador <strong>Safari</strong>.</li>
            <li>Toque no botão <strong>Compartilhar</strong> (quadrado com seta para cima).</li>
            <li>Toque em <strong>Adicionar à Tela de Início</strong> e depois em <strong>Adicionar</strong>.</li>
          </ol>
        </div>
      `;
    } else if (isAndroid) {
      html += `
        <div class="install-step">
          <strong>Android (Chrome / Edge):</strong>
          <ol>
            <li>Toque no menu <strong>⋮</strong> no canto superior direito do navegador.</li>
            <li>Selecione <strong>Instalar aplicativo</strong> ou <strong>Adicionar à tela inicial</strong>.</li>
            <li>Confirme em <strong>Instalar</strong>.</li>
          </ol>
        </div>
      `;
    } else {
      html += `
        <div class="install-step">
          <strong>Computador (Chrome / Edge):</strong>
          <ol>
            <li>Clique no ícone de <strong>Instalar</strong> na barra de endereço (à direita) ou no menu <strong>⋮ → Salvar e compartilhar → Instalar página como app</strong>.</li>
            <li>Confirme em <strong>Instalar</strong> para criar o atalho na Área de Trabalho.</li>
          </ol>
        </div>
        <div class="install-step">
          <strong>Celular (Android e iPhone):</strong>
          <ol>
            <li>Acesse o link <strong>HTTPS</strong> deste app no celular.</li>
            <li><strong>Android (Chrome):</strong> toque em <em>⬇ Instalar</em> ou menu <em>⋮ → Instalar aplicativo</em>.</li>
            <li><strong>iPhone (Safari):</strong> toque em <em>Compartilhar → Adicionar à Tela de Início</em>.</li>
          </ol>
        </div>
      `;
    }

    body.innerHTML = html;
    $('installModal').classList.add('open');
  }

  function closeInstallModal() {
    $('installModal').classList.remove('open');
  }

  async function triggerNativeInstall() {
    if (!deferredInstallPrompt) return false;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    if (outcome === 'accepted') {
      $('btnInstall').classList.add('hidden');
      closeInstallModal();
      showToast('App instalado! Agora abre direto sem internet.');
    }
    return true;
  }

  function initPWA() {
    updateNetworkStatus();
    window.addEventListener('online', updateNetworkStatus);
    window.addEventListener('offline', updateNetworkStatus);

    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (isStandalone) {
      $('btnInstall').classList.add('hidden');
    }

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js')
        .then(() => navigator.serviceWorker.ready)
        .then(() => {
          swReady = true;
          updateNetworkStatus();
        })
        .catch(err => console.warn('Service Worker indisponível:', err));
    }

    // Botão nativo de instalação (Android / Chrome / Edge)
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      $('btnInstall').classList.remove('hidden');
      $('btnInstall').textContent = '⬇ Instalar App';
    });

    $('btnInstall').addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        await triggerNativeInstall();
      } else {
        openInstallModal();
      }
    });

    $('btnNativeInstallModal').addEventListener('click', triggerNativeInstall);
    $('btnCloseInstall').addEventListener('click', closeInstallModal);
    $('installModal').addEventListener('click', e => {
      if (e.target === $('installModal')) closeInstallModal();
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      $('btnInstall').classList.add('hidden');
      closeInstallModal();
      showToast('Calibrador Arbus Café instalado!');
    });

    // Dica para iPhone/iPad (Safari não dispara beforeinstallprompt)
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const iosDismissed = localStorage.getItem(IOS_DISMISSED_KEY) === '1';
    if (isIos && !isStandalone && !iosDismissed) {
      $('iosBanner').classList.add('show');
    }
    $('btnCloseIosBanner').addEventListener('click', () => {
      $('iosBanner').classList.remove('show');
      try { localStorage.setItem(IOS_DISMISSED_KEY, '1'); } catch (_) {}
    });
  }

  function activateTab(tabId) {
    const valid = ['cal', 'prov', 'calda', 'copa'];
    if (!valid.includes(tabId)) return;
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tabId}`));
  }

  // =========================================================================
  // 7. EVENTOS
  // =========================================================================
  function bindEvents() {
    // Navegação entre abas
    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        activateTab(btn.dataset.tab);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    // Atalhos da URL (#cal, #prov, #calda, #copa)
    if (location.hash) {
      activateTab(location.hash.replace('#', ''));
    }
    window.addEventListener('hashchange', () => {
      if (location.hash) activateTab(location.hash.replace('#', ''));
    });

    // Alternador 23 s vs 60 s
    $('modeTimeBtn').addEventListener('click', () => { state.displayMode = 'time'; syncInputsFromState(); renderAll(); });
    $('modeMinBtn').addEventListener('click', () => { state.displayMode = 'min'; syncInputsFromState(); renderAll(); });

    // Vazão
    $('inVazao').addEventListener('input', e => {
      state.vazao = Number(e.target.value) || 0;
      $('slVazao').value = Math.min(800, Math.max(150, state.vazao));
      updateChipActive('chipsVazao', state.vazao);
      renderAll();
    });
    $('slVazao').addEventListener('input', e => {
      state.vazao = Number(e.target.value);
      $('inVazao').value = state.vazao;
      updateChipActive('chipsVazao', state.vazao);
      renderAll();
    });
    $('chipsVazao').addEventListener('click', e => {
      if (e.target.dataset.val) { state.vazao = Number(e.target.dataset.val); syncInputsFromState(); renderAll(); }
    });

    // Tanque
    $('inTanque').addEventListener('input', e => {
      state.tanque = Number(e.target.value) || 0;
      $('slTanque').value = Math.min(4000, Math.max(400, state.tanque));
      updateChipActive('chipsTanque', state.tanque);
      renderAll();
    });
    $('slTanque').addEventListener('input', e => {
      state.tanque = Number(e.target.value);
      $('inTanque').value = state.tanque;
      updateChipActive('chipsTanque', state.tanque);
      renderAll();
    });
    $('chipsTanque').addEventListener('click', e => {
      if (e.target.dataset.val) { state.tanque = Number(e.target.dataset.val); syncInputsFromState(); renderAll(); }
    });

    // Rua e Lados
    $('inRua').addEventListener('input', e => {
      state.rua = Number(e.target.value) || 0;
      updateChipActive('chipsRua', state.rua);
      renderAll();
    });
    $('chipsRua').addEventListener('click', e => {
      if (e.target.dataset.val) { state.rua = Number(e.target.dataset.val); syncInputsFromState(); renderAll(); }
    });
    $('btnLados2').addEventListener('click', () => { state.lados = 2; syncInputsFromState(); renderAll(); });
    $('btnLados1').addEventListener('click', () => { state.lados = 1; syncInputsFromState(); renderAll(); });

    // Bicos, Distância, Tempo, Comprimento, Eficiência
    $('inBicosLado').addEventListener('input', e => { state.bicosLado = Math.max(1, Number(e.target.value) || 1); renderAll(); });
    $('inDist').addEventListener('input', e => { state.dist = Math.max(1, Number(e.target.value) || 50); renderAll(); });
    $('inTempo').addEventListener('input', e => { state.tempo = Math.max(1, Number(e.target.value) || 23); renderAll(); });
    $('inCompRua').addEventListener('input', e => { state.compRua = Math.max(10, Number(e.target.value) || 200); renderAll(); });
    $('inEfic').addEventListener('input', e => { state.efic = Number(e.target.value) || 78; $('slEfic').value = state.efic; renderAll(); });
    $('slEfic').addEventListener('input', e => { state.efic = Number(e.target.value); $('inEfic').value = state.efic; renderAll(); });

    // Cronômetro de Campo
    function updateSw() {
      const total = swRunning ? swElapsed + (performance.now() - swStartTs) : swElapsed;
      const secs = total / 1000;
      $('swDisplay').textContent = `${secs.toFixed(1).padStart(4, '0')} s`;
      if (swRunning) swRaf = requestAnimationFrame(updateSw);
    }
    $('swStartStop').addEventListener('click', () => {
      if (!swRunning) {
        swRunning = true;
        swStartTs = performance.now();
        $('swStartStop').textContent = 'Parar';
        $('swStartStop').classList.remove('btn-primary');
        $('swStartStop').classList.add('btn-danger');
        swRaf = requestAnimationFrame(updateSw);
      } else {
        swRunning = false;
        swElapsed += performance.now() - swStartTs;
        cancelAnimationFrame(swRaf);
        $('swStartStop').textContent = 'Continuar';
        $('swStartStop').classList.remove('btn-danger');
        $('swStartStop').classList.add('btn-primary');
        updateSw();
      }
    });
    $('swReset').addEventListener('click', () => {
      swRunning = false;
      swElapsed = 0;
      cancelAnimationFrame(swRaf);
      $('swStartStop').textContent = 'Iniciar';
      $('swStartStop').classList.remove('btn-danger');
      $('swStartStop').classList.add('btn-primary');
      $('swDisplay').textContent = '00.0 s';
    });
    $('swApply').addEventListener('click', () => {
      const total = swRunning ? swElapsed + (performance.now() - swStartTs) : swElapsed;
      const secs = Math.round((total / 1000) * 10) / 10;
      if (secs < 2) { showToast('Cronometre ao menos 2 segundos.'); return; }
      state.tempo = secs;
      syncInputsFromState();
      renderAll();
      showToast(`Tempo atualizado para ${fmt(secs, 1)} s!`);
    });

    // Proveta
    $('provModeFast').addEventListener('click', () => { state.provMode = 'fast'; syncInputsFromState(); renderAll(); });
    $('provModeEach').addEventListener('click', () => { state.provMode = 'each'; syncInputsFromState(); renderAll(); });
    $('provType').addEventListener('change', e => {
      state.provType = e.target.value;
      const c = compute();
      state.provVal = Math.round(state.provType === 'bico' ? c.volBicoDistMl : c.volLadoDistMl);
      syncInputsFromState();
      renderAll();
    });
    $('provVal').addEventListener('input', e => { state.provVal = Number(e.target.value) || 0; renderAll(); });
    $('btnFillTarget').addEventListener('click', () => {
      const c = compute();
      state.bicosMedidos = Array(c.bicosLado).fill(Math.round(c.volBicoDistMl));
      renderAll();
    });
    $('btnClearBicos').addEventListener('click', () => {
      const c = compute();
      state.bicosMedidos = Array(c.bicosLado).fill(0);
      renderAll();
    });

    // Calda & Produtos
    $('inArea').addEventListener('input', e => { state.areaTalhao = Number(e.target.value) || 0; renderAll(); });
    $('btnSaveProd').addEventListener('click', () => {
      const nome = $('inProdNome').value.trim();
      const dose = Number($('inProdDose').value);
      const unit = $('inProdUnit').value;
      if (!nome || !(dose > 0)) { showToast('Informe o nome e uma dose maior que zero.'); return; }
      if (editingProdId !== null) {
        const p = state.produtos.find(x => x.id === editingProdId);
        if (p) { p.nome = nome; p.dose = dose; p.unit = unit; }
        showToast('Produto atualizado!');
      } else {
        state.produtos.push({ id: Date.now(), nome, dose, unit });
        showToast('Produto adicionado!');
      }
      resetProdForm();
      renderAll();
    });
    $('btnCancelEdit').addEventListener('click', resetProdForm);

    // Copa
    $('copaPresets').addEventListener('click', e => {
      if (!e.target.dataset.p) return;
      document.querySelectorAll('#copaPresets .chip').forEach(b => b.classList.remove('active'));
      e.target.classList.add('active');
      const [p1, p2, p3] = e.target.dataset.p.split(',').map(Number);
      state.copa.pTop = p1;
      state.copa.pMid = p2;
      state.copa.pBot = p3;
      syncInputsFromState();
      renderAll();
    });
    ['cPctTop', 'cPctMid', 'cPctBot', 'cBTop', 'cBMid', 'cBBot'].forEach(id => {
      $(id).addEventListener('input', () => {
        state.copa.pTop = Number($('cPctTop').value) || 0;
        state.copa.pMid = Number($('cPctMid').value) || 0;
        state.copa.pBot = Number($('cPctBot').value) || 0;
        state.copa.bTop = Number($('cBTop').value) || 0;
        state.copa.bMid = Number($('cBMid').value) || 0;
        state.copa.bBot = Number($('cBBot').value) || 0;
        renderAll();
      });
    });

    // Perfis Offline Modal
    $('btnProfiles').addEventListener('click', openProfilesModal);
    $('btnCloseProfiles').addEventListener('click', closeProfilesModal);
    $('profilesModal').addEventListener('click', e => {
      if (e.target === $('profilesModal')) closeProfilesModal();
    });
    $('btnSaveProfile').addEventListener('click', () => {
      const name = $('inProfileName').value.trim();
      if (!name) { showToast('Digite um nome para o perfil.'); return; }
      profiles.unshift({
        id: Date.now(),
        name,
        savedAt: new Date().toLocaleDateString('pt-BR'),
        data: JSON.parse(JSON.stringify(state))
      });
      saveProfiles();
      $('inProfileName').value = '';
      renderProfilesList();
      showToast(`Perfil "${name}" salvo offline!`);
    });
    $('btnExportBackup').addEventListener('click', exportBackupJson);
    $('btnImportBackup').addEventListener('click', () => $('inImportFile').click());
    $('inImportFile').addEventListener('change', e => {
      const file = e.target.files && e.target.files[0];
      if (file) importBackupJson(file);
      e.target.value = '';
    });

    // Ações do topo (WhatsApp, Imprimir A4, Resetar em 2 toques)
    $('btnWhatsApp').addEventListener('click', () => copyTextSafe(buildWhatsAppText()));
    $('btnPrint').addEventListener('click', () => {
      try { window.print(); } catch (err) { showToast('Impressão indisponível neste dispositivo.'); }
    });
    $('btnReset').addEventListener('click', () => {
      const btn = $('btnReset');
      if (!btn.classList.contains('confirm')) {
        btn.classList.add('confirm');
        btn.textContent = 'Confirmar?';
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          btn.classList.remove('confirm');
          btn.textContent = 'Resetar';
        }, 3000);
      } else {
        clearTimeout(resetTimer);
        btn.classList.remove('confirm');
        btn.textContent = 'Resetar';
        state = JSON.parse(JSON.stringify(DEFAULTS));
        resetProdForm();
        syncInputsFromState();
        renderAll();
        showToast('Padrões restaurados!');
      }
    });
  }

  // Inicialização
  syncInputsFromState();
  bindEvents();
  renderAll();
  initPWA();
})();
