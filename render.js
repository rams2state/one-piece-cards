// render.js — set overview, set-detail drill-down (history-based back
// navigation), list/grid rendering, filtering/sorting.
//
// REBUILT 2026-10-13 for speed: every row and tile used to carry TWO full
// JSON copies of its card inside inline onclick='...' attributes (several
// MB of HTML for ~1,300 cards, re-parsed on every click). Rows now carry
// only a short data-key; one delegated click listener on #cardView looks
// the card up in CARD_BY_KEY. Same markup/classes otherwise, so the look
// is unchanged.

// ─── LOAD DATA ───────────────────────────────────────────────────────────────
function loadCards(cards) {
  ALL_CARDS = cards.filter(c => c.setId || c.name);
  for (const k of Object.keys(_setNameById)) delete _setNameById[k];   // rebuilt for the new data
  CARD_BY_KEY = new Map(ALL_CARDS.map(c => [domKey(c), c]));
  updateStats();
  populateFilters();
  document.getElementById('toolbar').style.display = '';
  document.getElementById('noDataState').style.display = 'none';
  document.getElementById('loadingState').style.display = 'none';
  document.getElementById('cardView').style.display = '';
  updateCollectionValue();
  showQuickRow();
  if (READ_ONLY_SHARE) {
    if (!showOwnedOnly) toggleOwnedFilter();
    setView('grid');
  } else {
    setView(currentView || 'list');
  }
}

// ─── READ-ONLY SHARE UI ──────────────────────────────────────────────────────
function applyReadOnlyShareUI() {
  const headerBtnRow = document.getElementById('headerBtnRow');
  if (headerBtnRow) headerBtnRow.style.display = 'none';
  const versionReadOnly = document.getElementById('appVersionReadOnly');
  if (versionReadOnly) versionReadOnly.textContent = 'v' + APP_VERSION;
  document.body.classList.add('read-only-share');
}
window.applyReadOnlyShareUI = applyReadOnlyShareUI;

function updateStats() {
  document.getElementById('statCards').textContent = ALL_CARDS.length.toLocaleString();
}

function populateFilters() {
  // CHANGED 2026-11-02 (Jordan): one Promo entry instead of several, plus
  // SP and TR entries so those cards are one pick away (see rarityBucket).
  const rarCounts = {};
  for (const c of ALL_CARDS) { const b = rarityBucket(c); if (b) rarCounts[b] = (rarCounts[b] || 0) + 1; }
  const rarities = Object.keys(rarCounts).sort((a, b) => rarityRank(a) - rarityRank(b));
  const rarEl = document.getElementById('rarityFilter');
  const prevRar = rarEl.value;
  rarEl.innerHTML = '<option value="">All Rarities</option>' +
    rarities.map(r => `<option value="${escapeHtml(r)}">${escapeHtml(RARITY_DISPLAY[r] || r)} (${rarCounts[r]})</option>`).join('');
  rarEl.value = rarities.includes(prevRar) ? prevRar : '';

  // Colors exist only in the English data (hidden for Japanese).
  const colorEl = document.getElementById('eraFilter');
  const colors = [...new Set(ALL_CARDS.map(c => c.color).filter(Boolean))].sort();
  colorEl.innerHTML = '<option value="">All Colors</option>' +
    colors.map(cl => `<option value="${escapeHtml(cl)}">${escapeHtml(cl)}</option>`).join('');
  colorEl.style.display = colors.length ? '' : 'none';
  const colorM = document.getElementById('eraFilterM');
  if (colorM) colorM.style.display = colors.length ? '' : 'none';

  // Print type filter (SP, Manga, Alt Art, TR...) -- ADDED 2026-10-19.
  const printEl = document.getElementById('printFilter');
  const counts = {};
  for (const c of ALL_CARDS) counts[c.print] = (counts[c.print] || 0) + 1;
  printEl.innerHTML = '<option value="">All Prints</option>' +
    PRINT_ORDER.filter(t => counts[t]).map(t => `<option value="${t}">${PRINT_LABEL[t]} (${counts[t]})</option>`).join('');
  printEl.value = '';
  colorEl.value = '';
  syncMobileFilters();
}

function isFiltersActive() {
  const search = document.getElementById('search').value;
  const color = document.getElementById('eraFilter').value;
  const print = document.getElementById('printFilter').value;
  const rarity = document.getElementById('rarityFilter').value;
  const sort = document.getElementById('sortBy').value;
  return search || color || print || rarity || sort !== 'date-desc' || showOwnedOnly || !!_trendMode;
}

