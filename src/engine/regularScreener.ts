import {
  DEFAULT_REGULAR_SCREENER_FILTERS,
  RegularScreenerFilters,
  RegularScreenerRow,
  RegularScreenerSortBy,
} from '../types/regularScreener';
import { FundamentalAnalysisResult, MarketCapFilter } from '../types/fundamental';
import { OHLCV, Timeframe } from '../types/market';
import {
  getMarketCandlesStrict,
  peekYahooSparkDecision,
  probeYahooSparkBatch,
} from './dataFetcher';
import { evaluateForScreener } from './indicators';
import {
  analyzeCompanyFundamentals,
  DEFAULT_FUNDAMENTAL_UNIVERSE,
  isBadStockCandidate,
  isGoodStockCandidate,
  matchesMarketCapTier,
} from './fundamentalScreener';
import { warmYahooCrumb } from './fundamentalDataFetcher';
import {
  getUniverseCandidates,
  loadWholeUSStockUniverse,
  StockUniverseItem,
} from './universe';
import { evaluateAllCustomFilters } from './customFilterEngine';
import { computeAllScreenerTechnicals } from './allScreenerIndicators';

function needsFundamentalFetch(f: RegularScreenerFilters): boolean {
  return true; // Regular Screener always shows both fundamental & technical columns together
}

function matchesKeyword(haystack: string, keyword: string): boolean {
  if (!keyword || keyword.toUpperCase() === 'ALL') return true;
  const h = haystack.toLowerCase();
  const k = keyword.toLowerCase();
  if (k === 'financial') return /financ|bank|insur|capital|asset|credit|invest/.test(h);
  if (k === 'technology') return /tech|software|semi|cloud|cyber|internet|computer|it services/.test(h);
  if (k === 'healthcare') return /health|bio|pharma|med|diagnost|clinic|therapeut/.test(h);
  if (k === 'consumer') return /consumer|retail|apparel|food|beverage|auto|travel|restaurant|media/.test(h);
  if (k === 'industrials') return /industr|aerospace|defense|machinery|rail|transport|logist|construc/.test(h);
  if (k === 'energy') return /energy|oil|gas|petrol|solar|renew|uranium/.test(h);
  if (k === 'real estate') return /real estate|reit|property/.test(h);
  if (k === 'communication') return /communic|telecom|media|broadcast|entertain/.test(h);
  return h.includes(k);
}

function checkRange(val: number | null | undefined, min: number | null | undefined, max: number | null | undefined): boolean {
  if (min !== null && min !== undefined) {
    if (val === null || val === undefined || !Number.isFinite(val) || val < min) return false;
  }
  if (max !== null && max !== undefined) {
    if (val === null || val === undefined || !Number.isFinite(val) || val > max) return false;
  }
  return true;
}

