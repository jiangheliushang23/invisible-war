import {useCallback, useEffect, useRef, useState} from 'react';
import {io, type Socket} from 'socket.io-client';
import type {ActionEnvelope, ClientToServerEvents, Command, EnterResult, Reply, RoomView, ServerToClientEvents, Session} from '../shared/protocol.js';

const STORAGE_KEY = 'invisible-war.session.v1';
const ENTRY_KEY = 'invisible-war.entry.v1';
interface SavedSession {session:Session; pending:ActionEnvelope|null}
interface EntryIntent {nickname:string;code?:string;requestToken:string}

function readSaved():SavedSession|null {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as SavedSession|null;
    return value?.session?.token && value.session.code && value.session.playerId ? value : null;
  } catch { return null; }
}

function writeSaved(session:Session|null, pending:ActionEnvelope|null) {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify({session,pending}));
    else localStorage.removeItem(STORAGE_KEY);
  } catch { /* The current page remains usable when browser storage is unavailable. */ }
}

function readEntry():EntryIntent|null {
  try {
    const intent=JSON.parse(localStorage.getItem(ENTRY_KEY)??'null') as EntryIntent|null;
    return intent?.nickname && intent.requestToken?.length>=43 ? intent:null;
  } catch {return null;}
}

function randomId(length=16):string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, n=>n.toString(16).padStart(2,'0')).join('');
}