function updateResetBtn() {
  const show = isFiltersActive();
  ['resetBtn', 'resetBtnM'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.opacity = show ? '1' : '0.4';
    el.style.borderColor = show ? '#f87171' : '';
    el.style.color = show ? '#f87171' : '';
    el.style.background = show ? '#f8717112' : '';
  });
}

function showQuickRow() {
  const qr = document.getElementById('quickRow');
  if (qr) qr.classList.add('visible');
}

function resetFilters() {
  document.getElementById('search').value = '';
  document.getElementById('searchWrap').classList.remove('has-text');
  document.getElementById('eraFilter').value = '';
  document.getElementById('printFilter').value = '';
  document.getElementById('rarityFilter').value = '';
  document.getElementById('sortBy').value = 'date-desc';   // 2026-12-30: newest first by default
  ['eraFilterM', 'printFilterM', 'rarityFilterM', 'sortByM'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = id === 'sortByM' ? 'date-desc' : '';
  });
  if (showOwnedOnly && !READ_ONLY_SHARE) toggleOwnedFilter();
  if (_trendMode) {
    _trendMode = null;
    ['btnGainers', 'btnDrops', 'btnGainersM', 'btnDropsM'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('active-gainers', 'active-drops');
    });
    updateNowBtn();
  }
  if (currentView === 'grid' && !READ_ONLY_SHARE) applyViewState('list');
  updateResetBtn();
  if (_activeSet) {
    history.back();
  } else {
    render();
  }
}

// ─── FILTER + SORT ───────────────────────────────────────────────────────────
const normalizeSearchText = s => (s || '').toLowerCase();

function getFiltered() {
  const q = normalizeSearchText(document.getElementById('search').value.trim());
  const color = document.getElementById('eraFilter').value;
  const print = document.getElementById('printFilter').value;
  const rarity = document.getElementById('rarityFilter').value;
  const sort = document.getElementById('sortBy').value;
  const owned = showOwnedOnly ? getOwnedMap() : null;

  let cards = ALL_CARDS.filter(c => {
    if (owned && !owned[cardKey(c)]) return false;
    if (color && c.color !== color) return false;
    if (print && c.print !== print) return false;
    if (rarity && rarityBucket(c) !== rarity) return false;
    if (q) {
      if (!c._hay) c._hay = normalizeSearchText(`${c.rawName || c.name} ${c.set} ${c.setId} ${c.rarity} ${c.cardType} ${c.cardId}`);
      if (!c._hay.includes(q)) return false;
    }
    return true;
  });

  const setGroupKey = c => groupSet(c) || '';
  cards.sort((a, b) => {
    if (sort === 'date-asc') {
      return setSortIndex(groupSet(a)) - setSortIndex(groupSet(b))
        || setGroupKey(a).localeCompare(setGroupKey(b))
        || (isPromoCard(a) - isPromoCard(b))
        || cardNumSort(a, b);
    }
    if (sort === 'date-desc') {
      return setRankDesc(groupSet(a)) - setRankDesc(groupSet(b))
        || setGroupKey(b).localeCompare(setGroupKey(a))
        || (isPromoCard(a) - isPromoCard(b))
        || cardNumSort(b, a);
    }
    if (sort === 'price-desc') return priceVal(b.price) - priceVal(a.price);
    if (sort === 'price-asc') {
      const av = priceVal(a.price), bv = priceVal(b.price);
      if (av < 0 && bv < 0) return 0;
      if (av < 0) return 1;
      if (bv < 0) return -1;
      return av - bv;
    }
    if (sort === 'recent-purchase') return ownedAddedAt(b) - ownedAddedAt(a);
    return 0;
  });

  return cards;
}

let _activeSet = null; // { setId } or null
let _trendMode = null;

function toggleNow() {
  if (!_trendMode) setTrend('gainers');
  else if (_trendMode === 'gainers') setTrend('drops');
  else setTrend(null);
}

function updateNowBtn() {
  ['btnNow', 'btnNowDesktop'].forEach(id => {
    const btn = document.getElementById(id);
    if (!btn) return;
    if (_trendMode === 'gainers') {
      btn.textContent = '📈 Gainers'; btn.classList.add('active-gainers'); btn.classList.remove('active-drops');
    } else if (_trendMode === 'drops') {
      btn.textContent = '📉 Losers'; btn.classList.add('active-drops'); btn.classList.remove('active-gainers');
    } else {
      btn.textContent = '⚡ Now'; btn.classList.remove('active-gainers', 'active-drops');
    }
  });
}

