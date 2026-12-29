"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";

type CallPermission = "none" | "audio" | "video";

class CallRequestError extends Error {
 constructor(message:string,readonly status:number){super(message);this.name="CallRequestError";}
}
type LiveCall = { id:string; conversation_id:string; caller_id:string; callee_id:string; call_type:"audio"|"video"; status:"ringing"|"active"|"ended"|"rejected"|"missed"; created_at:string };

const MEDIA_PERMISSION_TIMEOUT_MS = 25_000;
const ICE_GATHERING_TIMEOUT_MS = 30_000;
const PEER_CONNECTION_TIMEOUT_MS = 25_000;

async function requestCallMedia(
 mediaDevices: MediaDevices,
 callType: "audio" | "video",
): Promise<MediaStream> {
 const request = mediaDevices.getUserMedia({
  audio: { echoCancellation: true, noiseSuppression: true },
  video: callType === "video" ? { facingMode: { ideal: "user" } } : false,
 });
 let timedOut = false;
 let timer: ReturnType<typeof setTimeout> | null = null;
 void request.then((lateStream) => {
  if (timedOut) lateStream.getTracks().forEach((track) => track.stop());
 }, () => {});
 try {
  return await Promise.race([
   request,
   new Promise<MediaStream>((_, reject) => {
    timer = setTimeout(() => {
     timedOut = true;
     reject(new Error("The microphone or camera did not become ready. Check that no other app is using it, then tap Retry."));
    }, MEDIA_PERMISSION_TIMEOUT_MS);
   }),
  ]);
 } finally {
  if (timer !== null) clearTimeout(timer);
 }
}