export function useRoom() {
  const [saved] = useState(readSaved);
  const [entryIntent,setEntryIntent] = useState(readEntry);
  const [session,setSession] = useState<Session|null>(saved?.session ?? null);
  const [view,setView] = useState<RoomView|null>(null);
  const [connected,setConnected] = useState(false);
  const [restoring,setRestoring] = useState(!!saved||!!entryIntent);
  const [busy,setBusy] = useState(false);
  const [pending,setPending] = useState<ActionEnvelope|null>(saved?.pending ?? null);
  const [error,setError] = useState('');
  const socketRef = useRef<Socket<ServerToClientEvents,ClientToServerEvents>|null>(null);
  const sessionRef = useRef(session);
  const viewRef = useRef(view);
  const pendingRef = useRef(pending);
  const sendingRef = useRef(false);
  const entryRef = useRef(entryIntent);
  const entrySendingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const retryRef = useRef<()=>void>(()=>{});
  const retryEntryRef = useRef<()=>void>(()=>{});

  const applyView = useCallback((next:RoomView) => {
    if (!sessionRef.current || next.code !== sessionRef.current.code) return;
    const previous = viewRef.current;
    if (previous?.code === next.code && next.version < previous.version) return;
    viewRef.current = next;
    setView(next);
  },[]);

  const savePending = useCallback((next:ActionEnvelope|null)=>{
    pendingRef.current = next;
    setPending(next);
    writeSaved(sessionRef.current,next);
  },[]);

  const saveEntry = useCallback((intent:EntryIntent|null)=>{
    entryRef.current=intent;setEntryIntent(intent);
    try{if(intent)localStorage.setItem(ENTRY_KEY,JSON.stringify(intent));else localStorage.removeItem(ENTRY_KEY);}catch{/* Current connection can still acknowledge entry. */}
  },[]);

  const clearRoom = useCallback(()=>{
    sessionRef.current = null;
    viewRef.current = null;
    pendingRef.current = null;
    sendingRef.current = false;
    entrySendingRef.current = false;
    clearTimeout(timerRef.current);
    writeSaved(null,null);
    saveEntry(null);
    setSession(null); setView(null); setPending(null); setBusy(false); setRestoring(false);
  },[saveEntry]);

  const retry = useCallback(()=>{
    const socket = socketRef.current;
    const envelope = pendingRef.current;
    if (!socket?.connected || !envelope || sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true); setError('');
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(()=>{
      sendingRef.current = false; setBusy(false);
      setError('尚未收到确认。行动已保存在本机，请重试或等待重新连接。');
    },10000);
    socket.emit('room:action',envelope,(reply:Reply<RoomView|null>)=>{
      if (pendingRef.current?.actionId !== envelope.actionId) return;
      clearTimeout(timerRef.current);
      sendingRef.current = false; setBusy(false); savePending(null);
      if (!reply.ok) { setError(reply.error.message); return; }
      setError('');
      if (envelope.command.type === 'leave') clearRoom();
      else if (reply.data) applyView(reply.data);
    });
  },[applyView,clearRoom,savePending]);
  retryRef.current = retry;

  const retryEntry = useCallback(()=>{
    const socket=socketRef.current;
    const intent=entryRef.current;
    if(!socket?.connected||!intent||entrySendingRef.current)return;
    entrySendingRef.current=true;setBusy(true);setRestoring(true);setError('');
    clearTimeout(timerRef.current);
    timerRef.current=setTimeout(()=>{
      entrySendingRef.current=false;setBusy(false);setRestoring(false);
      setError('正在等待入房确认。重试会恢复同一席位。');
    },10000);
    const done=(reply:Reply<EnterResult>)=>{
      if(entryRef.current?.requestToken!==intent.requestToken)return;
      clearTimeout(timerRef.current);entrySendingRef.current=false;setBusy(false);setRestoring(false);
      if(!reply.ok){saveEntry(null);setError(reply.error.message);return;}
      sessionRef.current=reply.data.session;viewRef.current=null;
      setSession(reply.data.session);savePending(null);saveEntry(null);
      applyView(reply.data.view);setError('');
    };
    if(intent.code)socket.emit('room:join',{nickname:intent.nickname,code:intent.code,requestToken:intent.requestToken},done);
    else socket.emit('room:create',{nickname:intent.nickname,requestToken:intent.requestToken},done);
  },[applyView,saveEntry,savePending]);
  retryEntryRef.current=retryEntry;

  useEffect(()=>{
    const socket:Socket<ServerToClientEvents,ClientToServerEvents> = io({autoConnect:false});
    socketRef.current = socket;
    socket.on('connect',()=>{
      setConnected(true); setError('');
      if(entryRef.current){retryEntryRef.current();return;}
      const identity = sessionRef.current;
      if (!identity) { setRestoring(false); return; }
      setRestoring(true);
      clearTimeout(timerRef.current);
      timerRef.current=setTimeout(()=>{setRestoring(false);setError('恢复请求尚未确认，请重新获取进度。');},10000);
      socket.emit('room:resume',identity,(reply:Reply<RoomView>)=>{
        if(sessionRef.current?.token!==identity.token)return;
        clearTimeout(timerRef.current);
        setRestoring(false);
        if (!reply.ok) { setError(reply.error.message); return; }
        applyView(reply.data);
        retryRef.current();
      });
    });
    socket.on('disconnect',()=>{
      setConnected(false); setBusy(false); sendingRef.current = false;
      entrySendingRef.current = false;setRestoring(false);
      clearTimeout(timerRef.current);
    });
    socket.on('connect_error',()=>{setConnected(false);setRestoring(false);});
    socket.on('room:state',applyView);
    socket.on('room:removed',()=>{clearRoom();setError('已离开房间，可以创建或加入其他房间。');});
    socket.connect();
    return ()=>{clearTimeout(timerRef.current); socket.disconnect(); socketRef.current=null;};
  },[applyView,clearRoom]);

  const enter = useCallback((nickname:string,code?:string)=>{
    const socket = socketRef.current;
    if (!socket?.connected || busy) return;
    if(!entryRef.current)saveEntry({nickname,...(code?{code}:{}),requestToken:randomId(32)});
    retryEntryRef.current();
  },[busy,saveEntry]);

  const act = useCallback((command:Command)=>{
    const current = viewRef.current;
    if (!current || pendingRef.current || !socketRef.current?.connected) return;
    savePending({actionId:randomId(),gameId:current.gameId,round:current.round,phase:current.phase,command});
    retryRef.current();
  },[savePending]);

  const reconnect = useCallback(()=>{
    const socket = socketRef.current;
    if(socket?.connected&&entryRef.current){retryEntryRef.current();return;}
    if (socket?.connected && sessionRef.current) {
      const identity=sessionRef.current;
      setRestoring(true);setError('');
      clearTimeout(timerRef.current);
      timerRef.current=setTimeout(()=>{setRestoring(false);setError('恢复请求尚未确认，请重新获取进度。');},10000);
      socket.emit('room:resume',identity,(reply:Reply<RoomView>)=>{
        if(sessionRef.current?.token!==identity.token)return;
        clearTimeout(timerRef.current);
        setRestoring(false);
        if (!reply.ok) {setError(reply.error.message);return;}
        applyView(reply.data);retryRef.current();
      });
    } else socket?.connect();
  },[applyView]);

  return {session,entryIntent,view,connected,restoring,busy,pending,error,enter,act,retry,reconnect,clearRoom,dismissError:()=>setError('')};
}
