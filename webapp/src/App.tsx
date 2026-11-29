import { useEffect, useMemo, useState } from 'react';
import { Compass, Globe, Map as MapIcon, Waves, Wind } from 'lucide-react';
import rawCoast from './data/belgianCoast.json';
import { StrandpostView } from './components/StrandpostView';
import { PlannerView } from './components/PlannerView';
import { ConditionsView } from './components/ConditionsView';
import { STRINGS } from './lib/i18n';
import { fetchConditionsBundle } from './lib/openMeteo';
import type { CoastDataset, ConditionsBundle, Lang } from './lib/types';

const coastData = rawCoast as unknown as CoastDataset;

type ActiveTab = 'strandpost' | 'planner' | 'conditions';

export function App() {
  const [lang, setLang] = useState<Lang>('nl');
  const [activeTab, setActiveTab] = useState<ActiveTab>('strandpost');
  const [selectedMuniKey, setSelectedMuniKey] = useState<string>('bredene');
  const [selectedPostKey, setSelectedPostKey] = useState<string>('post_4');
  const [dateStr, setDateStr] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [swimmerSpeedMps, setSwimmerSpeedMps] = useState<number>(1.0);
  const [bundle, setBundle] = useState<ConditionsBundle | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const t = STRINGS[lang];

  const activeMuni = useMemo(
    () => coastData.municipalities.find((m) => m.key === selectedMuniKey) ?? coastData.municipalities[0],
    [selectedMuniKey]
  );

  const activePost = useMemo(
    () => activeMuni?.posts.find((p) => p.key === selectedPostKey) ?? activeMuni?.posts[0],
    [activeMuni, selectedPostKey]
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchConditionsBundle({
      lat: activePost?.lat ?? 51.2548,
      lon: activePost?.lon ?? 2.9724,
      chainageKm: activePost?.chainage_km ?? 35.25,
      dateStr,
      seawardBearingDeg: activeMuni?.seaward_bearing_deg ?? 335,
      swimmerSpeedMps,
    }).then((res) => {
      if (!cancelled) {
        setBundle(res);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activePost?.lat, activePost?.lon, activePost?.chainage_km, activeMuni?.seaward_bearing_deg, dateStr, swimmerSpeedMps]);

  const sourceBadge =
    bundle?.dataMode === 'local-bridge'
      ? t.sourceBridge
      : bundle?.dataMode === 'live-open-meteo'
      ? t.sourceLive
      : t.sourceOffline;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top navigation header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-600 text-white">
              <Waves className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-slate-900">{t.appTitle}</h1>
              <p className="text-xs text-slate-500">{t.appSubtitle}</p>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('strandpost')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                activeTab === 'strandpost'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Compass className="h-4 w-4" />
              {t.tabStrandpost}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('planner')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                activeTab === 'planner'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <MapIcon className="h-4 w-4" />
              {t.tabPlanner}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('conditions')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                activeTab === 'conditions'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Wind className="h-4 w-4" />
              {t.tabWindWaves}
            </button>
          </nav>

          <div className="flex items-center gap-2">
            <span className="hidden rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 sm:inline-block">
              {sourceBadge}
            </span>
            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'nl' ? 'en' : 'nl'))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Globe className="h-3.5 w-3.5 text-slate-500" />
              {lang.toUpperCase()}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5">
        {activeTab === 'strandpost' && (
          <StrandpostView
            lang={lang}
            municipalities={coastData.municipalities}
            selectedMuniKey={selectedMuniKey}
            selectedPostKey={selectedPostKey}
            onSelectPost={(mKey, pKey) => {
              setSelectedMuniKey(mKey);
              setSelectedPostKey(pKey);
            }}
            dateStr={dateStr}
            onDateChange={setDateStr}
            swimmerSpeedMps={swimmerSpeedMps}
            onSwimmerSpeedChange={setSwimmerSpeedMps}
            bundle={bundle}
            loading={loading}
          />
        )}

        {activeTab === 'planner' && (
          <PlannerView
            lang={lang}
            coast={coastData}
            dateStr={dateStr}
            swimmerSpeedMps={swimmerSpeedMps}
            onSwimmerSpeedChange={setSwimmerSpeedMps}
            bundle={bundle}
          />
        )}

        {activeTab === 'conditions' && (
          <ConditionsView
            lang={lang}
            municipalities={coastData.municipalities}
            swimmerSpeedMps={swimmerSpeedMps}
            bundle={bundle}
          />
        )}
      </main>
    </div>
  );
}

export default App;