function setTrend(mode) {
  if (mode === null || _trendMode === mode) {
    _trendMode = null;
    ['btnGainers', 'btnDrops', 'btnGainersM', 'btnDropsM'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('active-gainers', 'active-drops');
    });
  } else {
    _trendMode = mode;
    _activeSet = null;
    if (currentView === 'grid') applyViewState('list');
    ['btnGainers', 'btnGainersM'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle('active-gainers', mode === 'gainers');
      el.classList.remove('active-drops');
    });
    ['btnDrops', 'btnDropsM'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle('active-drops', mode === 'drops');
      el.classList.remove('active-gainers');
    });
  }
  updateNowBtn();
  render();
}

// Same-number prints (base, parallel, alt-art, manga, reprint) sort
// deterministically: base first, then by suffix (_p1, _p2, _r1...), so
// every print of a card is grouped and always in the same order.
function cardNumSort(a, b) {
  const parse = id => { const m = (id || '').match(/-(\d+)/); return m ? parseInt(m[1], 10) : 0; };
  const numA = parse(a.cardId), numB = parse(b.cardId);
  if (numA !== numB) return numA - numB;
  const suffix = id => { const m = (id || '').match(/_(p|r)(\d+)$/i); return m ? [m[1].toLowerCase(), parseInt(m[2], 10)] : ['', 0]; };
  const [typeA, ordA] = suffix(a.cardId);
  const [typeB, ordB] = suffix(b.cardId);
  if (typeA !== typeB) return typeA.localeCompare(typeB);
  if (ordA !== ordB) return ordA - ordB;
  return (a.rawName || '').localeCompare(b.rawName || '');
}

// Short print-variant label for a row ("Alt Art", "Manga", ...).
function printBadge(c) {
  return c.print && c.print !== 'base' ? (PRINT_LABEL[c.print] || '') : '';
}

// ADDED 2026-10-16: set code in front of the set name ("OP-17 · The
// World's Strongest Warriors") on grid tiles, grid section headers and
// flat-list rows, so you can tell which set a card is from at a glance.
// DON!! and promo tiles already read clearly, so they keep just the name.
function setLabel(setId, setName) {
  if (!setId || setId === 'DON' || setId === 'OP-PR' || setId === setName) return setName || setId || '';
  return `${setId} · ${setName}`;
}

// ─── SHARED ROW / TILE MARKUP ────────────────────────────────────────────────
function thumbHtml(c) {
  return c.pic
    ? `<img class="crow-thumb" src="${escapeHtml(c.pic)}" alt="" loading="lazy" decoding="async" referrerpolicy="origin" onerror="this.style.display='none'">`
    : `<div class="crow-thumb-empty">?</div>`;
}
// ADDED 2026-11-06 (Jordan): every card in Promotion Cards gets a "Promo"
// pill next to its real rarity (event versions of set cards keep their
// original rarity, e.g. a Regionals ST01-015 is still a C).
function promoPillNeeded(c) {
  return c.setId === 'OP-PR' && c.print !== 'promo' && !/^(P|PR)$/i.test(c.rarity || '');
}
function badgeHtml(c) {
  const b = printBadge(c);
  const promo = promoPillNeeded(c) ? '<span class="crow-print-badge print-promo">Promo</span>' : '';
  return (b ? `<span class="crow-print-badge print-${c.print}">${b}</span>` : '') + promo;
}
// Rarity + print pills drawn over the card image in grid view.
function tilePillsHtml(c) {
  const r = c.rarity ? `<span class="tile-pill tile-pill--rarity" style="--pill:${rarityColor(c.rarity)}">${escapeHtml(c.rarity)}</span>` : '';
  const b = printBadge(c);
  const p = (b ? `<span class="tile-pill print-${c.print}">${b}</span>` : '') +
            (promoPillNeeded(c) ? '<span class="tile-pill print-promo">Promo</span>' : '');
  return r || p ? `<div class="tile-pills">${r}${p}</div>` : '';
}
function priceText(c) { return c.price !== 'N/A' ? c.price : '—'; }

