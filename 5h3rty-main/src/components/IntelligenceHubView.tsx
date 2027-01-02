import React, { useState } from 'react';
import {
  Newspaper,
  TrendingUp,
  BarChart3,
  Briefcase,
  DollarSign,
  BookOpen,
  Bell,
  ShieldAlert,
  Scale,
  Target,
  PieChart,
  Building2,
  Globe,
  FileText,
  Trophy,
  Search,
  Sparkles,
  LineChart,
} from 'lucide-react';
import {
  EconomicPanel,
  MarketNewsPanel,
  OpportunitiesPanel,
  SectorPanel,
} from './intelligence/MarketMacroPanels';
import {
  ComparisonPanel,
  EarningsPanel,
  InstitutionalPanel,
  PredictionPanel,
  ReportsPanel,
  ResearchDcfPanel,
} from './intelligence/ResearchComparePanels';
import {
  BacktestPanel,
  PortfolioPanel,
  RiskPanel,
  SignalTrackerPanel,
  WatchlistPanel,
} from './intelligence/PortfolioRiskBacktestPanels';

type ModuleKey =
  | 'market_news'
  | 'prediction'
  | 'backtest'
  | 'portfolio'
  | 'earnings'
  | 'research'
  | 'watchlist'
  | 'risk'
  | 'compare'
  | 'signal_perf'
  | 'sectors'
  | 'institutional'
  | 'economic'
  | 'reports'
  | 'opportunities';

interface ModuleDef {
  id: ModuleKey;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
  usesSymbol: boolean;
}

const MODULES: ModuleDef[] = [
  { id: 'market_news', label: 'Market News', shortLabel: 'News', icon: Newspaper, usesSymbol: true },
  { id: 'prediction', label: 'Prediction', shortLabel: 'Predict', icon: TrendingUp, usesSymbol: true },
  { id: 'opportunities', label: 'Opportunities', shortLabel: 'Top Picks', icon: Trophy, usesSymbol: false },
  { id: 'backtest', label: 'Backtesting', shortLabel: 'Backtest', icon: BarChart3, usesSymbol: true },
  { id: 'portfolio', label: 'Portfolio', shortLabel: 'Portfolio', icon: Briefcase, usesSymbol: false },
  { id: 'earnings', label: 'Earnings', shortLabel: 'Earnings', icon: DollarSign, usesSymbol: true },
  { id: 'research', label: 'Research & DCF', shortLabel: 'DCF', icon: BookOpen, usesSymbol: true },
  { id: 'watchlist', label: 'Watchlist Alerts', shortLabel: 'Watchlist', icon: Bell, usesSymbol: false },
  { id: 'risk', label: 'Risk & Sizing', shortLabel: 'Risk', icon: ShieldAlert, usesSymbol: true },
  { id: 'compare', label: 'Compare Stocks', shortLabel: 'Compare', icon: Scale, usesSymbol: false },
  { id: 'signal_perf', label: 'Signal Accuracy', shortLabel: 'Accuracy', icon: Target, usesSymbol: false },
  { id: 'sectors', label: 'Sectors', shortLabel: 'Sectors', icon: PieChart, usesSymbol: false },
  { id: 'institutional', label: 'Inst. & Options', shortLabel: 'Inst.', icon: Building2, usesSymbol: true },
  { id: 'economic', label: 'Macro & Fed', shortLabel: 'Macro', icon: Globe, usesSymbol: false },
  { id: 'reports', label: 'PDF Reports', shortLabel: 'Reports', icon: FileText, usesSymbol: true },
];

interface IntelligenceHubViewProps {
  initialSymbol?: string;
  onOpenAnalyzer: (symbol: string) => void;
  onAskAi: (symbol: string, prompt?: string) => void;
  onUpdateTabTitle?: (title: string) => void;
}

