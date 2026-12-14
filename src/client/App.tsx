import {useEffect, useRef, useState, type ReactNode} from 'react';
import {REGIONS, emptyAllocation, emptyOwnership, formatTroops, type Allocation, type Command, type CopySkill, type Ownership, type Phase, type PlayerId, type RegionId, type RoomView, type Stance} from '../shared/protocol.js';
import {ROLE_MAP, ROLES} from '../shared/roles.js';
import {useRoom} from './useRoom.js';
import {Board} from './Battlefield.js';
import {REGION_NAMES} from './boardLayout.js';
import {LanAccess} from './LanAccess.js';

const PHASE_LABELS:Record<Phase,string> = {lobby:'集结准备',poison:'秘密布毒',deployment:'秘密分兵',gamble:'战果预测',fog:'大雾公告',thief:'秘密交换',seer:'回合窥见',finished:'终局战报',aborted:'对局结束'};

function Icon({name,size=20}:{name:'signal'|'arrow'|'shield'|'copy'|'close'|'help'|'check'|'eye'|'lock'|'flag';size?:number}) {
  const paths:Record<string,ReactNode> = {
    signal:<><path d="M5 16v3m5-8v8m5-13v13m5-18v18"/></>,
    arrow:<><path d="M4 12h16m-6-6 6 6-6 6"/></>,
    shield:<><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/></>,
    copy:<><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/></>,
    close:<><path d="m6 6 12 12M6 18 18 6"/></>,
    help:<><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3h.01"/></>,
    check:<path d="m5 12 4 4L19 6"/>,
    eye:<><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>,
    lock:<><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v2"/></>,
    flag:<><path d="M5 22V3m0 0c5-4 9 4 14 0v10c-5 4-9-4-14 0"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function playerName(view:RoomView,id:PlayerId|null) {return id ? view.players.find(p=>p.id===id)?.name ?? '未知玩家' : '无人占领';}
function playerIndex(view:RoomView,id:PlayerId|null) {return id ? view.players.findIndex(p=>p.id===id) : -1;}
function credit() {return <span className="credit">原创规则 <b>isin ，R</b></span>;}

function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const old = document.activeElement as HTMLElement|null;
    const previous = document.body.style.overflow;
    document.body.style.overflow='hidden';ref.current?.focus();
    const onKey = (event:KeyboardEvent)=>{
      if(event.key==='Escape')onClose();
      if(event.key==='Tab') {
        const items = ref.current?.querySelectorAll<HTMLElement>('button, input, select, [tabindex="0"]');
        if(!items?.length)return;
        const first=items[0],last=items[items.length-1];
        if(event.shiftKey && (document.activeElement===first || document.activeElement===ref.current)){event.preventDefault();last.focus();}
        else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
      }
    };
    document.addEventListener('keydown',onKey);
    return ()=>{document.body.style.overflow=previous;document.removeEventListener('keydown',onKey);old?.focus();};
  },[onClose]);
  return <div className="modal-backdrop" onClick={e=>{if(e.target===e.currentTarget)onClose();}}><div className="modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}><header><div><span className="eyebrow">FIELD MANUAL</span><h2>{title}</h2></div><button className="icon-button" aria-label="关闭" onClick={onClose}><Icon name="close"/></button></header>{children}</div></div>;
}