// "#022" for a card from the set being viewed; the full number for a
// reprint from another set (e.g. an EB04 SP inside a Japanese OP-17 list).
function shortNum(c) {
  // CHANGED 2026-11-24: promos now sit inside sets -- "#061" only when the
  // number is from the set on screen, else the full number (P-061, OP05-091).
  const m = (c.cardId || '').match(/((?:OP|EB|ST|PRB|P)\d{0,2})-(\d{3})/i);
  if (m && c.lang !== 'jp') {
    const pre = m[1].toUpperCase();
    if (pre === 'P') return 'P-' + m[2];
    return groupSet(c).replace('-', '').toUpperCase().includes(pre) ? '#' + m[2] : pre + '-' + m[2];
  }
  const num = (c.cardId || '').replace(/_(p|r)\d+$/i, '');
  if (c.lang === 'jp' && !num.startsWith((c.setId || '').replace('-', ''))) return num;
  return num.replace(/^[A-Z0-9]+-/, '#');
}

// opts: { rank, numCol, extraPriceHtml, showChange }
function rowHtml(c, opts = {}) {
  const owned = isOwned(c);
  const key = domKey(c);
  const mid = opts.numCol
    ? `<span class="crow-num">${escapeHtml(shortNum(c))}</span>
       <span class="crow-name">${escapeHtml(c.name || '—')}${badgeHtml(c)}</span>`
    : `<div style="flex:1;min-width:0;">
        <div class="crow-name">${escapeHtml(c.name || '—')}${badgeHtml(c)}</div>
        <div class="crow-set">${escapeHtml(setLabel(c.setId, c.set))}</div>
      </div>`;
  return `<div class="card-row${owned ? ' owned' : ''}" id="row-${key}" data-key="${key}">
      ${opts.rank ? `<span class="trend-rank">${opts.rank}</span>` : ''}
      <div class="crow-check${owned ? ' owned' : ''}" data-act="own">${owned ? '✓' : ''}</div>
      ${thumbHtml(c)}
      ${mid}
      <div class="crow-price-wrap">
        <span class="crow-price">${priceText(c)}</span>${staleWarningIcon(c)}${opts.showChange ? priceChangeBadge(c) : ''}
        ${opts.extraPriceHtml || ''}
        ${jpMarketLine(c)}
        ${seventyPercentBadgeHtml(c)}
      </div>
    </div>`;
}

function renderTileHtml(c) {
  const owned = isOwned(c);
  const key = domKey(c);
  const imgTag = c.pic
    ? `<img src="${escapeHtml(c.pic)}" alt="" loading="lazy" decoding="async" referrerpolicy="origin" onerror="this.style.background='var(--panel2)';this.removeAttribute('src')">`
    : `<div style="aspect-ratio:2.5/3.5;background:var(--panel2);display:flex;align-items:center;justify-content:center;color:var(--dim);font-size:12px;">No Image</div>`;
  return `<div class="card-tile${owned ? ' owned' : ''}" id="tile-${key}" data-key="${key}">
      ${imgTag}
      ${tilePillsHtml(c)}
      <div class="tile-check" data-act="own">${owned ? '✓' : ''}</div>
      <div class="tile-info">
        <div class="tile-name" title="${escapeHtml(c.name || '')}">${escapeHtml(c.name || '—')}</div>
        <div class="tile-set" title="${escapeHtml(setLabel(c.setId, c.set))}">${escapeHtml(setLabel(c.setId, c.set))}</div>
        <div class="tile-footer">
          <div class="tile-price-row"><span class="tile-price">${priceText(c)}</span>${staleWarningIcon(c)}${seventyPercentBadgeHtml(c)}${priceChangeBadge(c)}</div>
          ${jpMarketLine(c, 'jp-market jp-market--tile')}
        </div>
      </div>
    </div>`;
}

// One listener for every row, tile, owned-check and set tile in the view.
document.getElementById('cardView').addEventListener('click', e => {
  const setTile = e.target.closest('[data-set]');
  if (setTile) { openSetDetail(setTile.dataset.set); return; }
  const host = e.target.closest('[data-key]');
  if (!host) return;
  const c = CARD_BY_KEY.get(host.dataset.key);
  if (!c) return;
  if (e.target.closest('[data-act="own"]')) handleToggle(c);
  else openModal(c);
});