export default function LiveCallControls({conversationId,otherMemberId,otherName,closed,myPermission,partnerPermission,currentUserId,permissionsLoaded,callRequest,open,otherPhotoUrl}:{conversationId:string;otherMemberId:string;otherName:string;otherPhotoUrl?:string|null;closed:boolean;myPermission:CallPermission;partnerPermission:CallPermission;currentUserId:string|null;permissionsLoaded:boolean;callRequest:{type:"audio"|"video";id:number}|null;open:boolean}) {
 const [call,setCall]=useState<LiveCall|null>(null);
 const [busy,setBusy]=useState(false);
 const [status,setStatus]=useState("");
 const [remoteAudioBlocked,setRemoteAudioBlocked]=useState(false);
 const [muted,setMuted]=useState(false);
 const [cameraOn,setCameraOn]=useState(true);
 const [cameraFacing,setCameraFacing]=useState<"user"|"environment">("user");
 const [safetyBusy,setSafetyBusy]=useState(false);
 const [reportOpen,setReportOpen]=useState(false);
 const [reportReason,setReportReason]=useState("");
 const [safetyNotice,setSafetyNotice]=useState("");
 const [remoteStream,setRemoteStream]=useState<MediaStream|null>(null);
 const [localStream,setLocalStream]=useState<MediaStream|null>(null);
 const localStreamRef=useRef<MediaStream|null>(null);
 const peer=useRef<RTCPeerConnection|null>(null);
 const mediaSession=useRef<string|null>(null);
 const audioEl=useRef<HTMLAudioElement|null>(null);
 const videoEl=useRef<HTMLVideoElement|null>(null);
 const localVideoEl=useRef<HTMLVideoElement|null>(null);
 const busyNegotiating=useRef(false);
 const alive=useRef(true);
 const callRef=useRef<LiveCall|null>(null);
 const currentUserIdRef=useRef<string|null>(null);
 const connectionGeneration=useRef(0);
 const disconnectGraceTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const mediaStatsTimer=useRef<ReturnType<typeof setInterval>|null>(null);
 const peerSessionWatchTimer=useRef<ReturnType<typeof setInterval>|null>(null);
 const peerSessionVersion=useRef<string|null>(null);
 const refreshGeneration=useRef(0);
 const handledCallRequest=useRef<number|null>(null);
 const startingCall=useRef(false);

 const api=useCallback(async(url:string,method="GET",body?:unknown)=>{
  let response: Response;
  try {
   response=await fetch(url,{method,credentials:"same-origin",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(32_000),...(body===undefined?{}:{body:JSON.stringify(body)})});
  } catch (error) {
   if(error instanceof DOMException && error.name==="TimeoutError") throw new CallRequestError("The call server took too long to respond. Please retry; your call has not been ended.",408);
   console.warn("[JoyHeart calls] request could not reach the call API", { method });
   throw new CallRequestError("The call service could not be reached. Check your internet connection and try again.",0);
  }
  const data=await response.json().catch(()=>null);
  if(!response.ok){
   console.warn("[JoyHeart calls] API request failed", { method, status: response.status });
   throw new CallRequestError(data?.error||"The call request failed.",response.status);
  }
  return data;
 },[]);
 const refresh=useCallback(async()=>{
  if(startingCall.current)return;
  const generation=++refreshGeneration.current;
  try{const data=await api("/api/conversations/"+encodeURIComponent(conversationId)+"/calls");if(alive.current&&refreshGeneration.current===generation){const candidate=data?.call??null;const discovered=candidate&&typeof candidate.id==="string"&&candidate.conversation_id===conversationId&&["ringing","active","ended","missed","rejected"].includes(candidate.status)?candidate as LiveCall:null;if(candidate&&!discovered){console.error("[JoyHeart calls] discovery returned an invalid session",{hasId:typeof candidate.id==="string",status:candidate.status});setCall(null);setStatus("Call details could not be verified. Refresh the conversation and try again.");return;}const terminal=discovered&&["ended","missed","rejected"].includes(discovered.status);setCall(terminal?null:discovered);if(!discovered){setStatus("");}else{setStatus(terminal?"The previous call has ended. You can start a new call.":"");}}}catch(error){if(alive.current&&refreshGeneration.current===generation&&error instanceof CallRequestError){setCall(null);if(error.status===401)setStatus("Your session has expired. Sign in again to use calls.");else if(error.status===403)setStatus("Call access is not currently permitted for this conversation.");else if(error.status===404)setStatus("");else if(error.status===503)setStatus("Live calling is not enabled right now. You can keep messaging.");else if(error.status===0)setStatus(error.message);else setStatus("Call status could not be checked (HTTP "+error.status+"). Please try again.");}}
 },[api,conversationId]);
 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),2500);return()=>clearInterval(timer);},[refresh]);
 useEffect(()=>{
  const incoming=call?.status==="ringing"&&call.callee_id===currentUserId;
  if(!incoming)return;
  let context:AudioContext|null=null;
  let interval:number|null=null;
  let stopped=false;
  const ring=()=>{
   if(stopped||!context||context.state!=="running")return;
   const playTone=(frequency:number,delay:number)=>{
    const oscillator=context!.createOscillator();
    const gain=context!.createGain();
    oscillator.type="sine";
    oscillator.frequency.value=frequency;
    gain.gain.setValueAtTime(0.0001,context!.currentTime+delay);
    gain.gain.exponentialRampToValueAtTime(0.075,context!.currentTime+delay+0.035);
    gain.gain.exponentialRampToValueAtTime(0.0001,context!.currentTime+delay+0.32);
    oscillator.connect(gain);gain.connect(context!.destination);
    oscillator.start(context!.currentTime+delay);
    oscillator.stop(context!.currentTime+delay+0.34);
   };
   playTone(660,0);playTone(880,0.38);
  };
  try{
   if(typeof window!=="undefined"&&"AudioContext" in window){
    context=new AudioContext();
    void context.resume().then(()=>{if(!stopped)ring();}).catch(error=>console.warn("[JoyHeart calls] ringtone audio was blocked",{errorType:error instanceof Error?error.name:"unknown"}));
    interval=window.setInterval(ring,1800);
   }
  }catch(error){console.warn("[JoyHeart calls] ringtone could not start",{errorType:error instanceof Error?error.name:"unknown"});}
  return()=>{
   stopped=true;
   if(interval!==null)window.clearInterval(interval);
   if(context&&context.state!=="closed")void context.close().catch(()=>{});
  };
 },[call?.id,call?.status,call?.callee_id,currentUserId]);
 useEffect(()=>{
  if(call?.status!=="active")return;
  let stopped=false;
  const beat=()=>{void api("/api/calls/"+encodeURIComponent(call.id)+"/heartbeat","POST",{}).catch(error=>{
   if(!stopped&&error instanceof CallRequestError&&(error.status===401||error.status===403||error.status===404)){
    setCall(null);
    setStatus(error.status===401?"Your session has expired. Sign in again to continue the call.":error.status===403?"Call access was withdrawn or is no longer permitted.":"The call ended or is no longer available. You can start a new call.");
   }
  });};
  void beat();
  const timer=setInterval(beat,25_000);
  return()=>{stopped=true;clearInterval(timer);};
 },[api,call?.id,call?.status]);
 useEffect(()=>{
  const attach=async(element:HTMLMediaElement|null,stream:MediaStream|null,label:string)=>{
   if(!element||!stream)return;
   // The audio element is the single remote audio output for both call types.
   // Keep the remote video element muted so video calls do not play the same
   // remote audio twice (which can sound like echo or feedback).
   element.muted=label==="video";
   element.srcObject=stream;
   try{await element.play();if(label==="audio"&&alive.current)setRemoteAudioBlocked(false);}
   catch(error){
    if(label==="audio"){
     const hasLiveRemoteAudio=stream.getAudioTracks().some(track=>track.readyState==="live");
     console.warn("[JoyHeart calls] remote audio playback attempt failed",{errorType:error instanceof Error?error.name:"unknown",hasLiveRemoteAudio,remoteAudioTrackCount:stream.getAudioTracks().length});
     void summarizePeerStats(peer.current).then(networkDiagnostics=>console.info("[JoyHeart calls] remote audio flow snapshot",{hasLiveRemoteAudio,networkDiagnostics}));
     if(alive.current){
      setRemoteAudioBlocked(hasLiveRemoteAudio);
      setStatus(hasLiveRemoteAudio?"Your browser could not start audio playback. Tap Enable audio to try again.":"Waiting for the other member's audio track. This is a media-delivery issue, not a microphone permission prompt.");
     }
    }else{
     console.warn("[JoyHeart calls] remote media playback blocked",{media:label,errorType:error instanceof Error?error.name:"unknown"});
     if(alive.current)setStatus("Your browser blocked "+label+" playback.");
    }
   }
  };
  void attach(audioEl.current,remoteStream,"audio");
  void attach(videoEl.current,remoteStream,"video");
  if(localVideoEl.current&&localStream){localVideoEl.current.srcObject=localStream;void localVideoEl.current.play().catch(error=>console.warn("[JoyHeart calls] local video preview blocked",{errorType:error instanceof Error?error.name:"unknown"}));}
 },[remoteStream,localStream]);
 const stopMedia=useCallback(()=>{
  connectionGeneration.current++;
  if(disconnectGraceTimer.current){clearTimeout(disconnectGraceTimer.current);disconnectGraceTimer.current=null;}
  if(mediaStatsTimer.current){clearInterval(mediaStatsTimer.current);mediaStatsTimer.current=null;}
  if(peerSessionWatchTimer.current){clearInterval(peerSessionWatchTimer.current);peerSessionWatchTimer.current=null;}
  peerSessionVersion.current=null;
  peer.current?.close();peer.current=null;
  localStreamRef.current?.getTracks().forEach(t=>t.stop());localStreamRef.current=null;setLocalStream(null);setRemoteStream(null);
  busyNegotiating.current=false;setRemoteAudioBlocked(false);setMuted(false);setCameraOn(true);setCameraFacing("user");
 },[]);
 useEffect(()=>{callRef.current=call;},[call]);
 useEffect(()=>{currentUserIdRef.current=currentUserId;},[currentUserId]);
 useEffect(()=>{
  alive.current=true;
  return()=>{
   // Component unmounts can happen during panel changes or responsive layout
   // transitions. Release local media only; explicit Answer/Decline/End actions
   // own server-side call transitions so navigation cannot terminate a live call.
   alive.current=false;refreshGeneration.current++;connectionGeneration.current++;
   if(disconnectGraceTimer.current){clearTimeout(disconnectGraceTimer.current);disconnectGraceTimer.current=null;}
   if(mediaStatsTimer.current){clearInterval(mediaStatsTimer.current);mediaStatsTimer.current=null;}
   if(peerSessionWatchTimer.current){clearInterval(peerSessionWatchTimer.current);peerSessionWatchTimer.current=null;}
   peerSessionVersion.current=null;
   peer.current?.close();peer.current=null;
   localStreamRef.current?.getTracks().forEach(t=>t.stop());localStreamRef.current=null;
  };
 },[]);
 const waitIce=async(pc:RTCPeerConnection)=>{
  if(pc.iceGatheringState!=="complete"){
   await new Promise<void>((resolve,reject)=>{
    const cleanup=()=>{clearTimeout(timeout);pc.removeEventListener("icegatheringstatechange",check);};
    const check=()=>{
     if(pc.iceGatheringState==="complete"){cleanup();resolve();}
     else if(pc.signalingState==="closed"){cleanup();reject(new Error("The media connection closed while preparing network routes."));}
    };
    const timeout=setTimeout(()=>{
     cleanup();
     console.warn("[JoyHeart calls] ICE gathering timed out",{
      timeoutMs:ICE_GATHERING_TIMEOUT_MS,
      gatheringState:pc.iceGatheringState,
      signalingState:pc.signalingState,
      candidateCount:(pc.localDescription?.sdp?.match(/^a=candidate:/gm)??[]).length,
     });
     reject(new Error("Your network is taking too long to prepare the media connection. Keep both phones online and tap Retry."));
    },ICE_GATHERING_TIMEOUT_MS);
    pc.addEventListener("icegatheringstatechange",check);
    check();
   });
  }
  const sdp=pc.localDescription?.sdp??"";
  if(!sdp.trim())throw new Error("The browser did not create a media connection description.");
  const candidateCount=(sdp.match(/^a=candidate:/gm)??[]).length;
  if(candidateCount===0)throw new Error("No usable network route was found for the call. Try another network or allow mobile data.");
 };
 const summarizePeerStats=async(pc:RTCPeerConnection|null)=>{
  if(!pc)return [];
  try{
   const report=await pc.getStats();
   const byId=new Map<string,Record<string,unknown>>();
   const rows:Record<string,unknown>[]=[];
   report.forEach(stat=>{
    const item=stat as unknown as Record<string,unknown>;
    rows.push(item);
    if(typeof item.id==="string")byId.set(item.id,item);
   });
   const selected=rows.find(item=>item.type==="candidate-pair"&&(item.selected===true||item.nominated===true&&item.state==="succeeded"));
   const transport=rows.find(item=>item.type==="transport"&&typeof item.selectedCandidatePairId==="string");
   const pair=selected??(transport?byId.get(String(transport.selectedCandidatePairId)):undefined);
   const candidate=(id:unknown)=>typeof id==="string"?byId.get(id):undefined;
   const local=candidate(pair?.localCandidateId);
   const remote=candidate(pair?.remoteCandidateId);
   const media=rows.filter(item=>item.type==="inbound-rtp"||item.type==="outbound-rtp").map(item=>({
    direction:item.type,
    kind:typeof item.kind==="string"?item.kind:typeof item.mediaType==="string"?item.mediaType:"unknown",
    bytes:typeof item.bytesReceived==="number"?item.bytesReceived:typeof item.bytesSent==="number"?item.bytesSent:0,
    packets:typeof item.packetsReceived==="number"?item.packetsReceived:typeof item.packetsSent==="number"?item.packetsSent:0,
    packetsLost:typeof item.packetsLost==="number"?item.packetsLost:undefined,
   })).slice(0,4);
   return [{
    iceState:pc.iceConnectionState,
    connectionState:pc.connectionState,
    signalingState:pc.signalingState,
    candidatePairState:typeof pair?.state==="string"?pair.state:"unknown",
    localCandidateType:typeof local?.candidateType==="string"?local.candidateType:"unknown",
    remoteCandidateType:typeof remote?.candidateType==="string"?remote.candidateType:"unknown",
    roundTripTimeMs:typeof pair?.currentRoundTripTime==="number"?Math.round(pair.currentRoundTripTime*1000):undefined,
    media,
   }];
  }catch{return [{statsUnavailable:true,iceState:pc.iceConnectionState,connectionState:pc.connectionState}];}
 };
 const waitForRemoteMedia=async(stream:MediaStream,callType:"audio"|"video")=>{
  const requiredKinds=callType==="video"?["audio","video"]:["audio"];
  const ready=()=>requiredKinds.every(kind=>stream.getTracks().some(track=>track.kind===kind&&track.readyState==="live"));
  if(ready())return;
  await new Promise<void>((resolve,reject)=>{
   const timeout=setTimeout(()=>{cleanup();reject(new Error(callType==="video"?"The media service connected, but the other member's audio or video did not arrive. Both members should tap Retry.":"The media service connected, but the other member's audio did not arrive. Both members should tap Retry."));},20_000);
   const changed=()=>{if(ready()){cleanup();resolve();}};
   const cleanup=()=>{clearTimeout(timeout);stream.removeEventListener("addtrack",changed);};
   stream.addEventListener("addtrack",changed);
   changed();
  });
 };
 const waitConnected=async(pc:RTCPeerConnection)=>{
  if(pc.connectionState==="connected")return;
  await new Promise<void>((resolve,reject)=>{
   const timeout=setTimeout(()=>{pc.removeEventListener("connectionstatechange",check);reject(new Error("The media connection did not become ready within 25 seconds. Check your mobile data or Wi-Fi and tap Retry."));},PEER_CONNECTION_TIMEOUT_MS);
   const check=()=>{
    if(pc.connectionState==="connected"){clearTimeout(timeout);pc.removeEventListener("connectionstatechange",check);resolve();}
    else if(pc.connectionState==="failed"||pc.connectionState==="closed"){clearTimeout(timeout);pc.removeEventListener("connectionstatechange",check);reject(new Error("The media connection failed before it was ready."));}
   };
   pc.addEventListener("connectionstatechange",check);
   check();
  });
 };
 const connect=async(session:LiveCall)=>{
  if(busyNegotiating.current||peer.current)return;busyNegotiating.current=true;
  const generation=++connectionGeneration.current;
  let pendingMutationToken:string|null=null;
  let diagnosticStage="media_permission";
  const isCurrent=()=>alive.current&&connectionGeneration.current===generation;
  const ensureCurrent=()=>{if(!isCurrent())throw new Error("This call has ended.");};
  try{
   if(!navigator.mediaDevices?.getUserMedia||typeof RTCPeerConnection==="undefined")throw new Error("This browser cannot start live calls. Open JoyHeart in an up-to-date browser and allow microphone access.");
   setStatus("Requesting microphone and camera permission…");
   let stream: MediaStream;
   const mediaRequestStartedAt=Date.now();
   try { stream=await requestCallMedia(navigator.mediaDevices,session.call_type); }
   catch(error) {
    console.warn("[JoyHeart calls] local media request failed",{
     callType:session.call_type,
     elapsedMs:Date.now()-mediaRequestStartedAt,
     errorName:error instanceof Error?error.name:"UnknownError",
    });
    if(error instanceof Error && error.message.includes("did not become ready")) throw error;
    if(error instanceof DOMException && (error.name==="NotAllowedError"||error.name==="PermissionDeniedError")) throw new Error("Allow microphone"+(session.call_type==="video"?" and camera":"")+" access in your browser settings, then try the call again.");
    if(error instanceof DOMException && error.name==="NotFoundError") throw new Error("No "+(session.call_type==="video"?"microphone or camera":"microphone")+" was found on this device.");
    if(error instanceof DOMException && error.name==="NotReadableError") throw new Error("Your microphone or camera is busy in another app. Close that app and try again.");
    throw new Error("The microphone or camera could not start. Check browser permissions and try again.");
   }
   console.info("[JoyHeart calls] local media ready",{
    callType:session.call_type,
    elapsedMs:Date.now()-mediaRequestStartedAt,
    audioTracks:stream.getAudioTracks().length,
    videoTracks:stream.getVideoTracks().length,
   });
   if(!isCurrent()){stream.getTracks().forEach(t=>t.stop());return;}localStreamRef.current=stream;setLocalStream(stream);
   diagnosticStage="ice_credentials";
   const ice=await api("/api/calls/"+encodeURIComponent(session.id)+"/ice");ensureCurrent();
   const pc=new RTCPeerConnection({iceServers:ice.iceServers});peer.current=pc;
   const incoming=new MediaStream();setRemoteStream(incoming);
   pc.ontrack=e=>{
    console.info("[JoyHeart calls] remote SFU track received",{kind:e.track.kind,mid:e.transceiver.mid,readyState:e.track.readyState,streamCount:e.streams.length});
    incoming.addTrack(e.track);
    e.track.onmute=()=>console.warn("[JoyHeart calls] remote media track muted",{kind:e.track.kind,readyState:e.track.readyState});
    e.track.onunmute=()=>console.info("[JoyHeart calls] remote media track resumed",{kind:e.track.kind,readyState:e.track.readyState});
    e.track.onended=()=>{
     if(!isCurrent())return;
     const remaining=incoming.getTracks().filter(track=>track!==e.track&&track.readyState==="live");
     setRemoteStream(new MediaStream(remaining));
     setStatus(remaining.length===0
      ?"The other member's media connection changed. Reconnecting…"
      :"The other member's media track changed.");
    };
    setRemoteStream(new MediaStream(incoming.getTracks()));
   };
   const scheduleRecovery=()=>{
    if(disconnectGraceTimer.current)return;
    setStatus("Connection interrupted. Trying to recover…");
    disconnectGraceTimer.current=setTimeout(()=>{
     disconnectGraceTimer.current=null;
     if(!isCurrent()||peer.current!==pc)return;
     if(pc.connectionState==="disconnected"||pc.connectionState==="failed"||pc.iceConnectionState==="disconnected"||pc.iceConnectionState==="failed"){
      void summarizePeerStats(pc).then(networkDiagnostics=>console.warn("[JoyHeart calls] media connection did not recover within grace window",{connectionState:pc.connectionState,iceConnectionState:pc.iceConnectionState,networkDiagnostics}));
      stopMedia();
      setStatus("Connection lost. Your call is still open. Tap Retry to reconnect.");
     }
    },8_000);
   };
   const clearRecovery=()=>{if(disconnectGraceTimer.current){clearTimeout(disconnectGraceTimer.current);disconnectGraceTimer.current=null;}};
   pc.oniceconnectionstatechange=()=>{
    console.info("[JoyHeart calls] ICE connection state changed",{state:pc.iceConnectionState});
    if(pc.iceConnectionState==="connected"||pc.iceConnectionState==="completed"){
     clearRecovery();setStatus("Connected securely.");
    }else if(pc.iceConnectionState==="disconnected")scheduleRecovery();
    else if(pc.iceConnectionState==="failed"){
     clearRecovery();
     void summarizePeerStats(pc).then(networkDiagnostics=>console.warn("[JoyHeart calls] ICE connection failed",{networkDiagnostics}));
     stopMedia();setStatus("The network path failed. Your call is still open. Tap Retry to reconnect.");
    }
   };
   pc.onconnectionstatechange=()=>{
    console.info("[JoyHeart calls] peer connection state changed",{state:pc.connectionState});
    if(pc.connectionState==="connected"){clearRecovery();setStatus("Connected securely.");}
    else if(pc.connectionState==="disconnected")scheduleRecovery();
    else if(pc.connectionState==="failed"){
     clearRecovery();
     void summarizePeerStats(pc).then(networkDiagnostics=>console.warn("[JoyHeart calls] peer connection failed",{networkDiagnostics}));
     stopMedia();setStatus("The connection failed. Your call is still open. Tap Retry to reconnect.");
    }
   };
   mediaStatsTimer.current=setInterval(()=>{
    if(!isCurrent()||peer.current!==pc||pc.connectionState!=="connected")return;
    void summarizePeerStats(pc).then(networkDiagnostics=>console.info("[JoyHeart calls] media flow health",{networkDiagnostics}));
   },10_000);
   stream.getTracks().forEach(track=>pc.addTransceiver(track,{direction:"sendonly"}));
   diagnosticStage="create_sfu_session";
   setStatus("Creating secure media connection…");
   const previousProviderSessionId=mediaSession.current;
   const created=await api("/api/calls/"+encodeURIComponent(session.id)+"/sfu","POST",previousProviderSessionId
    ?{replaceExisting:true,expectedProviderSessionId:previousProviderSessionId}:{});
   ensureCurrent();
   mediaSession.current=created.sessionId;
   diagnosticStage="publish_tracks";
   const offer=await pc.createOffer();await pc.setLocalDescription(offer);await waitIce(pc);
   const tracks=pc.getTransceivers().filter(t=>t.sender.track).map(t=>({mid:t.mid,trackName:t.sender.track?.kind==="audio"?"microphone":"camera"}));
   const published=await api("/api/calls/"+encodeURIComponent(session.id)+"/sfu/tracks","POST",{action:"publish",sessionDescription:pc.localDescription,tracks});
   if(typeof published.mutationToken==="string")pendingMutationToken=published.mutationToken;
   ensureCurrent();
   if(!published.sessionDescription)throw new Error("The media service did not return an answer.");
   if(!pendingMutationToken)throw new Error("The media negotiation lease is missing.");
   await pc.setRemoteDescription(published.sessionDescription);
   diagnosticStage="connect_to_sfu";
   setStatus("Connecting to the media service…");
   await waitConnected(pc);ensureCurrent();
   await api("/api/calls/"+encodeURIComponent(session.id)+"/sfu/complete","POST",{mutationToken:pendingMutationToken});pendingMutationToken=null;ensureCurrent();
   diagnosticStage="wait_for_peer_tracks";
   setStatus("Waiting for the other member's media…");
   const names=session.call_type==="video"?["microphone","camera"]:["microphone"];
   let ready=false;
   for(let attempt=0;attempt<15&&!ready;attempt++){
    const publication=await api("/api/calls/"+encodeURIComponent(session.id)+"/sfu");ensureCurrent();
    const available=Array.isArray(publication.availableTracks)?publication.availableTracks:[];
    if(typeof publication.peerSessionVersion==="string")peerSessionVersion.current=publication.peerSessionVersion;
    ready=names.every(name=>available.includes(name));
    if(!ready)await new Promise(r=>setTimeout(r,1800));
   }
   if(!ready)throw new Error("The other member has not published the required media. Please try the call again.");
   diagnosticStage="subscribe_to_peer_tracks";
   const received=await api("/api/calls/"+encodeURIComponent(session.id)+"/sfu/tracks","POST",{action:"subscribe",trackNames:names});ensureCurrent();
   const subscriptionTracks=Array.isArray(received.tracks)?received.tracks:[];
   console.info("[JoyHeart calls] SFU remote subscription accepted",{requestedTrackNames:names,returnedTrackCount:subscriptionTracks.length,returnedTracks:subscriptionTracks.map((track:unknown)=>{const item=track&&typeof track==="object"?track as Record<string,unknown>:{};return {mid:typeof item.mid==="string"?item.mid:null,trackName:typeof item.trackName==="string"?item.trackName:null,kind:typeof item.kind==="string"?item.kind:null,hasError:"errorCode" in item};})});
   if(!received.sessionDescription)throw new Error("The media service did not return a subscription offer.");
   await pc.setRemoteDescription(received.sessionDescription);
   const answer=await pc.createAnswer();await pc.setLocalDescription(answer);await waitIce(pc);
   diagnosticStage="complete_peer_renegotiation";
   await api("/api/calls/"+encodeURIComponent(session.id)+"/sfu/renegotiate","PUT",{sessionDescription:pc.localDescription,mutationToken:received.mutationToken});ensureCurrent();
   diagnosticStage="wait_for_remote_media";
   setStatus("Finishing media connection…");
   await waitForRemoteMedia(incoming,session.call_type);ensureCurrent();
   diagnosticStage="connected";
   setStatus("Media connection ready.");
   if(peerSessionWatchTimer.current)clearInterval(peerSessionWatchTimer.current);
   peerSessionWatchTimer.current=setInterval(()=>{
    if(!isCurrent()||peer.current!==pc||busyNegotiating.current)return;
    busyNegotiating.current=true;
    void (async()=>{
     const currentVersion=peerSessionVersion.current;
     const publication=await api("/api/calls/"+encodeURIComponent(session.id)+"/sfu"+(currentVersion?"?since="+encodeURIComponent(currentVersion):""));
     ensureCurrent();
     if(publication.unchanged===true)return;
     const nextVersion=typeof publication.peerSessionVersion==="string"?publication.peerSessionVersion:null;
     if(!nextVersion||nextVersion===peerSessionVersion.current)return;
     const available=Array.isArray(publication.availableTracks)?publication.availableTracks:[];
     if(!names.every(name=>available.includes(name)))return;
     setStatus("The other member reconnected. Restoring media…");
     const received=await api("/api/calls/"+encodeURIComponent(session.id)+"/sfu/tracks","POST",{action:"subscribe",trackNames:names});
     ensureCurrent();
     if(!received.sessionDescription||typeof received.mutationToken!=="string")throw new Error("The replacement media subscription could not be prepared.");
     // Drop stale receiver tracks before applying the replacement offer so the remote stream cannot keep playing old and new publications together.
     incoming.getTracks().forEach(track=>{incoming.removeTrack(track);track.stop();});
     setRemoteStream(new MediaStream());
     await pc.setRemoteDescription(received.sessionDescription);
     const answer=await pc.createAnswer();await pc.setLocalDescription(answer);await waitIce(pc);
     await api("/api/calls/"+encodeURIComponent(session.id)+"/sfu/renegotiate","PUT",{sessionDescription:pc.localDescription,mutationToken:received.mutationToken});
     ensureCurrent();
     peerSessionVersion.current=nextVersion;
     setStatus("Reconnected to the other member.");
    })().catch(error=>{
     if(isCurrent())console.warn("[JoyHeart calls] peer SFU replacement renegotiation failed",{errorType:error instanceof Error?error.name:"unknown"});
    }).finally(()=>{busyNegotiating.current=false;});
   },3_500);
  }catch(error){
   const networkDiagnostics=await summarizePeerStats(peer.current);
   console.warn("[JoyHeart calls] media setup failed",{stage:diagnosticStage,errorType:error instanceof CallRequestError?"api_request":error instanceof Error?error.name:"unknown",httpStatus:error instanceof CallRequestError?error.status:undefined,iceGatheringState:peer.current?.iceGatheringState,networkDiagnostics});
   if(pendingMutationToken){const token=pendingMutationToken;pendingMutationToken=null;void api("/api/calls/"+encodeURIComponent(session.id)+"/sfu/complete","POST",{mutationToken:token}).catch(()=>{});}if(isCurrent()){stopMedia();setStatus((error instanceof Error?error.message:"Could not connect the call.")+" Your call is still open. Check your connection and tap Retry.");}}
  finally{busyNegotiating.current=false;}
 };
 async function start(type:"audio"|"video"){
  if(closed||busy||call)return;
  
  if(startingCall.current)return;
  startingCall.current=true;
  refreshGeneration.current++;
  stopMedia();mediaSession.current=null;setCall(null);setStatus("");
  setBusy(true);setStatus("Calling "+otherName+"…");
  try{const data=await api("/api/conversations/"+encodeURIComponent(conversationId)+"/calls","POST",{callType:type});const created=data?.call as LiveCall|undefined;if(!created||typeof created.id!=="string"||created.conversation_id!==conversationId||created.caller_id!==currentUserId||created.status!=="ringing"){console.error("[JoyHeart calls] create API returned an invalid call session",{hasCall:Boolean(created),hasId:typeof created?.id==="string",status:created?.status});throw new CallRequestError("The call service did not return a valid ringing session. Please try again.",502);}refreshGeneration.current++;if(alive.current)setCall(created);}
  catch(e){refreshGeneration.current++;setCall(null);setStatus(e instanceof Error?e.message:"Could not start the call.");}
  finally{startingCall.current=false;setBusy(false);void refresh();}
 }
 useEffect(()=>{if(!callRequest||!permissionsLoaded||!currentUserId||handledCallRequest.current===callRequest.id)return;handledCallRequest.current=callRequest.id;void start(callRequest.type);},[callRequest,permissionsLoaded,currentUserId,myPermission,partnerPermission,otherName]);
 async function transition(next:"active"|"rejected"|"ended"){
  if(!call||busy)return;if(!call.id){setStatus("The call session is missing. Start a new call.");return;}setBusy(true);
  try{
   const result=await api("/api/calls/"+encodeURIComponent(call.id),"PATCH",{status:next});
   const transitioned=result?.call as LiveCall|undefined;
   if(!transitioned||transitioned.id!==call.id||transitioned.conversation_id!==conversationId||transitioned.status!==next){console.error("[JoyHeart calls] transition returned an unexpected session",{action:next,hasCall:Boolean(transitioned),idMatches:transitioned?.id===call.id,status:transitioned?.status});throw new CallRequestError("The call service did not confirm this call action. Please refresh and try again.",502);}
   if(next==="active"){setCall(transitioned);setStatus("Joining call…");await connect(transitioned);}
   else{stopMedia();mediaSession.current=null;setCall(null);setStatus(next==="rejected"?"Call declined.":"Call ended.");}
  }catch(e){setStatus(e instanceof Error?e.message:"Call action failed.");}finally{setBusy(false);}
 }
 async function submitCallReport(){
  const detail=reportReason.trim();
  if(!supabase||!call||detail.length<3||detail.length>1000||safetyBusy)return;
  setSafetyBusy(true);setSafetyNotice("");
  try{
   const {data:{user},error:authError}=await supabase.auth.getUser();
   if(authError||!user||user.id!==currentUserId)throw new Error("Your sign-in could not be verified. Please sign in again.");
   const {error}=await supabase.rpc("joyheart_report_member",{p_reported_id:otherMemberId,p_reason:detail,p_conversation_id:conversationId,p_message_id:null});
   if(error)throw new Error("Your report could not be sent. Please try again.");
   setReportReason("");setReportOpen(false);setSafetyNotice("Your private report has been sent to the JoyHeart safety team.");
  }catch(error){setSafetyNotice(error instanceof Error?error.message:"Your report could not be sent.");}
  finally{setSafetyBusy(false);}
 }
 async function blockDuringCall(){
  if(!supabase||!call||safetyBusy)return;
  if(!window.confirm("Block this member? This will end the call and close the conversation."))return;
  setSafetyBusy(true);setSafetyNotice("");
  try{
   const next=call.status==="active"?"ended":call.callee_id===currentUserId?"rejected":"ended";
   const transition=await api("/api/calls/"+encodeURIComponent(call.id),"PATCH",{status:next});
   if(transition?.call?.id!==call.id||transition?.call?.status!==next)throw new Error("The call could not be safely ended. Please end it first, then block the member.");
   stopMedia();mediaSession.current=null;setCall(null);
   const {data:{user},error:authError}=await supabase.auth.getUser();
   if(authError||!user||user.id!==currentUserId)throw new Error("The call ended, but your sign-in could not be verified. Please sign in again before blocking.");
   const {error}=await supabase.rpc("joyheart_block_member",{p_target_id:otherMemberId});
   if(error)throw new Error("The call ended, but the member could not be blocked. Please use the conversation safety menu and try again.");
   setStatus("This member has been blocked. The conversation is closed.");setSafetyNotice("Member blocked. The call has ended.");
  }catch(error){setSafetyNotice(error instanceof Error?error.message:"The member could not be blocked.");}
  finally{setSafetyBusy(false);}
 }
 async function enableRemoteAudio(){
  const element=audioEl.current;
  if(!element||!remoteStream){setStatus("Remote audio is not ready yet. Please wait a moment.");return;}
  try{
   element.srcObject=remoteStream;
   element.muted=false;
   element.volume=1;
   await element.play();
   setRemoteAudioBlocked(false);
   setStatus("Audio enabled. You can hear the other member now.");
  }catch(error){
   console.warn("[JoyHeart calls] manual remote audio playback failed",{errorType:error instanceof Error?error.name:"unknown"});
   setRemoteAudioBlocked(true);
   setStatus("Audio is still blocked. Allow microphone and sound for joyheart.app in Chrome settings, then try again.");
  }
 }
 function toggleMute(){const next=!muted;localStream?.getAudioTracks().forEach(t=>t.enabled=!next);setMuted(next);}
 function toggleCamera(){const next=!cameraOn;localStream?.getVideoTracks().forEach(t=>t.enabled=next);setCameraOn(next);}
 async function switchCamera(){
  const current=localStreamRef.current;
  const connection=peer.current;
  if(!current||!connection||!call||call.call_type!=="video"||busy)return;
  if(!navigator.mediaDevices?.getUserMedia){setStatus("Camera switching is not supported by this browser.");return;}
  const nextFacing=cameraFacing==="user"?"environment":"user";
  setBusy(true);
  let replacement:MediaStream|null=null;
  try{
   replacement=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:nextFacing}}});
   const nextTrack=replacement.getVideoTracks()[0];
   const sender=connection.getSenders().find(item=>item.track?.kind==="video");
   if(!nextTrack||!sender)throw new Error("The camera track could not be replaced.");
   nextTrack.enabled=cameraOn;
   await sender.replaceTrack(nextTrack);
   const previousTracks=current.getVideoTracks();
   const merged=new MediaStream([...current.getAudioTracks(),nextTrack]);
   localStreamRef.current=merged;
   setLocalStream(merged);
   setCameraFacing(nextFacing);
   previousTracks.forEach(track=>track.stop());
   replacement=null;
   setStatus(nextFacing==="environment"?"Rear camera enabled.":"Front camera enabled.");
  }catch(error){
   replacement?.getTracks().forEach(track=>track.stop());
   setStatus(error instanceof Error?error.message:"Unable to switch camera.");
  }finally{setBusy(false);}
 }
 useEffect(()=>{if(call?.status==="active"){if(!peer.current)void connect(call);}else{if(busyNegotiating.current||peer.current||localStreamRef.current)stopMedia();}},[call?.id,call?.status,stopMedia]);

 if(!open&&!call)return null;
 const callsUnavailable=status.startsWith("Live calling is not enabled right now.");
 const isOutgoingCall=Boolean(currentUserId&&call?.caller_id===currentUserId);
 const isIncomingCall=Boolean(currentUserId&&call?.callee_id===currentUserId);
 const callDirectionLabel=isOutgoingCall?"Calling "+otherName+"…":isIncomingCall?otherName+" is calling you.":"Checking call status…";

 return <div className={"communication-coming communication-live-call"+(callsUnavailable?" calls-unavailable":"")}><div><strong>Audio and video calls</strong>{callsUnavailable?<span role="status">Live calling is currently unavailable. You can keep messaging.</span>:<><div className="communication-actions" role="group" aria-label="Start an audio or video call"><button type="button" className="member-action secondary" disabled={closed||busy||!!call} onClick={()=>void start("audio")}>Call audio</button><button type="button" className="member-action secondary" disabled={closed||busy||!!call} onClick={()=>void start("video")}>Call video</button></div></>}
 {call?<><span>{call.status==="ringing"?callDirectionLabel:"Call in progress · "+call.call_type}</span><div className="communication-actions" role="group" aria-label="Call controls">{call.status==="ringing"&&call.callee_id===currentUserId?<><button type="button" className="member-action secondary" disabled={busy} onClick={()=>void transition("active")}>Answer</button><button type="button" className="member-action secondary" disabled={busy} onClick={()=>void transition("rejected")}>Decline</button></>:null}{call.status==="ringing"&&call.caller_id===currentUserId?<button type="button" className="member-action secondary" disabled={busy} onClick={()=>void transition("ended")}>Cancel</button>:null}{call.status==="active"?<><button type="button" className="member-action secondary" disabled={!localStream} onClick={toggleMute}>{muted?"Unmute":"Mute"}</button>{call.call_type==="video"?<><button type="button" className="member-action secondary" disabled={!localStream} onClick={toggleCamera}>{cameraOn?"Camera off":"Camera on"}</button><button type="button" className="member-action secondary" disabled={busy||!localStream} onClick={()=>void switchCamera()}>Switch camera</button></>:null}{call.status==="active"&&!peer.current?<button type="button" className="member-action secondary" disabled={busy} onClick={()=>void connect(call)}>Retry connection</button>:null}<button type="button" className="member-action secondary" disabled={busy} onClick={()=>void transition("ended")}>End call</button></>:null}</div></>:null}
 {status&&!callsUnavailable?<span role="status" aria-live="polite">{status}</span>:null}</div>{!callsUnavailable?<span className="communication-disabled">{call?.status ?? "Ready"}</span>:null}{call?<section className="joyheart-call-stage" role="dialog" aria-modal="true" aria-label={call.call_type==="video"?"Video call":"Audio call"}><header className="joyheart-call-stage-header"><span>{otherName}</span><small>{call.call_type==="video"?"Video call":"Voice call"} · JoyHeart</small></header><div className="joyheart-call-stage-visual">{call.call_type==="video"?<><video ref={videoEl} autoPlay playsInline className="joyheart-call-remote-video"/>{localStream?<video ref={localVideoEl} autoPlay muted playsInline className="joyheart-call-local-video"/>:null}</>:<div className="joyheart-call-avatar" aria-hidden="true">{otherPhotoUrl?<img src={otherPhotoUrl} alt="" referrerPolicy="no-referrer" onError={(event)=>{event.currentTarget.style.display="none";if(event.currentTarget.nextElementSibling instanceof HTMLElement)event.currentTarget.nextElementSibling.style.display="grid";}}/>:null}<span style={otherPhotoUrl?{display:"none"}:undefined}>{otherName.trim().charAt(0).toUpperCase()}</span></div>}<audio ref={audioEl} autoPlay playsInline/><p role="status" aria-live="polite">{status|| (call.status==="ringing"?callDirectionLabel:"Connecting…")}</p></div><footer className="joyheart-call-stage-controls">{call.status==="ringing"&&call.callee_id===currentUserId?<><button className="joyheart-call-stage-answer" disabled={busy} onClick={()=>void transition("active")}>Answer</button><button className="joyheart-call-stage-end" disabled={busy} onClick={()=>void transition("rejected")}>Decline</button></>:null}{call.status==="ringing"&&call.caller_id===currentUserId?<button className="joyheart-call-stage-end" disabled={busy} onClick={()=>void transition("ended")}>Cancel call</button>:null}{call.status==="active"?<>{remoteAudioBlocked&&remoteStream?<button onClick={()=>void enableRemoteAudio()}>Enable audio</button>:null}<button disabled={!localStream} onClick={toggleMute}>{muted?"Unmute":"Mute"}</button>{call.call_type==="video"?<button disabled={!localStream} onClick={toggleCamera}>{cameraOn?"Camera off":"Camera on"}</button>:null}{!peer.current?<button disabled={busy} onClick={()=>void connect(call)}>Retry</button>:null}<button className="joyheart-call-stage-end" disabled={busy} onClick={()=>void transition("ended")}>End call</button></>:null}{call.status==="ringing"||call.status==="active"?<><button type="button" disabled={safetyBusy} onClick={()=>{setReportOpen(value=>!value);setSafetyNotice("");}}>{reportOpen?"Close report":"Report"}</button><button type="button" disabled={safetyBusy} onClick={()=>void blockDuringCall()}>Block</button></>:null}</footer>{reportOpen?<form className="joyheart-call-safety-report" onSubmit={event=>{event.preventDefault();void submitCallReport();}}><label htmlFor="joyheart-call-report-reason">Why are you reporting this member?</label><textarea id="joyheart-call-report-reason" value={reportReason} onChange={event=>setReportReason(event.target.value)} minLength={3} maxLength={1000} rows={3} required placeholder="Describe the safety concern."/><button type="submit" disabled={safetyBusy||reportReason.trim().length<3}>{safetyBusy?"Sending…":"Send private report"}</button></form>:null}{safetyNotice?<p role="status" aria-live="polite">{safetyNotice}</p>:null}</section>:null}</div>;
}