function Rules({close}:{close:()=>void}) {
  return <Modal title="隐形战争 · 作战手册" onClose={close}><div className="manual"><p className="lead">看得见归属，看不见兵力。<br/>在十回合的迷雾中，争夺五个战区。</p><div className="manual-flow"><b>01 秘密部署</b><p>每轮把本轮全部新兵分配到 A—E 区，每区须为非负整数。提交后锁定，所有人完成后统一结算。</p><b>02 自动战斗</b><p>旧驻军与当轮增援共同参战。直接决斗通常按兵力差结算：10兵对6兵，胜者剩4兵；相等则全灭。三方混战先从三方等量扣兵，直到至少一方耗尽；若剩两方，再按普通兵力差进行间接决斗。驻军可保留分数兵。</p><b>03 信息与技能</b><p>公告只展示占领者，可能被大雾修改。角色身份公开，毒区、分兵、未公开行动均保密；技能只在对应阶段使用。</p><b>04 十轮终局</b><p>神盗交换完成后公开真实归属与兵力。先按占领区域数排名，相同则比较总驻军；两项均相同则并列。允许重复角色；同类技能按每轮轮换顺序处理。</p><b>背水如何计算</b><p>仅一方拥有背水时，设其兵力为a，对方普通兵力为b。若2a＞b，背水方获胜剩a－b/2；若2a＜b，普通方获胜剩b－2a；相等则全灭。双方都有背水时按普通兵力差结算。混战和间接决斗不发动背水。</p><b>重复枭雄如何计算</b><p>混战中一方免伤时，只有其余两方等量扣兵；两方免伤时先耗尽第三方，再普通间接决斗；三方免伤则完整按普通三方战斗结算。</p></div><h3>十个角色</h3>{ROLES.map(role=><article className="manual-role" key={role.id}><span className="role-mark small">{role.mark}</span><div><h4>{role.name}<span>每轮 {role.income} 兵</span></h4><p>{role.skill}</p></div></article>)}<div className="manual-note"><Icon name="shield"/><p>所有结算由服务器完成。没有行动倒计时；断线后用原手机浏览器返回即可继续。请勿清除本站浏览器数据，以免失去当前身份。</p></div>{credit()}</div></Modal>;
}