// ─── TREND (GAINERS / LOSERS) ────────────────────────────────────────────────
function renderTrend(el) {
  const MIN_PRICE = 2.00;
  const withChange = [];
  for (const c of getFiltered()) {
    const cv = priceVal(c.price), pv = getPriceNDaysAgo(c);
    if (cv > 0 && pv !== null && Math.max(cv, pv) >= MIN_PRICE) {
      withChange.push({ c, delta: cv - pv, pct: (cv - pv) / pv * 100, pv });
    }
  }
  const emptyMsg = t => `<div class="empty"><div class="display">${t}</div><p>Prices need about a week of daily runs before movement shows up.</p></div>`;
  if (withChange.length === 0) { el.innerHTML = emptyMsg('No price changes yet'); return; }
  const TOP_N = 25;
  let sorted, title, titleColor, subtitle;
  if (_trendMode === 'gainers') {
    sorted = withChange.filter(x => x.delta > 0).sort((a, b) => b.delta - a.delta || b.pct - a.pct).slice(0, TOP_N);
    title = '📈 Top Gainers'; titleColor = '#4ade80';
    subtitle = `Top ${sorted.length} biggest price increases (min $${MIN_PRICE} card)`;
  } else {
    sorted = withChange.filter(x => x.delta < 0).sort((a, b) => a.delta - b.delta || a.pct - b.pct).slice(0, TOP_N);
    title = '📉 Top Losers'; titleColor = '#f87171';
    subtitle = `Top ${sorted.length} biggest price decreases (min $${MIN_PRICE} card)`;
  }
  if (sorted.length === 0) { el.innerHTML = emptyMsg(_trendMode === 'gainers' ? 'No gainers yet' : 'No losers yet'); return; }
  _setDetailOrder = sorted.map(x => x.c);
  let html = `<div class="trend-section">
    <div class="trend-header">
      <div class="trend-title" style="color:${titleColor};">${title}</div>
      <div class="trend-sub">${subtitle}</div>
    </div>`;
  sorted.forEach((x, i) => {
    const sign = x.delta >= 0 ? '+' : '';
    const cls = x.delta >= 0 ? 'price-up' : 'price-down';
    const arrow = x.delta >= 0 ? '↑' : '↓';
    const extra = `<div style="font-size:10px;color:var(--dim);text-align:right;">was $${x.pv.toFixed(2)} (7d ago)</div>
      <span class="price-change ${cls}"><span class="price-change-period">7D</span> ${arrow} ${sign}$${Math.abs(x.delta).toFixed(2)} (${sign}${x.pct.toFixed(1)}%)</span>`;
    html += rowHtml(x.c, { rank: i + 1, extraPriceHtml: extra });
  });
  el.innerHTML = html + `</div>`;
}

// Long flat lists (e.g. "price high to low" over every card) are capped so
// the page stays fast; search or filter to narrow further.
const FLAT_CAP = 300;
function capNote(total) {
  return total > FLAT_CAP
    ? `<div class="empty" style="padding:18px 0;"><p>Showing the top ${FLAT_CAP} of ${total}. Search or filter to narrow it down.</p></div>`
    : '';
}

function renderFlatList(cards, el, title) {
  _setDetailOrder = cards.slice(0, FLAT_CAP);
  let html = `<div class="trend-section">
    <div class="trend-header">
      <div class="trend-title">${title}</div>
      <div class="trend-sub">${cards.length} card${cards.length !== 1 ? 's' : ''}</div>
    </div>`;
  _setDetailOrder.forEach((c, i) => { html += rowHtml(c, { rank: i + 1 }); });
  el.innerHTML = html + capNote(cards.length) + `</div>`;
}

const FLAT_SORTS = new Set(['price-desc', 'price-asc', 'recent-purchase']);
const FLAT_SORT_TITLES = {
  'price-desc': 'Price: High to Low',
  'price-asc': 'Price: Low to High',
  'recent-purchase': 'Recent Purchases',
};