export function sortRegularScreenerRows(
  rows: RegularScreenerRow[],
  sortBy: RegularScreenerSortBy
): RegularScreenerRow[] {
  const copy = [...rows];
  const cmpDesc = (a: number | null, b: number | null) => {
    const av = a !== null && Number.isFinite(a) ? a : -Infinity;
    const bv = b !== null && Number.isFinite(b) ? b : -Infinity;
    return bv - av;
  };
  const cmpAsc = (a: number | null, b: number | null) => {
    const av = a !== null && Number.isFinite(a) ? a : Infinity;
    const bv = b !== null && Number.isFinite(b) ? b : Infinity;
    return av - bv;
  };
  copy.sort((a, b) => {
    switch (sortBy) {
      case 'market_cap_desc': return cmpDesc(a.marketCap, b.marketCap);
      case 'volume_desc': return cmpDesc(a.volume, b.volume);
      case 'rel_vol_desc': return cmpDesc(a.relVol, b.relVol);
      case 'change_1d_desc': return cmpDesc(a.change1dPct, b.change1dPct);
      case 'change_1d_asc': return cmpAsc(a.change1dPct, b.change1dPct);
      case 'rsi_asc': return cmpAsc(a.rsi14, b.rsi14);
      case 'rsi_desc': return cmpDesc(a.rsi14, b.rsi14);
      case 'adx_desc': return cmpDesc(a.adx14, b.adx14);
      case 'pe_asc': return cmpAsc(a.peRatio && a.peRatio > 0 ? a.peRatio : null, b.peRatio && b.peRatio > 0 ? b.peRatio : null);
      case 'forward_pe_asc': return cmpAsc(a.forwardPe && a.forwardPe > 0 ? a.forwardPe : null, b.forwardPe && b.forwardPe > 0 ? b.forwardPe : null);
      case 'peg_asc': return cmpAsc(a.pegRatio && a.pegRatio > 0 ? a.pegRatio : null, b.pegRatio && b.pegRatio > 0 ? b.pegRatio : null);
      case 'dividend_desc': return cmpDesc(a.dividendYieldPct, b.dividendYieldPct);
      case 'rev_growth_desc': return cmpDesc(a.revenueGrowthPct, b.revenueGrowthPct);
      case 'eps_growth_desc': return cmpDesc(a.epsGrowthPct, b.epsGrowthPct);
      case 'roic_desc': return cmpDesc(a.roicPct, b.roicPct);
      case 'roe_desc': return cmpDesc(a.roePct, b.roePct);
      case 'profit_margin_desc': return cmpDesc(a.profitMarginPct, b.profitMarginPct);
      case 'fund_score_desc': return cmpDesc(a.fundScore, b.fundScore);
      case 'tech_score_desc': return cmpDesc(a.techScore, b.techScore);
      case 'dist_52w_high_asc': return cmpAsc(a.dist52wHighPct !== null ? Math.abs(a.dist52wHighPct) : null, b.dist52wHighPct !== null ? Math.abs(b.dist52wHighPct) : null);
      case 'change_5d_desc': return cmpDesc(a.change5dPct ?? null, b.change5dPct ?? null);
      case 'change_21d_desc': return cmpDesc(a.change21dPct ?? null, b.change21dPct ?? null);
      case 'change_63d_desc': return cmpDesc(a.change63dPct ?? null, b.change63dPct ?? null);
      case 'change_252d_desc': return cmpDesc(a.change252dPct ?? null, b.change252dPct ?? null);
      case 'stoch_k_asc': return cmpAsc(a.stochK ?? null, b.stochK ?? null);
      case 'cci_asc': return cmpAsc(a.cci20 ?? null, b.cci20 ?? null);
      case 'mfi_asc': return cmpAsc(a.mfi14 ?? null, b.mfi14 ?? null);
      case 'atr_pct_desc': return cmpDesc(a.atrPct ?? null, b.atrPct ?? null);
      case 'hist_vol_desc': return cmpDesc(a.histVol20 ?? null, b.histVol20 ?? null);
      case 'ev_ebitda_asc': return cmpAsc(a.evToEbitda && a.evToEbitda > 0 ? a.evToEbitda : null, b.evToEbitda && b.evToEbitda > 0 ? b.evToEbitda : null);
      case 'ps_asc': return cmpAsc(a.psRatio && a.psRatio > 0 ? a.psRatio : null, b.psRatio && b.psRatio > 0 ? b.psRatio : null);
      case 'pb_asc': return cmpAsc(a.pbRatio && a.pbRatio > 0 ? a.pbRatio : null, b.pbRatio && b.pbRatio > 0 ? b.pbRatio : null);
      case 'fcf_yield_desc': return cmpDesc(a.fcfYieldPct ?? null, b.fcfYieldPct ?? null);
      case 'analyst_upside_desc': return cmpDesc(a.analystUpsidePct ?? null, b.analystUpsidePct ?? null);
      case 'insider_own_desc': return cmpDesc(a.insiderOwnershipPct ?? null, b.insiderOwnershipPct ?? null);
      case 'inst_own_desc': return cmpDesc(a.institutionalOwnershipPct ?? null, b.institutionalOwnershipPct ?? null);
      case 'cmf_desc': return cmpDesc(a.cmf20 ?? null, b.cmf20 ?? null);
      case 'dollar_vol_desc': return cmpDesc(a.dollarVolume ?? null, b.dollarVolume ?? null);
      default: {
        if (typeof sortBy === 'string' && sortBy.startsWith('custom:')) {
          const rest = sortBy.slice('custom:'.length);
          const isAsc = rest.endsWith(':asc');
          const id = isAsc ? rest.slice(0, -4) : rest.endsWith(':desc') ? rest.slice(0, -5) : rest;
          const av = a.customValues?.[id] ?? null;
          const bv = b.customValues?.[id] ?? null;
          return isAsc ? cmpAsc(av, bv) : cmpDesc(av, bv);
        }
        return cmpDesc(a.marketCap, b.marketCap);
      }
    }
  });
  return copy;
}

function checkMin(val: number | null, min: number | null): boolean {
  if (min === null) return true;
  return val !== null && Number.isFinite(val) && val >= min;
}
function checkMax(val: number | null, max: number | null): boolean {
  if (max === null) return true;
  return val !== null && Number.isFinite(val) && val <= max;
}
function checkMaxPositive(val: number | null, max: number | null): boolean {
  if (max === null) return true;
  return val !== null && Number.isFinite(val) && val > 0 && val <= max;
}

