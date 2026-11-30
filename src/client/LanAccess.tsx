import {useEffect, useRef, useState} from 'react';

export function LanAccess({compact=false}:{compact?:boolean}) {
  const [urls,setUrls]=useState<string[]>([]);
  const [copied,setCopied]=useState('');
  const [message,setMessage]=useState('');
  const inputs=useRef<(HTMLInputElement|null)[]>([]);
  useEffect(()=>{
    const controller=new AbortController();
    void fetch('/api/lan',{signal:controller.signal,cache:'no-store'})
      .then(async response=>response.ok?response.json():null)
      .then((data:unknown)=>{
        if(data&&typeof data==='object'&&'urls' in data&&Array.isArray(data.urls)) {
          setUrls(data.urls.filter((url:unknown):url is string=>typeof url==='string'));
        }
      })
      .catch(()=>{/* Connection help must never interrupt the game. */});
    return ()=>controller.abort();
  },[]);

  async function copy(url:string,index:number) {
    let success=false;
    try {
      if(navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        success=true;
      }
    } catch {/* Plain HTTP may not permit the Clipboard API. */}
    if(!success) {
      const input=inputs.current[index];
      input?.focus();input?.select();input?.setSelectionRange(0,url.length);
      try {success=document.execCommand('copy');} catch {/* Leave the address selected for manual copying. */}
    }
    setCopied(success?url:'');
    setMessage(success?'地址已复制，发给同一网络的朋友即可。':'请长按或选中地址，手动复制给朋友。');
  }

  if(!urls.length)return null;
  const content=<div className="lan-content"><p>电脑和三位玩家的设备连接同一 Wi-Fi 或同一热点，无需外网。手机打开下面的地址，再用六位房间码加入。</p><div className="lan-addresses">{urls.map((url,index)=><div className="lan-address" key={url}><input aria-label={`手机访问地址 ${index+1}`} readOnly value={url} ref={element=>{inputs.current[index]=element;}} onFocus={event=>event.currentTarget.select()}/><button type="button" onClick={()=>void copy(url,index)} aria-label={`复制局域网地址 ${url}`}>{copied===url?'已复制':'复制'}</button></div>)}</div>{urls.length>1&&<p className="lan-tip">有多个地址时，使用与你的 Wi-Fi 或热点对应的地址。</p>}<p className="lan-tip">电脑保持开机、连接局域网且不休眠。若手机打不开，请检查电脑防火墙是否允许专用网络连接，并避免使用访客 Wi-Fi。</p>{message&&<p className="lan-message" role="status">{message}</p>}</div>;
  return compact?<details className="lan-access lan-compact"><summary>局域网联机 · 查看手机地址</summary>{content}</details>:<section className="lan-access" aria-label="局域网联机"><h2>局域网联机</h2>{content}</section>;
}