let _renderPending = false;
let _lastRenderedSet = null;
function render() {
  if (_renderPending) return;
  _renderPending = true;
  requestAnimationFrame(_doRender);
}
function _doRender() {
  _renderPending = false;
  if (!ALL_CARDS.length) return;
  updateResetBtn();
  const el = document.getElementById('cardView');
  if (_trendMode && currentView !== 'grid') { _lastRenderedSet = null; renderTrend(el); return; }
  const cards = getFiltered();
  if (cards.length === 0) {
    el.innerHTML = `<div class="empty"><div class="display">No cards found</div><p>Try adjusting your search or filters.</p></div>`;
    _activeSet = null;
    _lastRenderedSet = null;
    return;
  }
  if (currentView === 'grid') {
    _setDetailOrder = null;
    _lastRenderedSet = null;
    if (_activeSet) {
      const gridCards = cards.filter(c => groupSet(c) === _activeSet.setId);
      renderGrid(gridCards.length > 0 ? gridCards : cards, el);
    } else {
      const q = document.getElementById('search').value.trim();
      const hasFilter = !!q || !!document.getElementById('eraFilter').value ||
        !!document.getElementById('printFilter').value ||
        !!document.getElementById('rarityFilter').value || showOwnedOnly;
      if (!hasFilter) {
        el.innerHTML = `<div class="empty"><div class="display">Search to explore</div><p>Type a card name, number or set — or apply a filter — to see results in grid view.</p></div>`;
      } else {
        const sortValueGrid = document.getElementById('sortBy').value;
        if (FLAT_SORTS.has(sortValueGrid)) renderGridFlat(cards, el, FLAT_SORT_TITLES[sortValueGrid]);
        else renderGrid(cards, el);
      }
    }
    return;
  }
  const sortValue = document.getElementById('sortBy').value;
  if (FLAT_SORTS.has(sortValue) && !_activeSet) {
    _lastRenderedSet = null;
    renderFlatList(cards, el, FLAT_SORT_TITLES[sortValue]);
    return;
  }
  if (_activeSet) {
    const setCards = cards.filter(c => groupSet(c) === _activeSet.setId);
    if (setCards.length > 0) {
      const setKey = LANG + ':' + _activeSet.setId;
      if (_lastRenderedSet === setKey) {
        filterSetDetailInPlace(setCards);
      } else {
        _lastRenderedSet = setKey;
        renderSetDetail(setCards, el);
      }
      return;
    }
    _activeSet = null;
  }
  _lastRenderedSet = null;
  _setDetailOrder = null;
  renderSetOverview(cards, el);
}

function filterSetDetailInPlace(visibleCards) {
  const visibleKeys = new Set(visibleCards.map(domKey));
  const el = document.getElementById('cardView');
  el.querySelectorAll('.card-row[data-key]').forEach(row => {
    row.style.display = visibleKeys.has(row.dataset.key) ? '' : 'none';
  });
  el.querySelectorAll('.rarity-group').forEach(group => {
    const hasVisible = [...group.querySelectorAll('.card-row')].some(r => r.style.display !== 'none');
    group.style.display = hasVisible ? '' : 'none';
  });
}

// Re-applies owned checkmarks to whatever is on screen (used after a
// remote sync changes the owned list).
function refreshOwnedMarks() {
  document.querySelectorAll('#cardView [data-key]').forEach(host => {
    const c = CARD_BY_KEY.get(host.dataset.key);
    if (c) markOwned(c);
  });
}

// ─── SET GROUPING ────────────────────────────────────────────────────────────
// ADDED 2026-11-24 (Jordan): promos live at the end of the set they belong
// to (site_data.promo_homes) instead of one Promotion Cards tile.
// Newest-first rank that still keeps Promotion Cards and DON!! at the end.
function setRankDesc(sid) {
  if (sid === 'OP-PR') return 1e6;
  if (sid === 'DON') return 1e6 + 1;
  return -setSortIndex(sid);
}
function isPromoCard(c) { return c.setId === 'OP-PR' ? 1 : 0; }
function groupSet(c) { return c.setId === 'OP-PR' && c.home ? c.home : c.setId; }
const _setNameById = {};
function buildSetGroups(cards) {
  const bySet = {};
  const setOrder = [];
  if (!_setNameById._built) {
    for (const c of ALL_CARDS) if (c.setId && !_setNameById[c.setId]) _setNameById[c.setId] = c.set;
    _setNameById._built = true;
  }
  for (const c of cards) {
    const sid = groupSet(c) || 'Unknown';
    if (!bySet[sid]) { bySet[sid] = { setName: _setNameById[sid] || c.set, cards: [], promos: 0 }; setOrder.push(sid); }
    bySet[sid].cards.push(c);
    if (isPromoCard(c) && sid !== 'OP-PR') bySet[sid].promos++;
  }
  // FIXED 2026-11-08: "Set Order (Reversed)" now flips the set tiles too (newest first)
  const rev = (document.getElementById('sortBy') || {}).value === 'date-desc';
  setOrder.sort((a, b) => rev ? setRankDesc(a) - setRankDesc(b) : setSortIndex(a) - setSortIndex(b));
  return { bySet, setOrder };
}

