import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Board} from '../client/Battlefield.js';
import {REGION_NAMES} from '../client/boardLayout.js';
import {REGIONS, TROOP_SCALE, emptyAllocation, type RegionId, type RoomView} from '../shared/protocol.js';
import '../client/styles.css';
import './offline.css';

const players = ['北辰','青川','南风'].map((name,i) => ({id:String(i), name, role:null, ready:true, online:true, submitted:false}));
const sample: RoomView = {
  code:'', hostId:'0', gameId:'sample', version:1, phase:'deployment', round:10, order:['0','1','2'],
  players, announcement:{A:'0',B:'1',C:'2',D:'0',E:'1'}, history:[], gamblerHits:{},
  me:{id:'0', baseIncome:10, tacticToken:'attack', seerUses:0, thiefUses:0, poisonRegions:[], submission:null, peekHistory:[]},
};
const result: RoomView = {...sample,phase:'finished', final:{ranking:[],board:{
  A:{owner:'0',troops:25*TROOP_SCALE}, B:{owner:'1',troops:78*TROOP_SCALE},
  C:{owner:'2',troops:54*TROOP_SCALE}, D:{owner:'0',troops:57*TROOP_SCALE},
  E:{owner:'0',troops:8*TROOP_SCALE},
}}};

function Preview() {
  const [final,setFinal]=useState(false);
  const [region,select]=useState<RegionId>('C');
  const [allocation,allocate]=useState(emptyAllocation);
  const remaining=10-Object.values(allocation).reduce((a,b)=>a+b,0);
  function change(n:number) {
    if(n>remaining || allocation[region]+n<0)return;
    allocate({...allocation,[region]:allocation[region]+n});
  }
  return <div className="app standalone"><main className="game page">
    <header className="preview-head">
      <div className="wordmark"><span className="brand-symbol">隐</span><span>隐形战争<small>INVISIBLE WAR</small></span></div>
      <span className="preview-tag"><i className="status-dot"/> 离线沙盘预览</span>
      <button className="demo-switch" onClick={()=>setFinal(!final)}>{final?'返回分兵':'查看终局'}</button>
    </header>
    <Board view={final?result:sample} selected={final?null:region} onSelect={final?undefined:select}/>
    {final ? <section className="trial-result"><h2>南湾的旗帜变了</h2><p>这局示例中，最后公告把南湾写成了青川的领地。切换「最后公告」和「真实结果」，看看 E 区的旗色和驻军。</p></section> : <section className="trial-controls">
      <div className="trial-row">
        <div><h2>{region} 区 · {REGION_NAMES[REGIONS.indexOf(region)]}</h2><p aria-live="polite">剩余 {remaining} / 10 兵</p></div>
        <div className="trial-stepper"><button aria-label="减少1兵" disabled={allocation[region]===0} onClick={()=>change(-1)}>−</button><b aria-live="polite">{allocation[region]}</b><button aria-label="增加1兵" disabled={!remaining} onClick={()=>change(1)}>＋</button></div>
        <button className="reset-trial" onClick={()=>allocate(emptyAllocation())}>重置</button>
      </div>
      <div className="trial-strip">{REGIONS.map(id=><button key={id} onClick={()=>select(id)} aria-pressed={id===region}>{id}<b>{allocation[id]}</b></button>)}</div>
    </section>}
    <footer><span>示例数据 · 不连接房间，不写入存档</span><span>原作　isin ，R　 /　模型　KayKit</span></footer>
  </main></div>;
}
createRoot(document.getElementById('root')!).render(<Preview/>);