function Home({connected,busy,onEnter}:{connected:boolean;busy:boolean;onEnter:(name:string,code?:string)=>void}) {
  const [nickname,setNickname]=useState(()=>{try{return localStorage.getItem('invisible-war.nickname')??'';}catch{return '';}});
  const [mode,setMode]=useState<'create'|'join'>('create');
  const [code,setCode]=useState('');
  const submit=()=>{
    const name=nickname.trim();if(!name || (mode==='join'&&!/^\d{6}$/.test(code)))return;
    try{localStorage.setItem('invisible-war.nickname',name);}catch{/* Optional nickname convenience. */}
    onEnter(name,mode==='join'?code:undefined);
  };
  return <main className="home"><div className="hero-art" aria-hidden="true"><div className="radar-ring ring-one"/><div className="radar-ring ring-two"/><div className="radar-ring ring-three"/><div className="radar-cross"/><span className="radar-dot dot-one"/><span className="radar-dot dot-two"/><span className="radar-dot dot-three"/><div className="radar-label">TACTICAL NETWORK / 03</div></div><div className="hero-copy"><span className="eyebrow"><i className="status-dot"/> THREE PLAYERS · TEN ROUNDS</span><h1>隐形<span>战争</span><small>INVISIBLE WAR</small></h1><p>你的每一步，都藏在迷雾里。</p></div><section className="entry-panel"><div className="panel-heading"><span className="eyebrow">建立秘密战线</span><span className={connected?'network-online':'network-offline'}><Icon name="signal" size={14}/>{connected?'通讯已连接':'等待连接'}</span></div><label className="field-label" htmlFor="nickname">指挥官昵称</label><input id="nickname" aria-label="昵称" autoComplete="nickname" maxLength={16} placeholder="输入你的昵称" value={nickname} onChange={e=>setNickname(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')submit();}}/><div className="segmented entry-tabs"><button className={mode==='create'?'active':''} onClick={()=>setMode('create')}>创建房间</button><button className={mode==='join'?'active':''} onClick={()=>setMode('join')}>加入房间</button></div>{mode==='join'&&<label className="room-code-input"><span className="field-label">六位房间码</span><input aria-label="房间码" inputMode="numeric" pattern="[0-9]*" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} placeholder="000000" onKeyDown={e=>{if(e.key==='Enter')submit();}}/></label>}<button className="button primary full" disabled={!connected||busy||!nickname.trim()||(mode==='join'&&code.length!==6)} onClick={submit}>{busy?'正在联络…':mode==='create'?'创建房间':'加入房间'}<Icon name="arrow"/></button><p className="form-note">三人集结 · 无需注册 · 手机直接开玩</p><LanAccess/></section><footer className="home-footer"><span>知其形，未必知其兵。</span>{credit()}</footer></main>;
}

function Players({view}:{view:RoomView}) {
  return <div className="players-strip">{view.players.map((p,index)=><div className={`player-mini player-${index} ${p.id===view.me.id?'is-me':''}`} key={p.id}><div className="player-avatar">{p.role?ROLE_MAP[p.role].mark:String(index+1)}<i className={`presence ${p.online?'online':''}`}/></div><div className="player-mini-copy"><b>{p.name}{p.id===view.me.id&&<small>你</small>}</b><span>{p.role?ROLE_MAP[p.role].name:'待选角色'}</span></div><span className={`submission-dot ${p.submitted?'done':''}`} title={p.submitted?'已完成当前阶段':'等待行动'}>{p.submitted?<Icon name="check" size={13}/>:<span>·</span>}</span></div>)}</div>;
}

function Lobby({view,disabled,onAct}:{view:RoomView;disabled:boolean;onAct:(c:Command)=>void}) {
  const me=view.players.find(p=>p.id===view.me.id)!;
  const selected=me.role?ROLE_MAP[me.role]:null;
  const canStart=view.players.length===3&&view.players.every(p=>p.role&&p.ready);
  return <main className="lobby page"><div className="section-intro"><span className="eyebrow">BRIEFING ROOM</span><h1>三人集结，<br/><em>战争将至。</em></h1><p>选好你的角色，等待战友进入。角色可以重复。</p></div><div className="seats">{[0,1,2].map(i=>{const player=view.players[i];return <div className={`seat player-${i} ${player?'':'empty-seat'}`} key={i}><span className="seat-number">0{i+1}</span>{player?<><div className="seat-avatar">{player.role?ROLE_MAP[player.role].mark:'?'}</div><div className="seat-copy"><b>{player.name}{player.id===view.hostId&&<small>房主</small>}{player.id===view.me.id&&<small>你</small>}</b><span>{player.role?ROLE_MAP[player.role].name:'正在选择角色'}</span></div><span className={`seat-ready ${player.ready?'ready':''}`}>{!player.online?'离线':player.ready?'已准备':'待准备'}</span></>:<><div className="seat-avatar">+</div><div className="seat-copy"><b>等待指挥官</b><span>分享房间码邀请朋友</span></div></>}</div>;})}</div><LanAccess compact/><div className="section-heading"><h2>选择角色</h2><span>10 位可选 / 允许重复</span></div><div className="role-grid">{ROLES.map(role=><button className={`role-choice ${me.role===role.id?'selected':''}`} key={role.id} aria-pressed={me.role===role.id} disabled={disabled} onClick={()=>onAct({type:'selectRole',roleId:role.id})}><span className="role-mark">{role.mark}</span><b>{role.name}</b><span>{role.income}<small> 新兵 / 轮</small></span>{me.role===role.id&&<i className="selected-tick"><Icon name="check" size={12}/></i>}</button>)}</div><div className="role-detail">{selected?<><div><span className="eyebrow">{selected.name}</span><h3>“{selected.quote}”</h3></div><p>{selected.skill}</p></>:<p>选择一位角色，查看他的作战能力。</p>}</div><div className="lobby-actions"><button className={`button ${me.ready?'secondary':'primary'}`} disabled={disabled||!me.role} onClick={()=>onAct({type:'ready',ready:!me.ready})}>{me.ready?'取消准备':'准备'}<Icon name={me.ready?'close':'check'}/></button>{view.hostId===view.me.id&&<button className="button primary" disabled={disabled||!canStart} onClick={()=>onAct({type:'start'})}>开始对局<Icon name="arrow"/></button>}</div><p className="form-note">{view.players.length<3?'还需 '+(3-view.players.length)+' 位朋友加入。':!canStart?'三人都选角并准备后，由房主开始。':'所有人已就绪，准备进入战场。'}</p></main>;
}

function OwnerSelect({view,value,onChange,label,disabled=false}:{view:RoomView;value:PlayerId|null;onChange:(id:PlayerId|null)=>void;label:string;disabled?:boolean}) {
  return <select aria-label={label} value={value??''} onChange={e=>onChange(e.target.value||null)} disabled={disabled}><option value="">无人占领</option>{view.players.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>;
}

function DeploymentForm({view, disabled, onAct, selectedRegion}: {
  view: RoomView; disabled: boolean; onAct: (command: Command) => void; selectedRegion: RegionId | null;
}) {
  const me = view.players.find(player => player.id === view.me.id)!;
  const [allocation, setAllocation] = useState<Allocation>(emptyAllocation);
  const [stance, setStance] = useState<Stance>('normal');
  const [copy, setCopy] = useState<CopySkill>('backwater');
  const budget = me.role === 'tactician' ? {normal: 9, attack: 15, defend: 0}[stance] : view.me.baseIncome;
  const allocated = (amounts: Allocation) => Object.values(amounts).reduce((sum, count) => sum + count, 0);
  const remaining = budget - allocated(allocation);
  const update = (region: RegionId, value: number, relative = false) => {
    setAllocation(current => {
      const amount = relative ? current[region] + value : value;
      const limit = budget - allocated(current) + current[region];
      const count = Number.isFinite(amount) ? Math.floor(amount) : 0;
      return {...current, [region]: Math.max(0, Math.min(limit, count))};
    });
  };
  const chooseStance = (next: Stance) => { setStance(next); setAllocation(emptyAllocation()); };
  const submit = () => {
    const command: Command = me.role === 'tactician'
      ? {type: 'deploy', allocation, stance, ...(stance === 'attack' ? {copy} : {})}
      : {type: 'deploy', allocation};
    onAct(command);
  };
  const rows = selectedRegion ? [selectedRegion, ...REGIONS.filter(region => region !== selectedRegion)] : REGIONS;

  return <>
    <div className="action-heading">
      <div><span className="eyebrow">SECRET DEPLOYMENT</span><h2>部署你的新兵</h2></div>
      <div className="budget"><b>{remaining}</b><span>剩余 / 共 {budget} 兵</span></div>
    </div>
    {me.role === 'tactician' && <div className="stance-panel">
      <div className="segmented">
        <button disabled={disabled} className={stance === 'normal' ? 'active' : ''} onClick={() => chooseStance('normal')}>常态 · 9兵</button>
        <button disabled={disabled} className={stance !== 'normal' ? 'active' : ''} onClick={() => chooseStance(view.me.tacticToken)}>
          {view.me.tacticToken === 'attack' ? '攻势 · 15兵' : '守势 · 0兵'}
        </button>
      </div>
      {stance === 'attack' && <div className="copy-options">
        <span>本轮复制</span>
        <button className={copy === 'backwater' ? 'active' : ''} disabled={disabled} onClick={() => setCopy('backwater')}>背水</button>
        <button className={copy === 'chaos' ? 'active' : ''} disabled={disabled} onClick={() => setCopy('chaos')}>乱世枭雄</button>
      </div>}
      {stance === 'defend' && <p className="subtle-note">服务器向你回合开始时实际占领的各区增加6兵。加兵区域和结果保密。</p>}
    </div>}
    {me.role === 'investor' && <p className="subtle-note">毒伤后，投向原有实际占区的剩余新兵 ×1.3 向上取整，由服务器秘密结算。</p>}
    <div className="allocation-list">
      {rows.map(region => <div className={`allocation-row${selectedRegion === region ? ' is-targeted' : ''}`} key={region}>
        <span className="allocation-region">{region}<small>{REGION_NAMES[REGIONS.indexOf(region)]}</small></span>
        <span className="allocation-owner">{playerName(view, view.announcement[region])}</span>
        <div className="stepper">
          <button aria-label={`${region}区减少1兵`} disabled={disabled || allocation[region] === 0} onClick={() => update(region, -1, true)}>−</button>
          <input aria-label={`${region}区分兵`} inputMode="numeric" type="number" min={0} max={budget}
            value={allocation[region]} disabled={disabled || budget === 0} onChange={event => update(region, event.currentTarget.valueAsNumber)} />
          <button aria-label={`${region}区增加1兵`} disabled={disabled || remaining <= 0} onClick={() => update(region, 1, true)}>+</button>
        </div>
      </div>)}
    </div>
    <div className="allocation-track" aria-hidden="true">
      {REGIONS.map((region, index) => <span key={region} className={`allocation-color-${index}`}
        style={{width: `${budget ? allocation[region] / budget * 100 : 0}%`}} />)}
    </div>
    <button className="button primary full" disabled={disabled || remaining !== 0} onClick={submit}>确认分兵<Icon name="lock" /></button>
    <p className="form-note">{remaining > 0 ? `还需分配 ${remaining} 兵。` : '提交后锁定，其他玩家看不到你的分兵。'}</p>
  </>;
}

function PhaseControls({view, disabled, onAct, selectedRegion}: {
  view: RoomView; disabled: boolean; onAct: (command: Command) => void; selectedRegion: RegionId | null;
}) {
  const me=view.players.find(p=>p.id===view.me.id)!;
  const [regions,setRegions]=useState<RegionId[]>([]);
  const [predictions,setPredictions]=useState<Ownership>(emptyOwnership);
  const [edits,setEdits]=useState<Partial<Ownership>>({});
  const waiting=view.players.filter(p=>!p.submitted);
  const eligible=(view.phase==='deployment') || (view.phase==='poison'&&me.role==='poison') || (view.phase==='gamble'&&me.role==='gambler'&&view.round<10) || (view.phase==='fog'&&me.role==='zhuge') || (view.phase==='thief'&&me.role==='thief'&&view.me.thiefUses>0) || (view.phase==='seer'&&me.role==='seer'&&view.me.seerUses>0);
  const toggleRegion=(region:RegionId)=>setRegions(current=>current.includes(region)?current.filter(r=>r!==region):current.length<2?[...current,region]:[current[1],region]);
  if(me.submitted || !eligible) return <div className="waiting-state"><div className="waiting-icon"><Icon name={eligible&&me.submitted?'lock':'signal'} size={25}/></div><h2>{eligible&&me.submitted?'本阶段已锁定':'等待战线推进'}</h2><p>{eligible&&me.submitted?'你的行动已由服务器保存。':'本阶段由对应角色秘密行动。'}</p><div className="waiting-names">{waiting.map(p=><span key={p.id}><i/>{p.name}</span>)}</div><small>{waiting.length?`等待 ${waiting.map(p=>p.name).join('、')}`:'正在统一结算…'}</small>{view.me.submission?.type==='deploy'&&<div className="my-submission"><span>我的已锁定部署</span><div>{REGIONS.map(r=><b key={r}>{r}<small>{view.me.submission?.type==='deploy'?view.me.submission.allocation[r]:0}</small></b>)}</div></div>}</div>;
  if(view.phase==='deployment') return <DeploymentForm view={view} disabled={disabled} onAct={onAct} selectedRegion={selectedRegion}/>;
  if(view.phase==='poison') return <><div className="action-heading"><div><span className="eyebrow">CLASSIFIED / POISON</span><h2>布下两处毒域</h2></div><span className="count-tag">{regions.length} / 2</span></div><p className="panel-description">所选区域整局持续生效。每轮对自己扣1兵，对他人扣3兵；各毒师独立叠加。</p><RegionPicker selected={regions} disabled={disabled} onToggle={toggleRegion}/><button className="button primary full" disabled={disabled||regions.length!==2} onClick={()=>onAct({type:'poison',regions})}>确认毒域<Icon name="lock"/></button><p className="form-note">仅你知道自己的毒区，开局提交后不可更改。</p></>;
  if(view.phase==='gamble') return <><div className="action-heading"><div><span className="eyebrow">CLASSIFIED / GAMBLE</span><h2>下注这轮真实战果</h2></div><span className="role-mark small">运</span></div><p className="panel-description">预测神盗交换前的真实归属。大雾只影响公告，不影响评分。</p><div className="owner-choices">{REGIONS.map(r=><label key={r}><b>{r}<span>区</span></b><OwnerSelect view={view} value={predictions[r]} onChange={id=>setPredictions({...predictions,[r]:id})} label={`${r}区预测占领者`} disabled={disabled}/></label>)}</div><div className="payout-strip"><span>命中</span>{[5,7,9,12,14,17].map((n,i)=><div key={n}><small>{i}</small><b>{n}</b></div>)}<span>下轮<br/>新兵</span></div><button className="button primary full" disabled={disabled} onClick={()=>onAct({type:'guess',use:true,predictions})}>确认预测<Icon name="lock"/></button><button className="button text full" disabled={disabled} onClick={()=>onAct({type:'guess',use:false})}>跳过技能</button></>;
  if(view.phase==='fog') return <><div className="action-heading"><div><span className="eyebrow">CLASSIFIED / FOG</span><h2>以大雾重写公告</h2></div><span className="count-tag">{Object.keys(edits).length} / 2</span></div><p className="panel-description">下方仅向你展示战后真实归属。最多修改两区公告；同类技能按本轮顺序覆盖。</p><div className="owner-choices fog-choices">{REGIONS.map(r=>{const enabled=Object.hasOwn(edits,r);return <div className="fog-row" key={r}><label className="fog-toggle"><input type="checkbox" aria-label={`修改${r}区公告`} checked={enabled} disabled={disabled||(!enabled&&Object.keys(edits).length>=2)} onChange={e=>setEdits(previous=>{const next={...previous};if(e.target.checked)next[r]=view.me.fogTruth?.[r]??null;else delete next[r];return next;})}/><b>{r}</b><span>真实：{playerName(view,view.me.fogTruth?.[r]??null)}</span></label>{enabled&&<OwnerSelect view={view} value={edits[r]??null} onChange={id=>setEdits({...edits,[r]:id})} label={`${r}区公告占领者`} disabled={disabled}/>}</div>;})}</div><button className="button primary full" disabled={disabled} onClick={()=>onAct({type:'fog',edits})}>确认公告<Icon name="lock"/></button><button className="button text full" disabled={disabled} onClick={()=>onAct({type:'fog',edits:{}})}>跳过技能</button><p className="form-note">大雾修改会沿用于本轮交换后的更新公告。</p></>;
  if(view.phase==='thief') return <><div className="action-heading"><div><span className="eyebrow">CLASSIFIED / SWAP</span><h2>偷梁换柱</h2></div><span className="count-tag">剩余 {view.me.thiefUses} 次</span></div><p className="panel-description">选择两区，只交换人数。空地收到的兵立即清零；有主区域换到0兵即失去占领。</p><RegionPicker selected={regions} disabled={disabled} onToggle={toggleRegion}/>{regions.length===2&&<div className="swap-preview"><b>{regions[0]}</b><span>⇄</span><b>{regions[1]}</b></div>}<button className="button primary full" disabled={disabled||regions.length!==2} onClick={()=>onAct({type:'swap',use:true,regions:[regions[0],regions[1]]})}>确认交换<Icon name="lock"/></button><button className="button text full" disabled={disabled} onClick={()=>onAct({type:'swap',use:false})}>跳过技能</button><p className="form-note">每轮最多一次；多人交换按本轮顺序逐次处理。</p></>;
  if(view.phase==='seer') return <><div className="action-heading"><div><span className="eyebrow">CLASSIFIED / RECON</span><h2>窥见迷雾中的兵力</h2></div><span className="count-tag">剩余 {view.me.seerUses} 次</span></div><div className="recon-illustration" aria-hidden="true"><Icon name="eye" size={56}/><i/><i/></div><p className="panel-description centered">私下查看交换后五区真实人数。<br/>不会获得真实占领者信息。</p><button className="button primary full" disabled={disabled} onClick={()=>onAct({type:'peek',use:true})}>发动窥见<Icon name="eye"/></button><button className="button text full" disabled={disabled} onClick={()=>onAct({type:'peek',use:false})}>跳过技能</button></>;
  return null;
}

function RegionPicker({selected,disabled,onToggle}:{selected:RegionId[];disabled:boolean;onToggle:(r:RegionId)=>void}) {
  return <div className="region-picker">{REGIONS.map((r,i)=><button key={r} className={selected.includes(r)?'selected':''} aria-pressed={selected.includes(r)} disabled={disabled} onClick={()=>onToggle(r)}><span>{r}</span><small>{REGION_NAMES[i]}</small>{selected.includes(r)&&<i>{selected.indexOf(r)+1}</i>}</button>)}</div>;
}

function Reports({view}:{view:RoomView}) {
  const [open,setOpen]=useState(false);
  const myRole=view.players.find(p=>p.id===view.me.id)?.role;
  return <section className="reports"><button className="reports-toggle" aria-expanded={open} onClick={()=>setOpen(!open)}><span><Icon name="flag" size={17}/> 战报与私人记录</span><span>{view.history.length} 轮 <b>{open?'−':'+'}</b></span></button>{open&&<div className="report-content">{myRole==='poison'&&view.me.poisonRegions.length>0&&<div className="private-record"><span className="eyebrow">你的秘密毒域</span><p>{view.me.poisonRegions.join(' · ')} 区</p></div>}{view.me.peekHistory.map(reading=><div className="private-record" key={reading.round}><span className="eyebrow">仅你可见 / 第{reading.round}轮窥见</span><div className="peek-counts">{REGIONS.map(r=><div key={r}><span>{r}</span><b>{formatTroops(reading.counts[r])}</b></div>)}</div><small>此记录仅包含当时人数，不提供真实归属。</small></div>)}{[...view.history].reverse().map(round=><article className="round-report" key={round.round}><header><b>ROUND {String(round.round).padStart(2,'0')}</b><span>最终公告</span></header><div className="report-regions">{REGIONS.map(r=><div className={`owner-${playerIndex(view,round.announcement[r])}`} key={r}><b>{r}</b><span>{playerName(view,round.announcement[r])}</span></div>)}</div>{Object.entries(round.gamblerHits).map(([id,hits])=><p className="gamble-result" key={id}>{playerName(view,id)} · 预测命中 <b>{hits}</b> 区</p>)}</article>)}{view.history.length===0&&view.me.peekHistory.length===0&&<p className="empty-copy">第一轮结束后，战报将在这里归档。</p>}</div>}</section>;
}

function Final({view,disabled,onAct}:{view:RoomView;disabled:boolean;onAct:(c:Command)=>void}) {
  return <section className="final-panel"><span className="eyebrow">{view.phase==='aborted'?'OPERATION CLOSED':'AFTER ACTION REPORT'}</span><h1>{view.phase==='aborted'?'战线已关闭':'迷雾散去，胜负已定。'}</h1>{view.phase==='aborted'?<p>房主结束了这场对局，本局不判定胜者。</p>:<><p>十轮行动结束。最终战场已公开真实归属与兵力。</p><div className="ranking-list">{view.final?.ranking.map(result=>{const player=view.players.find(p=>p.id===result.playerId);return <div className={`ranking-row ${result.rank===1?'winner':''}`} key={result.playerId}><span className="rank-number">{String(result.rank).padStart(2,'0')}</span><div><b>{player?.name}{result.playerId===view.me.id&&<small>你</small>}</b><span>{player?.role?ROLE_MAP[player.role].name:''}</span></div><div className="rank-score"><b>{result.regions}<small> 区</small></b><span>{formatTroops(result.troops)} 兵</span></div></div>;})}</div></>}{view.hostId===view.me.id?<button className="button primary full" disabled={disabled} onClick={()=>onAct({type:'rematch'})}>重新选角，再来一局<Icon name="arrow"/></button>:<p className="form-note">等待房主开启下一局，或退出后重新加入。</p>}</section>;
}

function Match({view, disabled, onAct}: {view: RoomView; disabled: boolean; onAct: (command: Command) => void}) {
  const ended = view.phase === 'finished' || view.phase === 'aborted';
  const turn = `${view.gameId}-${view.round}-${view.phase}`;
  const [selection, setSelection] = useState<{turn: string; region: RegionId} | null>(null);
  const canDeploy = view.phase === 'deployment' && !view.me.submission;
  const selectedRegion = canDeploy && selection?.turn === turn ? selection.region : null;
  const selectRegion = (region: RegionId) => setSelection(current =>
    current?.turn === turn && current.region === region ? null : {turn, region});

  return <main className="game page">
    <div className="round-header">
      <div>
        <span className="eyebrow">{view.phase === 'finished' ? 'MISSION COMPLETE' : ended ? 'MISSION CLOSED' : 'CURRENT OPERATION'}</span>
        <h1>ROUND <b>{String(view.round).padStart(2, '0')}</b><small>/ 10</small></h1>
      </div>
      <span className={`phase-pill${ended ? ' ended' : ''}`}><i className="status-dot" />{PHASE_LABELS[view.phase]}</span>
    </div>
    <Players view={view} />
    <Board view={view} selected={selectedRegion} onSelect={canDeploy && !disabled ? selectRegion : undefined} />
    {ended ? <Final view={view} disabled={disabled} onAct={onAct} /> : <>
      <div className="resolution-order">
        <span>本轮处理顺序</span>
        <div>{view.order.map((id, index) => <span key={id}>{index > 0 && <i>→</i>}{playerName(view, id)}</span>)}</div>
      </div>
      {Object.keys(view.gamblerHits).length > 0 && <div className="live-hits">
        {Object.entries(view.gamblerHits).map(([id, hits]) => <span key={id}>{playerName(view, id)} 预测命中 <b>{hits}</b> 区</span>)}
      </div>}
      <section className="action-panel" aria-label={PHASE_LABELS[view.phase]}>
        <PhaseControls key={turn} view={view} disabled={disabled} onAct={onAct} selectedRegion={selectedRegion} />
      </section>
    </>}
    <Reports view={view} />
  </main>;
}

export default function App() {
  const room=useRoom();
  const [help,setHelp]=useState(false);
  const [confirm,setConfirm]=useState<'abort'|'leave'|null>(null);
  const [copyMessage,setCopyMessage]=useState('');
  const view=room.view;
  const active=!!view&&!['lobby','finished','aborted'].includes(view.phase);
  const disabled=room.busy||!!room.pending||!room.connected||room.restoring;
  const copyRoom=async()=>{
    if(!view)return;
    try {
      if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(view.code);
      else {
        const area=document.createElement('textarea');area.value=view.code;area.style.position='fixed';area.style.opacity='0';document.body.appendChild(area);area.select();
        const success=document.execCommand('copy');area.remove();if(!success)throw new Error('copy');
      }
      setCopyMessage('已复制');
    }catch{setCopyMessage('请长按房间码复制');}
    setTimeout(()=>setCopyMessage(''),2500);
  };
  return <div className={`app ${view?'in-room':''}`}><header className="topbar"><a className="wordmark" href="#" onClick={e=>e.preventDefault()} aria-label="隐形战争"><span className="brand-symbol">隐</span><span>隐形战争<small>INVISIBLE WAR</small></span></a><div className="topbar-actions">{view&&<button className="room-code" onClick={copyRoom} aria-label={`复制房间码 ${view.code}`}><small>{copyMessage||'房间码'}</small><b>{view.code}</b><Icon name="copy" size={15}/></button>}<button className="icon-button" aria-label="规则说明" onClick={()=>setHelp(true)}><Icon name="help"/></button></div></header>{(!room.connected || room.restoring)&&<div className={`connection-banner ${room.connected?'restoring':''}`} role="status"><i className="status-dot"/><span>{room.restoring?'正在恢复你的身份与战线…':'通讯中断，身份与行动保存在本机。'}</span><button onClick={room.reconnect}>重连</button></div>}{room.error&&<div className="error-banner" role="alert"><span>{room.error}</span>{room.pending?<button disabled={!room.connected||room.busy} onClick={room.retry}>重试确认</button>:<button aria-label="关闭提示" onClick={room.dismissError}><Icon name="close" size={16}/></button>}</div>}{!view ? room.session||room.entryIntent?<main className="restore-screen"><div className="waiting-icon"><Icon name="signal" size={32}/></div><span className="eyebrow">RECONNECTING TO {room.session?.code??room.entryIntent?.code??'NEW ROOM'}</span><h1>返回你的战线</h1><p>正在恢复身份和最新进度。<br/>同一浏览器可继续原来的对局。</p><button className="button primary" onClick={room.reconnect} disabled={!room.connected||room.restoring}>重新获取进度<Icon name="arrow"/></button>{room.error&&!room.entryIntent&&<button className="button text" onClick={room.clearRoom}>返回入口</button>}</main>:<Home connected={room.connected} busy={room.busy} onEnter={room.enter}/>:<>{view.phase==='lobby'?<Lobby view={view} disabled={disabled} onAct={room.act}/>:<Match view={view} disabled={disabled} onAct={room.act}/>}<footer className="room-footer">{credit()}<div>{active?view.hostId===view.me.id&&<button onClick={()=>setConfirm('abort')} disabled={disabled}>结束对局</button>:<button onClick={()=>setConfirm('leave')} disabled={disabled}>退出房间</button>}</div></footer></>}{room.busy&&room.pending&&<div className="saving-toast" role="status"><span className="spinner"/> 正在保存行动…</div>}{help&&<Rules close={()=>setHelp(false)}/>} {confirm&&<Modal title={confirm==='abort'?'结束当前对局？':'退出当前房间？'} onClose={()=>setConfirm(null)}><div className="confirm-copy"><p>{confirm==='abort'?'这会结束三人的当前对局，不判定胜者。之后可以在同一房间重新选角开局。':'退出后会空出你的席位，重新加入需要房间码。'}</p><button className="button danger full" disabled={disabled} onClick={()=>{room.act({type:confirm});setConfirm(null);}}>{confirm==='abort'?'确认结束对局':'确认退出房间'}</button><button className="button text full" onClick={()=>setConfirm(null)}>继续留在房间</button></div></Modal>}</div>;
}