function rarityPillsForCards(cards) {
  const counts = {};
  for (const c of cards) {
    const r = c.rarity || 'Unknown';
    counts[r] = (counts[r] || 0) + 1;
  }
  return Object.keys(counts).sort((a, b) => rarityRank(a) - rarityRank(b)).map(r => {
    const color = rarityColor(r);
    return `<span class="set-ov-pill" style="background:${color}22;color:${color};">${counts[r]} ${escapeHtml(r)}</span>`;
  }).join('');
}

function renderSetOverview(cards, el) {
  const { bySet, setOrder } = buildSetGroups(cards);
  const mainSets = setOrder.filter(sid => !isStarterSet(sid));
  const starterSets = setOrder.filter(sid => isStarterSet(sid));

  function renderSection(title, sets) {
    if (sets.length === 0) return '';
    const total = sets.reduce((sum, sid) => sum + bySet[sid].cards.length, 0);
    let html = `<div class="era-section">
      <div class="era-header">
        <div class="era-title">${title}</div>
        <div class="era-count">${total} card${total !== 1 ? 's' : ''}</div>
      </div>
      <div class="set-overview-grid">`;
    for (const sid of sets) {
      const data = bySet[sid];
      const setTotal = data.cards.length;
      html += `<div class="set-ov-card" data-set="${escapeHtml(sid)}">
        <div class="set-ov-top">
          <span class="set-ov-code">${escapeHtml(sid)}</span>
          <span class="set-ov-year"></span>
        </div>
        <div class="set-ov-name-row">
          <div class="set-ov-name">${escapeHtml(data.setName)}</div>
        </div>
        <div class="set-ov-total">${[setTotal - data.promos ? `${setTotal - data.promos} card${setTotal - data.promos !== 1 ? 's' : ''}` : '', data.promos ? `${data.promos} promo${data.promos !== 1 ? 's' : ''}` : ''].filter(Boolean).join(' + ')}</div>
        <div class="set-ov-pills">${rarityPillsForCards(data.cards)}</div>
      </div>`;
    }
    return html + `</div></div>`;
  }

  // CHANGED 2026-11-06 (Jordan): one list in release order -- starter
  // decks sit with the boosters released around them, DON!! last (the
  // order comes from the data file, see site_data.ordered_sets).
  el.innerHTML = renderSection('Sets & Decks', setOrder);
}

function openSetDetail(setId) {
  sessionStorage.setItem('overviewScroll', window.scrollY);
  history.pushState({ setDetail: true }, '');
  _lastRenderedSet = null;
  _activeSet = { setId };
  render();
  window.scrollTo(0, 0);
}

function renderSetDetail(cards, el) {
  const setId = _activeSet.setId;
  const setName = _setNameById[setId] || cards[0]?.set || setId;
  const byRarity = {};
  const promos = setId === 'OP-PR' ? [] : cards.filter(c => isPromoCard(c));
  for (const c of cards) {
    if (setId !== 'OP-PR' && isPromoCard(c)) continue;
    const r = c.rarity || 'Unknown';
    (byRarity[r] = byRarity[r] || []).push(c);
  }
  const rarityOrder = Object.keys(byRarity).sort((a, b) => rarityRank(a) - rarityRank(b));

  let html = `<div class="set-detail-header">
    <button class="set-detail-back" onclick="history.back()">← All Sets</button>
    <div class="set-detail-info">
      <div class="set-detail-era">${escapeHtml(setId)} · ${cards.length - promos.length} cards${promos.length ? ` + ${promos.length} promos` : ''}</div>
      <div class="set-detail-name-row">
        <div class="set-detail-name">${escapeHtml(setName)}</div>
      </div>
    </div>
  </div>`;

  const onScreenOrder = [];
  for (const r of rarityOrder) {
    const rarCards = [...byRarity[r]].sort(cardNumSort);
    const color = rarityColor(r);
    html += `<div class="rarity-group">
      <div class="rarity-group-header">
        <span class="rarity-group-label" style="color:${color};">${escapeHtml(RARITY_DISPLAY[r] || r)} (${escapeHtml(r)})</span>
        <span class="rarity-group-count">(${rarCards.length})</span>
      </div>
      <div class="detail-card-grid">`;
    for (const c of rarCards) {
      onScreenOrder.push(c);
      html += rowHtml(c, { numCol: true, showChange: true });
    }
    html += `</div></div>`;
  }
  if (promos.length) {
    html += `<div class="rarity-group rarity-group--promos">
      <div class="rarity-group-header">
        <span class="rarity-group-label" style="color:#6ee7b7;">Promos</span>
        <span class="rarity-group-count">(${promos.length})</span>
      </div>
      <div class="detail-card-grid">`;
    for (const c of [...promos].sort((a, b) => rarityRank(rarityBucket(a)) - rarityRank(rarityBucket(b)) || cardNumSort(a, b))) {
      onScreenOrder.push(c);
      html += rowHtml(c, { numCol: true, showChange: true });
    }
    html += `</div></div>`;
  }
  _setDetailOrder = onScreenOrder;
  el.innerHTML = html;
}