export function matchesRegularScreenerFilters(
  row: RegularScreenerRow,
  fund: FundamentalAnalysisResult | null,
  f: RegularScreenerFilters
): boolean {
  // Descriptive & Price
  if (!matchesKeyword(`${row.sector} ${row.industry}`, f.sector)) return false;
  if (!matchesKeyword(`${row.sector} ${row.industry}`, f.industry)) return false;
  if (f.country && f.country.toUpperCase() !== 'ALL') {
    if (!row.country.toLowerCase().includes(f.country.toLowerCase())) return false;
  }
  if (!matchesMarketCapTier(row.marketCap, f.marketCap as MarketCapFilter)) return false;
  if (!checkMin(row.price, f.minPrice)) return false;
  if (!checkMax(row.price, f.maxPrice)) return false;
  if (!checkMin(row.avgVolume, f.minAvgVolume)) return false;
  if (!checkMin(row.relVol, f.minRelVol)) return false;
  if (!checkRange(row.dollarVolume, f.minDollarVolume, null)) return false;
  if (!checkMin(row.change1dPct, f.minChange1dPct)) return false;
  if (!checkMax(row.change1dPct, f.maxChange1dPct)) return false;
  if (!checkRange(row.change5dPct, f.minChange5dPct, f.maxChange5dPct)) return false;
  if (!checkRange(row.change21dPct, f.minChange21dPct, null)) return false;
  if (!checkRange(row.change63dPct, f.minChange63dPct, null)) return false;
  if (!checkRange(row.change252dPct, f.minChange252dPct, null)) return false;

  // Quality & Score
  if (f.qualityFilter === 'good' && (!fund || !isGoodStockCandidate(fund))) return false;
  if (f.qualityFilter === 'bad' && (!fund || !isBadStockCandidate(fund))) return false;
  if (!checkMin(row.fundScore, f.minFundScore)) return false;
  if (!checkMax(row.fundScore, f.maxFundScore)) return false;

  // Valuation & Dividends
  if (!checkMaxPositive(row.peRatio, f.maxPe)) return false;
  if (f.minPe !== null && (row.peRatio === null || row.peRatio < f.minPe)) return false;
  if (!checkMaxPositive(row.forwardPe, f.maxForwardPe)) return false;
  if (!checkMaxPositive(row.pegRatio, f.maxPeg)) return false;
  if (!checkMaxPositive(row.psRatio, f.maxPs)) return false;
  if (!checkMaxPositive(row.pbRatio, f.maxPb)) return false;
  if (!checkMaxPositive(row.evToEbitda ?? null, f.maxEvToEbitda)) return false;
  if (!checkMaxPositive(row.evToFcf ?? null, f.maxEvToFcf)) return false;
  if (!checkRange(row.fcfYieldPct, f.minFcfYieldPct, null)) return false;
  if (!checkRange(row.earningsYieldPct, f.minEarningsYieldPct, null)) return false;
  if (!checkMin(row.dividendYieldPct, f.minDividendYieldPct)) return false;
  if (!checkRange(row.analystUpsidePct, f.minAnalystUpsidePct, null)) return false;

  // Growth & Profitability
  if (!checkMin(row.revenueGrowthPct, f.minRevenueGrowthPct)) return false;
  if (!checkRange(row.revenueCagr5YPct, f.minRevenueCagr5YPct, null)) return false;
  if (!checkMin(row.epsGrowthPct, f.minEpsGrowthPct)) return false;
  if (!checkRange(row.epsCagr5YPct, f.minEpsCagr5YPct, null)) return false;
  if (!checkRange(row.forwardEpsGrowthPct, f.minForwardEpsGrowthPct, null)) return false;
  if (!checkRange(row.fcfGrowthYoYPct, f.minFcfGrowthYoYPct, null)) return false;
  if (!checkRange(row.earningsSurpriseAvgPct, f.minEarningsSurprisePct, null)) return false;
  if (!checkMin(row.grossMarginPct, f.minGrossMarginPct)) return false;
  if (!checkMin(row.operatingMarginPct, f.minOperatingMarginPct)) return false;
  if (!checkMin(row.profitMarginPct, f.minProfitMarginPct)) return false;
  if (!checkRange(row.ebitdaMarginPct, f.minEbitdaMarginPct, null)) return false;
  if (!checkRange(row.fcfMarginPct, f.minFcfMarginPct, null)) return false;
  if (!checkMin(row.roePct, f.minRoePct)) return false;
  if (!checkRange(row.roaPct, f.minRoaPct, null)) return false;
  if (!checkMin(row.roicPct, f.minRoicPct)) return false;

  // Health
  if (!checkMax(row.debtToEquity, f.maxDebtToEquity)) return false;
  if (!checkMax(row.debtToEbitda, f.maxDebtToEbitda)) return false;
  if (!checkMin(row.currentRatio, f.minCurrentRatio)) return false;
  if (!checkRange(row.quickRatio, f.minQuickRatio, null)) return false;
  if (!checkRange(row.interestCoverage, f.minInterestCoverage, null)) return false;
  if (f.positiveFcfOnly && (row.freeCashFlowTTM === null || row.freeCashFlowTTM <= 0)) return false;
  if (f.netCashPositiveOnly && (row.netCash === null || row.netCash === undefined || row.netCash <= 0)) return false;

  // Ownership
  if (!checkRange(row.insiderOwnershipPct, f.minInsiderOwnPct, null)) return false;
  if (!checkRange(row.institutionalOwnershipPct, f.minInstOwnPct, null)) return false;
  if (!checkRange(row.shareDilutionYoYPct, null, f.maxShareDilutionPct)) return false;
  if (f.netInsiderBuyingOnly && (row.netInsiderShares6M === null || row.netInsiderShares6M === undefined || row.netInsiderShares6M <= 0)) return false;

  // Technicals
  if (!passesTechnicalPreFilter(row, f)) return false;

  if (f.customFilters && f.customFilters.length > 0) {
    const customEval = evaluateAllCustomFilters(row, f.customFilters);
    row.customValues = customEval.values;
    if (!customEval.passed) return false;
  }

  return true;
}

