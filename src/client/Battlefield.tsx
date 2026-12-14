import { Component, lazy, Suspense, useCallback, useState, type CSSProperties, type ReactNode } from 'react';
import { formatTroops, REGIONS, type RegionId, type RoomView } from '../shared/protocol.js';
import { MAP_HEIGHT, MAP_WIDTH, REGION_NAMES, sectorLabelPosition } from './boardLayout.js';
import './battlefield.css';

const SandboxScene = lazy(() => import('./SandboxScene.js'));
const MAP_PREFERENCE = 'invisible-war.map-mode.v1';
type Mode = '3d' | 'flat';

type Sector = {
  id: RegionId;
  name: string;
  owner: string;
  ownerIndex: number;
  troops?: number;
};

function initialMode(): Mode {
  try { return localStorage.getItem(MAP_PREFERENCE) === 'flat' ? 'flat' : '3d'; }
  catch { return '3d'; }
}

class SceneBoundary extends Component<{ onUnavailable: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onUnavailable(); }
  render() { return this.state.failed ? null : this.props.children; }
}

function SectorLabel({ sector, selected, onSelect, flat }: {
  sector: Sector; selected: boolean; onSelect?: (id: RegionId) => void; flat?: boolean;
}) {
  const { id, name, owner, ownerIndex, troops } = sector;
  const count = troops === undefined ? '' : formatTroops(troops);
  const className = `${flat ? `war-zone zone-${id}` : 'sandbox-sector'} owner-${ownerIndex}${selected ? ' sector-selected' : ''}`;
  const style = flat ? undefined : sectorLabelPosition(id);
  const content = flat ? <>
    <span className="zone-coordinate">{name}</span>
    <span className="zone-letter">{id}</span>
    <span className="zone-owner" title={owner}><i />{owner}</span>
    {count && <span className="zone-troops">{count}<small> 兵</small></span>}
  </> : <>
    <b className="sandbox-letter">{id}</b>
    <span className="sandbox-sector-copy">
      <b>{name}</b>
      <span className="sandbox-owner" title={owner}>{owner}</span>
    </span>
    {count && <strong className="sandbox-troops" data-long={count.length > 4}>{count}<small> 兵</small></strong>}
  </>;
  const label = `${id}区 ${name}，${owner}${count ? `，${count} 兵` : ''}`;
  if (onSelect) return <button type="button" className={className} style={style} aria-label={label}
    aria-pressed={selected} onClick={() => onSelect(id)}>{content}</button>;
  return <div className={className} style={style} aria-label={label} role="group">{content}</div>;
}

export function Board({ view, selected = null, onSelect }: {
  view: RoomView; selected?: RegionId | null; onSelect?: (id: RegionId) => void;
}) {
  const [mode, setMode] = useState(initialMode);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [compareGame, setCompareGame] = useState<string | null>(null);
  const markReady = useCallback(() => setReady(true), []);
  const fallBack = useCallback(() => { setUnavailable(true); setReady(false); }, []);
  const setDisplay = (next: Mode) => {
    if (mode === next) return;
    setReady(false);
    setMode(next);
    try { localStorage.setItem(MAP_PREFERENCE, next); } catch { /* Optional preference. */ }
  };

  const final = view.phase === 'finished' ? view.final : undefined;
  const showingTruth = !!final && compareGame !== view.gameId;
  // The canvas receives the public owner indexes only. Troop counts are read by the final HTML labels.
  const sectors: Sector[] = REGIONS.map((id, index) => {
    const result = showingTruth ? final?.board[id] : undefined;
    const owner = result ? result.owner : view.announcement[id];
    const ownerIndex = view.players.findIndex(player => player.id === owner);
    return { id, name: REGION_NAMES[index], ownerIndex,
      owner: view.players[ownerIndex]?.name ?? '无人占领', troops: result?.troops };
  });
  const wantsScene = mode === '3d' && !unavailable;
  const showScene = wantsScene && ready;
  const label = showingTruth ? '真实最终战场' : final ? '最后一次公告' : '战区占领者公告';
  const markers = (flat: boolean) => sectors.map(sector => <SectorLabel key={sector.id} sector={sector}
    selected={selected === sector.id} onSelect={onSelect} flat={flat} />);

  return <section className="battlefield board-shell" aria-label={label} data-finished={!!final} data-map={showScene ? '3d' : 'flat'}>
    <header className="board-toolbar">
      <div className="board-heading">
        <b>{showingTruth ? '最终战区' : '战区公告'}</b>
        <span>{showingTruth ? '公开驻军' : '兵力隐匿'}</span>
      </div>
      <div className="board-switch" role="group" aria-label="地图显示方式">
        <button type="button" aria-pressed={wantsScene} disabled={unavailable} onClick={() => setDisplay('3d')}>3D 沙盘</button>
        <button type="button" aria-pressed={!wantsScene} onClick={() => setDisplay('flat')}>平面</button>
      </div>
    </header>
    {final && <div className="board-switch board-compare" role="group" aria-label="终局情报对比">
      <button type="button" aria-pressed={!showingTruth} onClick={() => setCompareGame(view.gameId)}>最后公告</button>
      <button type="button" aria-pressed={showingTruth} onClick={() => setCompareGame(null)}>真实结果</button>
    </div>}
    <div className="board-content">
      {wantsScene && <div className={`sandbox-stage${showScene ? '' : ' sandbox-preparing'}`}
        style={{ '--sandbox-aspect': `${MAP_WIDTH} / ${MAP_HEIGHT}` } as CSSProperties}>
        <div className="sandbox-canvas" aria-hidden="true">
          <SceneBoundary onUnavailable={fallBack}>
            <Suspense fallback={null}>
              <SandboxScene owners={sectors.map(sector => sector.ownerIndex)} selected={selected}
                onReady={markReady} onUnavailable={fallBack} />
            </Suspense>
          </SceneBoundary>
        </div>
        <div className="sandbox-fog" aria-hidden="true" />
        {showScene && markers(false)}
      </div>}
      {!showScene && <div className="map-grid">
        <svg className="map-connections" viewBox="0 0 600 300" preserveAspectRatio="none" aria-hidden="true">
          <path d="M100 68 300 150 500 68M100 235 300 150 500 235M100 68 100 235M500 68 500 235" />
        </svg>
        {markers(true)}
      </div>}
    </div>
    <div className="board-legend">
      {view.players.map((player, index) => <span className={`player-${index}`} key={player.id}><i />{player.name}</span>)}
      <span className="owner-none"><i />无人</span>
    </div>
    {onSelect && <p className="board-hint">{selected ? `${selected} 区已选中，在下方分兵` : '选择战区，在下方分兵'}</p>}
    {unavailable && <p className="board-hint" role="status">3D 暂不可用，已切换为平面地图</p>}
  </section>;
}