function renderGridFlat(cards, el, title) {
  let html = `<div class="era-section">
      <div class="era-header">
        <div class="era-title">${title}</div>
        <div class="era-count">${cards.length} card${cards.length !== 1 ? 's' : ''}</div>
      </div>
      <div class="card-grid">`;
  for (const c of cards.slice(0, FLAT_CAP)) html += renderTileHtml(c);
  el.innerHTML = html + `</div>` + capNote(cards.length) + `</div>`;
}

function renderGrid(cards, el) {
  const { bySet, setOrder } = buildSetGroups(cards);
  let html = '';
  for (const sid of setOrder) {
    const data = bySet[sid];
    html += `<div class="era-section">
      <div class="era-header">
        <div class="era-title">${escapeHtml(setLabel(sid, data.setName))}</div>
        <div class="era-count">${data.cards.length} card${data.cards.length !== 1 ? 's' : ''}</div>
      </div>
      <div class="card-grid">`;
    for (const c of data.cards) html += renderTileHtml(c);
    html += `</div></div>`;
  }
  el.innerHTML = html;
}

function markOwned(c) {
  const key = domKey(c);
  const owned = isOwned(c);
  const row = document.getElementById('row-' + key);
  if (row) {
    row.classList.toggle('owned', owned);
    const chk = row.querySelector('.crow-check');
    if (chk) { chk.textContent = owned ? '✓' : ''; chk.classList.toggle('owned', owned); }
  }
  const tile = document.getElementById('tile-' + key);
  if (tile) {
    tile.classList.toggle('owned', owned);
    const chk = tile.querySelector('.tile-check');
    if (chk) chk.textContent = owned ? '✓' : '';
  }
}

function handleToggle(c) {
  const justAdded = toggleOwned(c);
  markOwned(c);
  if (justAdded) {
    openModal(c);
    showPurchasePrompt();
  }
}

function handleSortChange() {
  const sortValue = document.getElementById('sortBy').value;
  if (sortValue === 'recent-purchase' && !showOwnedOnly) {
    showOwnedOnly = true;
    document.getElementById('statOwnedBox').classList.toggle('active', true);
  }
  render();
}

// ─── MOBILE FILTER DRAWER ────────────────────────────────────────────────────
function toggleFilterDrawer() {
  const drawer = document.getElementById('filterDrawer');
  const btn = document.getElementById('filterToggleBtn');
  const open = drawer.classList.toggle('open');
  btn.classList.toggle('active', open);
  btn.textContent = open ? '✕ Close' : '⚙ Filters';
}

function syncMobileFilters() {
  const desktopColor = document.getElementById('eraFilter');
  document.getElementById('eraFilterM').innerHTML = desktopColor ? desktopColor.innerHTML : '';
  const desktopRar = document.getElementById('rarityFilter');
  document.getElementById('rarityFilterM').innerHTML = desktopRar ? desktopRar.innerHTML : '';
  const desktopPrint = document.getElementById('printFilter');
  document.getElementById('printFilterM').innerHTML = desktopPrint ? desktopPrint.innerHTML : '';
}

function applyViewState(v) {
  currentView = v;
  ['btnList', 'btnGrid', 'btnListM', 'btnGridM', 'btnListQ', 'btnGridQ'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('active', id.startsWith(v === 'list' ? 'btnList' : 'btnGrid'));
  });
}

function setView(v) {
  _trendMode = null;
  applyViewState(v);
  updateNowBtn();
  const gEl = document.getElementById('btnGainers');
  const dEl = document.getElementById('btnDrops');
  if (gEl) gEl.classList.remove('active-gainers');
  if (dEl) dEl.classList.remove('active-drops');
  render();
}