function passesTechnicalPreFilter(row: RegularScreenerRow, f: RegularScreenerFilters): boolean {
  if (!checkMin(row.price, f.minPrice)) return false;
  if (!checkMax(row.price, f.maxPrice)) return false;
  if (!checkMin(row.avgVolume, f.minAvgVolume)) return false;
  if (!checkMin(row.relVol, f.minRelVol)) return false;
  if (!checkRange(row.dollarVolume, f.minDollarVolume, null)) return false;
  if (!checkMin(row.change1dPct, f.minChange1dPct)) return false;
  if (!checkMax(row.change1dPct, f.maxChange1dPct)) return false;
  if (!checkRange(row.change5dPct, f.minChange5dPct, f.maxChange5dPct)) return false;
  if (!checkRange(row.change21dPct, f.minChange21dPct, null)) return false;
  if (!checkRange(row.change63dPct, f.minChange63dPct, null)) return false;
  if (!checkRange(row.change252dPct, f.minChange252dPct, null)) return false;
  if (f.signalFilter === 'any_buy' && !row.techSignal.includes('BUY')) return false;
  if (f.signalFilter === 'strong_buy' && row.techSignal !== 'STRONG BUY') return false;
  if (f.signalFilter === 'any_sell' && !row.techSignal.includes('SELL')) return false;
  if (f.signalFilter === 'strong_sell' && row.techSignal !== 'STRONG SELL') return false;
  if (f.signalFilter === 'neutral' && row.techSignal !== 'NEUTRAL / WAIT') return false;
  if (!checkRange(row.rsi14, f.minRsi, f.maxRsi)) return false;
  if (!checkRange(row.rsi7, f.minRsi7, f.maxRsi7)) return false;
  if (!checkRange(row.stochK, f.minStochK, f.maxStochK)) return false;
  if (!checkRange(row.stochRsiK, f.minStochRsiK, f.maxStochRsiK)) return false;
  if (!checkRange(row.cci20, f.minCci, f.maxCci)) return false;
  if (!checkRange(row.williamsR14, f.minWilliamsR, f.maxWilliamsR)) return false;
  if (!checkRange(row.mfi14, f.minMfi, f.maxMfi)) return false;
  if (!checkRange(row.uo, f.minUo, f.maxUo)) return false;
  if (!checkRange(row.cmo14, f.minCmo, f.maxCmo)) return false;
  if (!checkRange(row.roc10, f.minRoc10, f.maxRoc10)) return false;
  if (!checkRange(row.adx14, f.minAdx, f.maxAdx)) return false;
  if (!checkRange(row.aroonOsc25, f.minAroonOsc, f.maxAroonOsc)) return false;
  if (!checkRange(row.cmf20, f.minCmf, f.maxCmf)) return false;
  if (!checkRange(row.atrPct, f.minAtrPct, f.maxAtrPct)) return false;
  if (!checkRange(row.histVol20, f.minHistVol, f.maxHistVol)) return false;
  if (!checkRange(row.bbWidthPct, null, f.maxBbWidthPct)) return false;
  if (f.ema20Filter === 'above' && row.aboveEma20 !== true) return false;
  if (f.ema20Filter === 'below' && row.aboveEma20 !== false) return false;
  if (f.ema50Filter === 'above' && row.aboveEma50 !== true) return false;
  if (f.ema50Filter === 'below' && row.aboveEma50 !== false) return false;
  if (f.ema200Filter === 'above' && row.aboveEma200 !== true) return false;
  if (f.ema200Filter === 'below' && row.aboveEma200 !== false) return false;
  if (f.sma50Filter === 'above' && row.aboveSma50 !== true) return false;
  if (f.sma50Filter === 'below' && row.aboveSma50 !== false) return false;
  if (f.sma200Filter === 'above' && row.aboveSma200 !== true) return false;
  if (f.sma200Filter === 'below' && row.aboveSma200 !== false) return false;
  if (f.vwapFilter === 'above' && row.aboveVwap !== true) return false;
  if (f.vwapFilter === 'below' && row.aboveVwap !== false) return false;
  if (f.ichimokuCloudFilter === 'above' && row.aboveIchimokuCloud !== true) return false;
  if (f.ichimokuCloudFilter === 'below' && row.aboveIchimokuCloud !== false) return false;
  if (f.goldenCrossOnly && row.goldenCross !== true) return false;
  if (f.deathCrossOnly && row.goldenCross !== false) return false;
  if (f.macdFilter !== 'any' && row.macdState !== f.macdFilter) return false;
  if (f.supertrendFilter !== 'any' && row.supertrendDir !== f.supertrendFilter) return false;
  if (f.bbSqueezeOnly && !row.bbSqueeze) return false;
  if (f.maxDist52wHighPct !== null && (row.dist52wHighPct === null || Math.abs(row.dist52wHighPct) > f.maxDist52wHighPct)) return false;
  if (f.maxDist52wLowPct !== null && (row.dist52wLowPct === null || Math.abs(row.dist52wLowPct) > f.maxDist52wLowPct)) return false;
  if (!checkMin(row.volatilityRating, f.minVolatilityRating)) return false;
  if (!checkMax(row.volatilityRating, f.maxVolatilityRating)) return false;
  return true;
}

