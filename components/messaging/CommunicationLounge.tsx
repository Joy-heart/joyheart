"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";
import OpeningActs from "@/app/components/messaging/OpeningActs";
import LiveCallControls from "@/components/messaging/LiveCallControls";

type VoiceNote = { id: string; sender_id: string; mime_type: string; duration_ms: number; created_at: string };
type CallPermission = "none" | "audio" | "video";
const MAX_RECORDING_MS = 120_000;
const RECORDING_TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

export default function CommunicationLounge({ conversationId, closed, otherName, otherMemberOnline, callRequest, open, onDraft, onClose }: { conversationId: string; otherMemberOnline: boolean; closed: boolean; otherName: string; callRequest: { type: "audio" | "video"; id: number } | null; open: boolean; onDraft: (text: string) => void; onClose: () => void }) {
 const [myCallPermission,setMyCallPermission]=useState<CallPermission>("none");
 const [partnerCallPermission,setPartnerCallPermission]=useState<CallPermission>("none");
 const [permissionsLoaded,setPermissionsLoaded]=useState(false);
 const [permissionBusy,setPermissionBusy]=useState(false);
 const [voiceNotes,setVoiceNotes]=useState<VoiceNote[]>([]);
 const [currentUserId,setCurrentUserId]=useState<string|null>(null);
 const [voiceBusy,setVoiceBusy]=useState(false);
 const [voiceNotesAvailable,setVoiceNotesAvailable]=useState(false);
 const [recording,setRecording]=useState(false);
 const [notice,setNotice]=useState("");
 const recorderRef=useRef<MediaRecorder|null>(null);
 const streamRef=useRef<MediaStream|null>(null);
 const chunksRef=useRef<Blob[]>([]);
 const recordingTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 const discardRecordingRef=useRef(false);

 const refreshVoiceNotes=useCallback(async()=>{if(!supabase)return;const {data:userData}=await supabase.auth.getUser();setCurrentUserId(userData.user?.id??null);const {data,error}=await supabase.from("conversation_voice_notes").select("id,sender_id,mime_type,duration_ms,created_at").eq("conversation_id",conversationId).is("deleted_at",null).eq("upload_complete",true).order("created_at",{ascending:true});if(error){setVoiceNotesAvailable(false);setNotice("Voice notes are unavailable because the Communication System database update is not installed.");return;}setVoiceNotesAvailable(true);setVoiceNotes((data??[]) as VoiceNote[]);},[conversationId]);
 const refreshCallPermissions=useCallback(async()=>{if(!supabase)return;const {data:userData}=await supabase.auth.getUser();const userId=userData.user?.id;if(!userId)return;setCurrentUserId(userId);const {data,error}=await supabase.from("conversation_call_permissions").select("user_id,permission").eq("conversation_id",conversationId);if(error)return;const rows=(data??[]) as Array<{user_id:string;permission:CallPermission}>;setMyCallPermission(rows.find(row=>row.user_id===userId)?.permission??"none");setPartnerCallPermission(rows.find(row=>row.user_id!==userId)?.permission??"none");setPermissionsLoaded(true);},[conversationId]);

 async function updateCallPermission(permission:CallPermission){if(!supabase||closed||permissionBusy)return;setPermissionBusy(true);setNotice("");const {error}=await supabase.rpc("joyheart_set_call_permission",{p_conversation_id:conversationId,p_permission:permission});setPermissionBusy(false);if(error){setNotice("Call permission could not be saved ("+error.code+"). "+error.message);return;}setMyCallPermission(permission);await refreshCallPermissions();setNotice(permission==="none"?"You withdrew call permission.":"Your call preference was saved. Both members must allow the requested call type.");}
 useEffect(()=>{void refreshCallPermissions();void refreshVoiceNotes();if(!supabase)return;const channel=supabase.channel("joyheart-communication-"+conversationId).on("postgres_changes",{event:"*",schema:"public",table:"conversation_call_permissions",filter:"conversation_id=eq."+conversationId},()=>{void refreshCallPermissions();}).on("postgres_changes",{event:"*",schema:"public",table:"conversation_voice_notes",filter:"conversation_id=eq."+conversationId},()=>{void refreshVoiceNotes();});channel.subscribe();const refreshTimer=setInterval(()=>{void refreshCallPermissions();void refreshVoiceNotes();},8000);return()=>{clearInterval(refreshTimer);void supabase.removeChannel(channel);};},[conversationId,refreshCallPermissions,refreshVoiceNotes]);

 async function uploadVoiceNote(file:File){if(closed||voiceBusy||!voiceNotesAvailable){setNotice("Voice notes are unavailable until the Communication System database update is installed.");return;}setVoiceBusy(true);setNotice("");try{const form=new FormData();form.set("conversationId",conversationId);form.set("audio",file);const result=await fetch("/api/conversation-media/voice-notes",{method:"POST",body:form,credentials:"same-origin"});if(!result.ok){const payload=await result.json().catch(()=>null) as {error?:string}|null;throw new Error(payload?.error||"Voice note upload failed.");}await refreshVoiceNotes();setNotice("Your voice note was sent privately.");}catch(error){setNotice(error instanceof Error?error.message:"The voice note could not be uploaded.");}finally{setVoiceBusy(false);}}
 function stopRecording(discard=false){const recorder=recorderRef.current;if(!recorder||recorder.state==="inactive")return;discardRecordingRef.current=discard;if(recordingTimerRef.current!==null){clearTimeout(recordingTimerRef.current);recordingTimerRef.current=null;}setRecording(false);recorder.stop();}
 useEffect(()=>{if((!open||closed)&&recording)stopRecording(true);},[open,closed,recording]);
 async function startRecording(){
  if(closed||voiceBusy||recording)return;
  if(!voiceNotesAvailable){setNotice("Voice notes are unavailable until the Communication System database update is installed.");return;}
  if(typeof navigator==="undefined"||!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==="undefined"){setNotice("Audio recording is not supported in this browser. You can choose an audio file instead.");return;}
  setNotice("Allow microphone access to record a private voice note.");
  let stream:MediaStream;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});}catch(error){setNotice(error instanceof Error&&error.name==="NotAllowedError"?"Microphone access was blocked. Allow microphone access in your browser settings, or choose an audio file.":"The microphone could not be started. You can choose an audio file instead.");return;}
  if(closed){stream.getTracks().forEach(track=>track.stop());return;}
  streamRef.current=stream;
  const mimeType=RECORDING_TYPES.find(type=>MediaRecorder.isTypeSupported(type));
  let recorder:MediaRecorder;
  try{recorder=mimeType?new MediaRecorder(stream,{mimeType}):new MediaRecorder(stream);}catch{stream.getTracks().forEach(track=>track.stop());streamRef.current=null;setNotice("This browser cannot create a supported audio recording. Choose an audio file instead.");return;}
  chunksRef.current=[];
  discardRecordingRef.current=false;
  recorderRef.current=recorder;
  recorder.ondataavailable=event=>{if(event.data.size>0)chunksRef.current.push(event.data);};
  recorder.onerror=()=>{setNotice("Recording stopped because the microphone reported an error.");};
  recorder.onstop=()=>{const actualMime=(recorder.mimeType||mimeType||"").split(";")[0].toLowerCase();const chunks=chunksRef.current;chunksRef.current=[];stream.getTracks().forEach(track=>track.stop());streamRef.current=null;recorderRef.current=null;setRecording(false);if(discardRecordingRef.current){discardRecordingRef.current=false;setNotice("Recording discarded.");return;}if(!["audio/webm","audio/mp4","audio/ogg"].includes(actualMime)){setNotice("This browser produced an unsupported audio format. Please choose an audio file instead.");return;}const blob=new Blob(chunks,{type:actualMime});if(blob.size===0){setNotice("The recording was empty. Please try again.");return;}const extension=actualMime==="audio/mp4"?"m4a":actualMime==="audio/ogg"?"ogg":"webm";void uploadVoiceNote(new File([blob],"joyheart-voice-note."+extension,{type:actualMime}));};
  try{recorder.start(250);setRecording(true);setNotice("Recording… your voice note will stop automatically after 2 minutes.");recordingTimerRef.current=setTimeout(()=>stopRecording(false),MAX_RECORDING_MS);}catch{stream.getTracks().forEach(track=>track.stop());streamRef.current=null;recorderRef.current=null;setRecording(false);setNotice("Recording could not be started. Please try again or choose an audio file.");}
 }
 useEffect(()=>()=>{if(recordingTimerRef.current!==null)clearTimeout(recordingTimerRef.current);const recorder=recorderRef.current;if(recorder&&recorder.state!=="inactive"){recorder.onstop=null;recorder.stop();}streamRef.current?.getTracks().forEach(track=>track.stop());},[]);
 async function deleteVoiceNote(id:string){if(voiceBusy)return;setVoiceBusy(true);setNotice("");try{const result=await fetch("/api/conversation-media/voice-notes/"+encodeURIComponent(id),{method:"DELETE",credentials:"same-origin"});if(!result.ok)throw new Error("The voice note could not be removed.");await refreshVoiceNotes();setNotice("Your voice note was removed.");}catch(error){setNotice(error instanceof Error?error.message:"The voice note could not be removed.");}finally{setVoiceBusy(false);}}
 return <section className="communication-lounge" aria-label="Communication lounge">
  {open ? <>
  <div className="communication-lounge-heading"><div><span className="communication-eyebrow">JOYHEART CONNECTION</span><h2>Connection tools</h2><span className="communication-private">Private to this match</span></div><button type="button" className="communication-lounge-close" onClick={onClose} aria-label="Close connection lounge">Close ×</button></div>
  {!closed?<details className="communication-accordion"><summary>Opening Acts · Get to know {otherName}</summary><OpeningActs conversationId={conversationId} otherName={otherName} onDraft={onDraft} onClose={onClose}/></details>:<p className="communication-notice" role="status">This conversation is closed. You can still remove voice notes you sent.</p>}
  <details className="communication-accordion communication-voice-notes"><summary>Private voice notes · Record or listen</summary><div><span>Record up to 2 minutes or choose an audio file. Only active members of this match can play it.</span>
   <div className="communication-actions" role="group" aria-label="Record or upload a private voice note">
    {!recording?<button type="button" className="member-action secondary" disabled={closed||voiceBusy||!voiceNotesAvailable} onClick={()=>void startRecording()}>{voiceBusy?"Working…":voiceNotesAvailable?"Record voice note":"Voice notes unavailable"}</button>:<><button type="button" className="member-action secondary" onClick={()=>stopRecording(false)}>Stop and send</button><button type="button" className="member-action secondary" onClick={()=>stopRecording(true)}>Discard</button></>}
    <label className={"member-action secondary"+(!voiceNotesAvailable||closed||voiceBusy?" disabled":"")} htmlFor="communication-voice-file" aria-disabled={!voiceNotesAvailable||closed||voiceBusy}>{voiceBusy?"Working…":"Choose audio"}</label>
   </div>
   <input id="communication-voice-file" type="file" accept="audio/webm,audio/mp4,audio/ogg,.webm,.m4a,.ogg" disabled={closed||voiceBusy||recording||!voiceNotesAvailable} onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value="";if(file)void uploadVoiceNote(file);}}/>
   {recording?<span role="status" aria-live="polite">Recording is active. Stop and send when you are ready.</span>:null}
   {!voiceNotesAvailable?<span role="status">Voice-note service is unavailable until the database update is installed.</span>:voiceNotes.length?<ul className="communication-voice-list">{voiceNotes.map(note=><li key={note.id}><div><span>Voice note · {Math.ceil(note.duration_ms/1000)} sec</span>{closed?<span>Playback is unavailable after this conversation closed.</span>:<audio controls preload="none" src={"/api/conversation-media/voice-notes/"+encodeURIComponent(note.id)}/>}</div>{note.sender_id===currentUserId?<button type="button" className="member-action secondary" disabled={voiceBusy} onClick={()=>void deleteVoiceNote(note.id)}>Remove</button>:null}</li>)}</ul>:<span>No voice notes yet.</span>}</div></details>
  <details className="communication-accordion"><summary>Call permissions · Your choice: {myCallPermission}; theirs: {partnerCallPermission}</summary><div><span>Calls require mutual permission from both people in this conversation.</span><span>Your choice: {myCallPermission}. Their choice: {partnerCallPermission}.</span><span>You can withdraw or reduce permission at any time. Video requires first enabling audio.</span><div className="communication-actions" role="group" aria-label="Set call permission"><button type="button" className="member-action secondary" disabled={closed||permissionBusy||myCallPermission==="none"} onClick={()=>void updateCallPermission("none")}>Withdraw</button><button type="button" className="member-action secondary" disabled={closed||permissionBusy||myCallPermission==="audio"} onClick={()=>void updateCallPermission("audio")}>Allow audio</button><button type="button" className="member-action secondary" disabled={closed||permissionBusy||myCallPermission!=="audio"} onClick={()=>void updateCallPermission("video")}>Allow video</button></div></div></details>
  </> : null}
  <LiveCallControls open={open} otherMemberOnline={otherMemberOnline} conversationId={conversationId} otherName={otherName} closed={closed} myPermission={myCallPermission} partnerPermission={partnerCallPermission} currentUserId={currentUserId} permissionsLoaded={permissionsLoaded} callRequest={callRequest} />
  {open&&notice?<p className="communication-notice" role="status">{notice}</p>:null}{open&&closed?<p className="communication-notice" role="status">This conversation is closed. New activities are disabled.</p>:null}
 </section>;
}