export const IntelligenceHubView: React.FC<IntelligenceHubViewProps> = ({
  initialSymbol = 'AAPL',
  onOpenAnalyzer,
  onAskAi,
  onUpdateTabTitle,
}) => {
  const [activeModule, setActiveModule] = useState<ModuleKey>('market_news');
  const [symbolInput, setSymbolInput] = useState(initialSymbol.toUpperCase());
  const [activeSymbol, setActiveSymbol] = useState(initialSymbol.toUpperCase());

  const currentDef = MODULES.find((m) => m.id === activeModule) || MODULES[0];

  const applySymbol = (raw?: string) => {
    const clean = (raw ?? symbolInput).trim().toUpperCase().replace(/[^A-Z0-9.-]/g, '');
    if (!clean) return;
    setSymbolInput(clean);
    setActiveSymbol(clean);
    onUpdateTabTitle?.(`Intel · ${clean}`);
  };

  const handleSelectModule = (id: ModuleKey) => {
    setActiveModule(id);
  };

  const commonProps = {
    activeSymbol,
    onSelectSymbol: (sym: string) => applySymbol(sym),
    onOpenAnalyzer,
    onAskAi,
  };

  return (
    <div className="space-y-3">
      {/* Top Toolbar */}
      <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-[#F0F3FA] whitespace-nowrap">
              AI Intelligence Hub
            </h2>
            <span className="text-[11px] text-[#868993] hidden sm:inline truncate">
              15 live institutional research, macro, risk, backtest &amp; portfolio tools
            </span>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              applySymbol();
            }}
            className="flex flex-wrap items-center gap-1.5"
          >
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#5D606B] absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={symbolInput}
                onChange={(e) => setSymbolInput(e.target.value.toUpperCase())}
                placeholder="Ticker (e.g. NVDA)"
                aria-label="Intelligence active ticker"
                className="pl-7 pr-2.5 py-1 rounded bg-[#131722] border border-[#2A2E39] focus:border-[#2962FF] outline-none text-xs font-mono text-[#F0F3FA] w-32 sm:w-36"
              />
            </div>
            <button
              type="submit"
              className="px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-xs font-medium text-white cursor-pointer"
            >
              Load
            </button>
            <button
              type="button"
              onClick={() => onOpenAnalyzer(activeSymbol)}
              className="px-2.5 py-1 rounded bg-[#131722] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1 cursor-pointer"
            >
              <LineChart className="w-3 h-3 text-[#2962FF]" />
              Chart
            </button>
            <button
              type="button"
              onClick={() => onAskAi(activeSymbol, `Give me a full intelligence breakdown on ${activeSymbol}.`)}
              className="px-2.5 py-1 rounded bg-[#131722] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3 h-3 text-[#2962FF]" />
              Ask AI
            </button>
          </form>
        </div>

        {/* Horizontal scrollable module switcher for all 15 features */}
        <div className="scroll-strip-x overflow-x-auto pb-0.5">
          <div className="flex flex-nowrap items-center gap-1 w-max">
            {MODULES.map((mod) => {
              const Icon = mod.icon;
              const isActive = mod.id === activeModule;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => handleSelectModule(mod.id)}
                  className={`px-2.5 py-1.5 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F0F3FA]'
                      : 'bg-[#131722] border-[#2A2E39] text-[#868993] hover:text-[#F0F3FA] hover:bg-[#2A2E39]/60'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-[#60A5FA]' : 'text-[#5D606B]'}`} />
                  <span>{mod.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Active Module Content */}
      <div className="min-w-0" data-testid={`intelligence-panel-${currentDef.id}`}>
        {activeModule === 'market_news' && <MarketNewsPanel {...commonProps} />}
        {activeModule === 'prediction' && <PredictionPanel {...commonProps} />}
        {activeModule === 'backtest' && <BacktestPanel {...commonProps} />}
        {activeModule === 'portfolio' && <PortfolioPanel {...commonProps} />}
        {activeModule === 'earnings' && <EarningsPanel {...commonProps} />}
        {activeModule === 'research' && <ResearchDcfPanel {...commonProps} />}
        {activeModule === 'watchlist' && <WatchlistPanel {...commonProps} />}
        {activeModule === 'risk' && <RiskPanel {...commonProps} />}
        {activeModule === 'compare' && <ComparisonPanel {...commonProps} />}
        {activeModule === 'signal_perf' && <SignalTrackerPanel {...commonProps} />}
        {activeModule === 'sectors' && <SectorPanel {...commonProps} />}
        {activeModule === 'institutional' && <InstitutionalPanel {...commonProps} />}
        {activeModule === 'economic' && <EconomicPanel />}
        {activeModule === 'reports' && <ReportsPanel {...commonProps} />}
        {activeModule === 'opportunities' && <OpportunitiesPanel {...commonProps} />}
      </div>
    </div>
  );
};