export async function runRegularScreener(
  rawFilters: Partial<RegularScreenerFilters>,
  onProgress?: (
    analyzed: number,
    total: number,
    matches: number,
    newRows: RegularScreenerRow[],
    universeSource: string
  ) => void,
  signal?: AbortSignal
): Promise<RegularScreenerRow[]> {
  const f: RegularScreenerFilters = { ...DEFAULT_REGULAR_SCREENER_FILTERS, ...rawFilters };
  const timeframe: Timeframe = f.timeframe || '1d';

  let candidates: StockUniverseItem[] = [];
  let universeSource = 'curated';

  if (f.customTickers && f.customTickers.length > 0) {
    const unique = Array.from(new Set(f.customTickers.map((t) => t.trim().toUpperCase()).filter(Boolean)));
    candidates = unique.map((sym) => ({
      Symbol: sym,
      Name: sym,
      Sector: 'Unknown',
      Industry: 'Unknown',
    }));
    universeSource = `custom (${candidates.length})`;
  } else if (f.universeScope === 'whole_market') {
    const loaded = await loadWholeUSStockUniverse();
    candidates = loaded.stocks;
    universeSource = loaded.source;
  } else if (f.universeScope === 'sp500') {
    candidates = getUniverseCandidates(['stocks'], f.sector !== 'ALL' ? f.sector : 'ALL');
    universeSource = 'sp500';
  } else if (f.universeScope === 'tech_giants') {
    candidates = getUniverseCandidates(['stocks'], 'Technology');
    universeSource = 'tech_giants';
  } else {
    candidates = DEFAULT_FUNDAMENTAL_UNIVERSE.map((sym) => ({
      Symbol: sym,
      Name: sym,
      Sector: 'Unknown',
      Industry: 'Unknown',
    }));
    universeSource = 'benchmark';
  }

  // Pre-filter known metadata sector/industry if provided
  if (f.universeScope === 'whole_market' && (f.sector !== 'ALL' || f.industry !== 'ALL')) {
    const filtered = candidates.filter((c) => {
      const hay = `${c.Sector || ''} ${c.Industry || ''}`;
      if (hay.trim() && !/unknown/i.test(hay)) {
        if (!matchesKeyword(hay, f.sector)) return false;
        if (!matchesKeyword(hay, f.industry)) return false;
      }
      return true;
    });
    if (filtered.length > 0) candidates = filtered;
  }

  const totalUniverse = candidates.length;
  const startOffset = Math.max(0, Math.min(totalUniverse, f.startOffset ?? 0));
  const endOffset = f.maxAnalyze && f.maxAnalyze > 0 ? Math.min(totalUniverse, startOffset + f.maxAnalyze) : totalUniverse;
  const slice = candidates.slice(startOffset, endOffset);

  if (onProgress) {
    onProgress(startOffset, totalUniverse, 0, [], universeSource);
  }

  if (slice.length === 0) return [];

  void warmYahooCrumb().catch(() => undefined);

  const deadline = f.chunkMs && f.chunkMs > 0 ? Date.now() + f.chunkMs : Infinity;
  const defaultFundSet = new Set(DEFAULT_FUNDAMENTAL_UNIVERSE);
  const SPARK_BLOCK = 240;
  const CONCURRENCY = f.universeScope === 'whole_market' ? 40 : 24;

  const matchedRows: RegularScreenerRow[] = [];
  let analyzed = startOffset;
  let pendingRows: RegularScreenerRow[] = [];
  let lastFlushAt = Date.now();

  const flush = (force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && pendingRows.length < 8 && now - lastFlushAt < 300) return;
    lastFlushAt = now;
    const batch = pendingRows;
    pendingRows = [];
    onProgress(analyzed, totalUniverse, matchedRows.length, batch, universeSource);
  };

  for (let blockStart = 0; blockStart < slice.length; blockStart += SPARK_BLOCK) {
    if (signal?.aborted || Date.now() >= deadline) break;
    const block = slice.slice(blockStart, blockStart + SPARK_BLOCK);

    // Pre-probe Yahoo Spark for whole-market to skip dead/delisted symbols instantly
    if (f.universeScope === 'whole_market') {
      const symsToProbe = block
        .map((c) => c.Symbol)
        .filter((s) => !defaultFundSet.has(s) && peekYahooSparkDecision(s) === 'unknown');
      if (symsToProbe.length > 0) {
        await probeYahooSparkBatch(symsToProbe, { externalSignal: signal }).catch(() => undefined);
      }
    }

    let cursor = 0;
    const worker = async () => {
      while (cursor < block.length) {
        if (signal?.aborted || Date.now() >= deadline) return;
        const idx = cursor++;
        const item = block[idx];
        const sym = item.Symbol;

        if (f.universeScope === 'whole_market' && !defaultFundSet.has(sym)) {
          const decision = peekYahooSparkDecision(sym);
          if (decision === 'dead' || decision === 'out_of_range') {
            analyzed++;
            flush();
            continue;
          }
        }

        try {
          // Stage 1: Fetch technical candles first (super fast, no crumb needed)
          const candles = await getMarketCandlesStrict(sym, 'stocks', timeframe, 30, signal);
          if (!candles || candles.length < 30) {
            analyzed++;
            flush();
            continue;
          }

          const latest = candles[candles.length - 1];
          const prev = candles[candles.length - 2] || latest;
          const volumes = candles.map((c) => c.volume);
          const price = latest.close;
          const change1dPct = prev.close > 0 ? Number((((price - prev.close) / prev.close) * 100).toFixed(2)) : 0;

          const volWindow = volumes.slice(-21, -1);
          const avgVolume =
            volWindow.length > 0
              ? Math.round(volWindow.reduce((a, b) => a + b, 0) / volWindow.length)
              : latest.volume;
          const relVol = avgVolume > 0 ? Number((latest.volume / avgVolume).toFixed(2)) : 1;

          const allTech = computeAllScreenerTechnicals(candles);

          const techEval = evaluateForScreener(candles, sym, 'stocks', timeframe);
          if (!techEval) {
            analyzed++;
            flush();
            continue;
          }

          const vwapVal = typeof techEval.vwap === 'number' && Number.isFinite(techEval.vwap) ? techEval.vwap : null;
          const distVwapPct = vwapVal !== null && vwapVal > 0 ? Number((((price - vwapVal) / vwapVal) * 100).toFixed(2)) : null;
          const cloudTop =
            allTech.ichimokuSenkouA !== null && allTech.ichimokuSenkouB !== null
              ? Math.max(allTech.ichimokuSenkouA, allTech.ichimokuSenkouB)
              : null;
          const cloudBot =
            allTech.ichimokuSenkouA !== null && allTech.ichimokuSenkouB !== null
              ? Math.min(allTech.ichimokuSenkouA, allTech.ichimokuSenkouB)
              : null;
          const aboveIchimokuCloud =
            cloudTop !== null && cloudBot !== null
              ? price > cloudTop
                ? true
                : price < cloudBot
                ? false
                : null
              : null;

          const baseRow: RegularScreenerRow = {
            ...allTech,
            ticker: sym,
            company: item.Name || sym,
            sector: item.Sector && item.Sector !== 'Unknown' ? item.Sector : '—',
            industry: item.Industry && item.Industry !== 'Unknown' ? item.Industry : '—',
            country: item.Country || 'US',
            price: Number(price.toFixed(price >= 10 ? 2 : 4)),
            change1dPct,
            marketCap: item.MarketCap ?? null,
            volume: Math.round(latest.volume || 0),
            avgVolume,
            relVol,
            fundScore: null,
            fundClass: null,
            peRatio: null,
            forwardPe: null,
            pegRatio: null,
            psRatio: null,
            pbRatio: null,
            dividendYieldPct: null,
            revenueGrowthPct: null,
            epsGrowthPct: null,
            grossMarginPct: null,
            operatingMarginPct: null,
            profitMarginPct: null,
            roePct: null,
            roicPct: null,
            debtToEquity: null,
            debtToEbitda: null,
            currentRatio: null,
            freeCashFlowTTM: null,
            timeframe,
            techSignal: techEval.signal,
            techScore: techEval.score,
            confidence: techEval.confidence,
            rsi14: allTech.rsi14 ?? techEval.rsi ?? null,
            adx14: Number.isFinite(techEval.adx) ? Number(techEval.adx.toFixed(1)) : null,
            vwap: vwapVal !== null ? Number(vwapVal.toFixed(2)) : null,
            distVwapPct,
            aboveEma20: allTech.ema20 !== null ? price >= allTech.ema20 : null,
            aboveEma50: allTech.ema50 !== null ? price >= allTech.ema50 : null,
            aboveEma200: allTech.ema200 !== null ? price >= allTech.ema200 : null,
            aboveSma50: allTech.sma50 !== null ? price >= allTech.sma50 : null,
            aboveSma200: allTech.sma200 !== null ? price >= allTech.sma200 : null,
            aboveVwap: vwapVal !== null && vwapVal > 0 ? price >= vwapVal : null,
            aboveIchimokuCloud,
            goldenCross: allTech.ema50 !== null && allTech.ema200 !== null ? allTech.ema50 >= allTech.ema200 : null,
            bbSqueeze: Boolean(techEval.bbSqueeze),
            volatilityRating: techEval.volatilityRating ?? 5,
            dataSource: 'live',
          };

          // Skip expensive fundamental lookup if technical pre-filters already exclude this ticker
          if (!passesTechnicalPreFilter(baseRow, f)) {
            analyzed++;
            flush();
            continue;
          }

          // Stage 2: Fetch real fundamental data (Yahoo Finance lite cached)
          let fundResult: FundamentalAnalysisResult | null = null;
          if (needsFundamentalFetch(f)) {
            fundResult = await analyzeCompanyFundamentals(sym, {
              includePeers: false,
              includeSec: false,
              includeStatements: false,
            }).catch(() => null);
          }

          if (fundResult) {
            const raw = fundResult.raw;
            const mc = fundResult.marketCap ?? null;
            baseRow.company = fundResult.companyName || baseRow.company;
            baseRow.sector = fundResult.sector || baseRow.sector;
            baseRow.industry = fundResult.industry || fundResult.industryBucketLabel || baseRow.industry;
            baseRow.country = fundResult.country || baseRow.country;
            baseRow.marketCap = mc;
            baseRow.enterpriseValue = raw.enterpriseValue ?? fundResult.enterpriseValue ?? null;
            baseRow.fundScore = fundResult.overallScore ?? null;
            baseRow.fundClass = fundResult.classification ?? null;
            baseRow.fundProfitabilityScore = fundResult.categories?.profitability?.normalizedPct ?? null;
            baseRow.fundGrowthScore = fundResult.categories?.growth?.normalizedPct ?? null;
            baseRow.fundHealthScore = fundResult.categories?.financialHealth?.normalizedPct ?? null;
            baseRow.fundValuationScore = fundResult.categories?.valuation?.normalizedPct ?? null;
            baseRow.fundManagementScore = fundResult.categories?.management?.normalizedPct ?? null;
            baseRow.dataCompletenessPct = fundResult.dataCompletenessPct ?? null;

            baseRow.trailingEps = raw.trailingEps ?? null;
            baseRow.forwardEps = raw.forwardEps ?? null;
            baseRow.peRatio = raw.peRatio ?? null;
            baseRow.forwardPe = raw.forwardPe ?? null;
            baseRow.pegRatio = raw.pegRatio ?? null;
            baseRow.psRatio = raw.priceToSales ?? null;
            baseRow.pbRatio = raw.priceToBook ?? null;
            baseRow.evToEbitda = raw.evToEbitda ?? null;
            baseRow.evToFcf = raw.evToFcf ?? null;
            baseRow.fcfYieldPct =
              mc && mc > 0 && raw.freeCashFlowTTM !== null && Number.isFinite(raw.freeCashFlowTTM)
                ? Number(((raw.freeCashFlowTTM / mc) * 100).toFixed(2))
                : null;
            baseRow.earningsYieldPct =
              price > 0 && raw.trailingEps !== null && Number.isFinite(raw.trailingEps)
                ? Number(((raw.trailingEps / price) * 100).toFixed(2))
                : null;
            baseRow.dividendYieldPct = raw.dividendYieldPct ?? null;
            baseRow.analystTargetPrice = raw.analystTargetPrice ?? null;
            baseRow.analystUpsidePct =
              price > 0 && raw.analystTargetPrice !== null && Number.isFinite(raw.analystTargetPrice)
                ? Number((((raw.analystTargetPrice - price) / price) * 100).toFixed(2))
                : null;
            baseRow.analystCount = raw.analystCount ?? null;

            baseRow.revenueGrowthPct = raw.revenueGrowthYoYPct ?? null;
            baseRow.revenueCagr5YPct = raw.revenueCagr5YPct ?? null;
            baseRow.epsGrowthPct = raw.epsGrowthYoYPct ?? null;
            baseRow.epsCagr5YPct = raw.epsCagr5YPct ?? null;
            baseRow.forwardEpsGrowthPct = raw.forwardEpsGrowthPct ?? null;
            baseRow.fcfGrowthYoYPct = raw.fcfGrowthYoYPct ?? null;
            baseRow.earningsSurpriseAvgPct = raw.earningsSurpriseAvgPct ?? null;
            baseRow.earningsBeatCount = raw.earningsBeatCount ?? null;
            baseRow.earningsTotalQuarters = raw.earningsTotalQuarters ?? null;

            baseRow.grossMarginPct = raw.grossMarginPct ?? null;
            baseRow.operatingMarginPct = raw.operatingMarginPct ?? null;
            baseRow.profitMarginPct = raw.netMarginPct ?? null;
            baseRow.ebitdaMarginPct = raw.ebitdaMarginPct ?? null;
            baseRow.fcfMarginPct = raw.fcfMarginPct ?? null;
            baseRow.roePct = raw.roePct ?? null;
            baseRow.roaPct = raw.roaPct ?? null;
            baseRow.roicPct = raw.roicPct ?? null;

            baseRow.debtToEquity = raw.debtToEquity ?? null;
            baseRow.debtToEbitda = raw.debtToEbitda ?? null;
            baseRow.currentRatio = raw.currentRatio ?? null;
            baseRow.quickRatio = raw.quickRatio ?? null;
            baseRow.interestCoverage = raw.interestCoverage ?? null;
            baseRow.freeCashFlowTTM = raw.freeCashFlowTTM ?? null;
            baseRow.operatingCashFlowTTM = raw.operatingCashFlowTTM ?? null;
            baseRow.netIncomeTTM = raw.netIncomeTTM ?? null;
            baseRow.ebitdaTTM = raw.ebitdaTTM ?? null;
            baseRow.totalCash = raw.totalCash ?? null;
            baseRow.totalDebt = raw.totalDebt ?? null;
            baseRow.netCash = raw.netCash ?? null;

            baseRow.insiderOwnershipPct = raw.insiderOwnershipPct ?? null;
            baseRow.institutionalOwnershipPct = raw.institutionalOwnershipPct ?? null;
            baseRow.netInsiderShares6M = raw.netInsiderShares6M ?? null;
            baseRow.insiderBuyTxCount6M = raw.insiderBuyTxCount6M ?? null;
            baseRow.insiderSellTxCount6M = raw.insiderSellTxCount6M ?? null;
            baseRow.shareDilutionYoYPct = raw.shareDilutionYoYPct ?? null;
            baseRow.sharesOutstanding = raw.sharesOutstanding ?? null;
            baseRow.dataSource = `live+${fundResult.dataSource}`;
          }

          analyzed++;
          if (matchesRegularScreenerFilters(baseRow, fundResult, f)) {
            matchedRows.push(baseRow);
            pendingRows.push(baseRow);
          }
          flush();
        } catch {
          analyzed++;
          flush();
        }
      }
    };

    const workers = Array.from({ length: Math.min(CONCURRENCY, block.length) }, () => worker());
    await Promise.all(workers);
  }

  flush(true);
  return sortRegularScreenerRows(matchedRows, f.sortBy);
}
