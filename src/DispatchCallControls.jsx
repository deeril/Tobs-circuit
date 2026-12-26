import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, Expand, Mic, MicOff, Minimize2, Phone, PhoneOff, Volume2 } from 'lucide-react';
import brandLogo from './assets/droplag-logo.png';
import { startCallRingingTone, unlockNotificationAudio } from './notification-sounds.js';
import { createRealtimeSocket } from './realtime-socket.js';

function callStatusLabel(status) {
  return String(status || '').toLowerCase().replaceAll('_', ' ');
}

function formatCallDuration(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

export default function DispatchCallControls({
  deliveryId,
  supportThreadId,
  currentUserId,
  request,
  contactName = 'DropLag contact',
  compactLauncher = false
}) {
  const [calls, setCalls] = useState([]);
  const [incomingCall, setIncomingCall] = useState(null);
  const [activeCall, setActiveCall] = useState(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [muted, setMuted] = useState(false);
  const [speakerEnabled, setSpeakerEnabled] = useState(false);
  const [speakerSupported] = useState(() => (
    typeof navigator !== 'undefined'
    && typeof navigator.mediaDevices?.selectAudioOutput === 'function'
    && typeof HTMLMediaElement !== 'undefined'
    && typeof HTMLMediaElement.prototype.setSinkId === 'function'
  ));
  const [socketConnected, setSocketConnected] = useState(false);
  const [callScreenOpen, setCallScreenOpen] = useState(false);
  const [callMinimized, setCallMinimized] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [callContactName, setCallContactName] = useState(contactName);
  const activeCallId = activeCall?.call_id;
  const socketRef = useRef(null);
  const requestRef = useRef(request);
  const peerRef = useRef(null);
  const streamRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const ringbackAudioRef = useRef(null);
  const ringbackStopRef = useRef(null);
  const ringbackRequestedRef = useRef(false);
  const activeCallRef = useRef(null);
  const incomingCallRef = useRef(null);
  const iceServersRef = useRef([]);
  const pendingSignalsRef = useRef([]);
  const socketHasConnectedRef = useRef(false);
  const callStartedAtRef = useRef(null);
  const swipeTrackRef = useRef(null);
  const swipeThumbRef = useRef(null);
  const swipeDragRef = useRef({ dragging: false, startX: 0, offsetX: 0 });

  useEffect(() => {
    requestRef.current = request;
  }, [request]);

  const waitForSocketConnection = useCallback(async (timeoutMs = 7000) => {
    const socket = socketRef.current;
    if (!socket) throw new Error('Live voice-call signaling is unavailable. Reconnect and try again.');
    if (socket.connected) return socket;
    socket.connect();
    return new Promise((resolve, reject) => {
      let timeoutId;
      const finish = () => {
        window.clearTimeout(timeoutId);
        socket.off('connect', handleConnect);
        socket.off('connect_error', handleError);
        socket.off('disconnect', handleDisconnect);
      };
      const handleConnect = () => {
        finish();
        resolve(socket);
      };
      const handleError = socketError => {
        finish();
        reject(new Error(socketError?.message
          ? `Live voice-call signaling is unavailable: ${socketError.message}`
          : 'Live voice-call signaling is unavailable. Reconnect and try again.'));
      };
      const handleDisconnect = () => {
        if (!socket.active) socket.connect();
      };
      timeoutId = window.setTimeout(() => {
        finish();
        reject(new Error('Live voice-call signaling is reconnecting. Wait a moment and try again.'));
      }, timeoutMs);
      socket.on('connect', handleConnect);
      socket.on('connect_error', handleError);
      socket.on('disconnect', handleDisconnect);
    });
  }, []);

  const stopRingingTone = useCallback(() => {
    ringbackRequestedRef.current = false;
    ringbackStopRef.current?.();
    ringbackStopRef.current = null;
    const audioContext = ringbackAudioRef.current;
    if (audioContext && audioContext.state !== 'closed') {
      audioContext.close().catch(closeError => {
        console.warn('Could not close the call ringback audio context:', closeError);
      });
    }
  }, []);

  const startRingingTone = useCallback(async () => {
    ringbackRequestedRef.current = true;
    try {
      const audioContext = await unlockNotificationAudio(ringbackAudioRef);
      if (!ringbackRequestedRef.current) return;
      ringbackStopRef.current?.();
      ringbackStopRef.current = startCallRingingTone(audioContext);
    } catch (ringbackError) {
      stopRingingTone();
      console.warn('Could not play the outgoing call ringback tone:', ringbackError);
    }
  }, [stopRingingTone]);

  useEffect(() => {
    if (!callScreenOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = event => {
      if (event.key !== 'Escape') return;
      if (activeCallRef.current || incomingCallRef.current) {
        setCallScreenOpen(false);
        setCallMinimized(true);
      } else {
        setCallScreenOpen(false);
      }
    };
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [callScreenOpen]);

  useEffect(() => {
    if (!activeCallId || !callStartedAtRef.current) return undefined;
    const timerId = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - callStartedAtRef.current) / 1000));
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [activeCallId, status]);

  const conversationQuery = deliveryId
    ? `deliveryId=${encodeURIComponent(deliveryId)}`
    : supportThreadId
      ? `supportThreadId=${encodeURIComponent(supportThreadId)}`
      : '';
  const contextKey = deliveryId || supportThreadId;

  const cleanupMedia = useCallback(() => {
    peerRef.current?.close();
    peerRef.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    pendingSignalsRef.current = [];
    setMuted(false);
    setSpeakerEnabled(false);
    if (typeof remoteAudioRef.current?.setSinkId === 'function') {
      remoteAudioRef.current.setSinkId('default').catch(outputError => {
        console.warn('Could not restore the default call audio output:', outputError);
      });
    }
  }, []);

  const setCurrentCall = useCallback(call => {
    activeCallRef.current = call;
    if (!call) {
      stopRingingTone();
      callStartedAtRef.current = null;
      setElapsedSeconds(0);
      setCallMinimized(false);
      setCallScreenOpen(false);
    } else if (call.status && call.status !== 'RINGING') {
      stopRingingTone();
    }
    setActiveCall(call);
  }, [stopRingingTone]);

  const sendSignal = useCallback(async (callId, type, data) => {
    const socket = await waitForSocketConnection();
    return new Promise((resolve, reject) => {
      socket.emit('dispatch:call:signal', { callId, type, data }, result => {
        if (!result?.ok) reject(new Error(result?.error || 'Call signaling failed.'));
        else resolve();
      });
    });
  }, [waitForSocketConnection]);

  const processSignal = useCallback(async signal => {
    const call = activeCallRef.current;
    if (!call || call.call_id !== signal.callId) return;
    const peer = peerRef.current;
    if (!peer) {
      pendingSignalsRef.current.push(signal);
      return;
    }
    if (signal.type === 'offer') {
      await peer.setRemoteDescription(signal.data);
      const earlyCandidates = pendingSignalsRef.current.splice(0)
        .filter(pending => pending.callId === call.call_id && pending.type === 'ice');
      for (const candidate of earlyCandidates) await peer.addIceCandidate(candidate.data);
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      await sendSignal(call.call_id, 'answer', peer.localDescription.toJSON());
    } else if (signal.type === 'answer') {
      await peer.setRemoteDescription(signal.data);
      const earlyCandidates = pendingSignalsRef.current.splice(0)
        .filter(pending => pending.callId === call.call_id && pending.type === 'ice');
      for (const candidate of earlyCandidates) await peer.addIceCandidate(candidate.data);
    } else if (signal.type === 'ice') {
      if (!peer.remoteDescription) pendingSignalsRef.current.push(signal);
      else await peer.addIceCandidate(signal.data);
    }
  }, [sendSignal]);

  const createPeer = useCallback(async call => {
    if (peerRef.current) return peerRef.current;
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      throw new Error('This browser does not support secure audio calling.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    streamRef.current = stream;
    const peer = new RTCPeerConnection({ iceServers: iceServersRef.current });
    peerRef.current = peer;
    stream.getAudioTracks().forEach(track => peer.addTrack(track, stream));
    peer.ontrack = event => {
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = event.streams[0] || new MediaStream([event.track]);
        remoteAudioRef.current.play().catch(playError => {
          console.warn('Remote call audio requires a user gesture:', playError);
        });
      }
    };
    peer.onicecandidate = event => {
      if (event.candidate) {
        sendSignal(call.call_id, 'ice', event.candidate.toJSON()).catch(signalError => {
          console.error('Could not send an audio call candidate:', signalError);
          setError(signalError.message);
        });
      }
    };
    peer.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(peer.connectionState)) {
        stopRingingTone();
        setStatus(peer.connectionState === 'failed' ? 'Call connection failed' : '');
      } else if (peer.connectionState === 'connected') {
        stopRingingTone();
        if (!callStartedAtRef.current) {
          callStartedAtRef.current = Date.now();
          setElapsedSeconds(0);
        }
        setStatus('Connected');
      }
    };
    const queuedSignals = pendingSignalsRef.current.splice(0);
    for (const signal of queuedSignals) await processSignal(signal);
    return peer;
  }, [processSignal, sendSignal, stopRingingTone]);

  const createAndSendOffer = useCallback(async (call, iceRestart = false) => {
    const peer = await createPeer(call);
    if (peer.connectionState === 'connected') {
      setStatus('Connected');
      return;
    }
    if (peer.signalingState === 'have-local-offer' && iceRestart) {
      await peer.setLocalDescription({ type: 'rollback' });
    }
    if (peer.signalingState !== 'stable') return;
    const offer = await peer.createOffer(iceRestart ? { iceRestart: true } : undefined);
    await peer.setLocalDescription(offer);
    await sendSignal(call.call_id, 'offer', peer.localDescription.toJSON());
  }, [createPeer, sendSignal]);

  useEffect(() => {
    if (!contextKey || !conversationQuery) return undefined;
    let active = true;
    const refreshCalls = async () => {
      try {
        const { calls: latestCalls = [] } = await requestRef.current(`/api/dispatch/calls?${conversationQuery}`);
        if (!active) return;
        setCalls(latestCalls);
        const trackedCall = activeCallRef.current;
        const refreshedActiveCall = trackedCall
          ? latestCalls.find(call => call.call_id === trackedCall.call_id)
          : null;
        if (refreshedActiveCall && refreshedActiveCall.status !== trackedCall.status) {
          setCurrentCall(refreshedActiveCall);
          if (refreshedActiveCall.status === 'ACCEPTED'
            && refreshedActiveCall.caller_id === currentUserId) {
            setStatus('Connecting…');
            createAndSendOffer(refreshedActiveCall).catch(callError => {
              console.error('Could not reconnect the audio call:', callError);
              setError(callError.message);
            });
          }
        }
        const ringing = latestCalls.find(call =>
          call.status === 'RINGING' && call.recipient_id === currentUserId
        );
        const nextIncoming = ringing
          ? { ...ringing, callerName: 'DropLag user' }
          : null;
        incomingCallRef.current = nextIncoming;
        setIncomingCall(previous => previous?.call_id === ringing?.call_id
          ? previous
          : nextIncoming);
        if (nextIncoming) {
          setCallContactName(nextIncoming.callerName || 'DropLag user');
          setCallScreenOpen(true);
          setCallMinimized(false);
        }
      } catch (loadError) {
        if (active) console.error('Could not load dispatch call history:', loadError);
      }
    };
    refreshCalls();
    const refreshTimer = window.setInterval(refreshCalls, 12_000);
    const socket = createRealtimeSocket();
    socketRef.current = socket;
    socket.on('dispatch:call:incoming', call => {
      const matches = deliveryId
        ? call.delivery_id === deliveryId
        : call.support_thread_id === supportThreadId;
      if (!matches || call.recipient_id !== currentUserId) return;
      incomingCallRef.current = call;
      setIncomingCall(call);
      setCallContactName(call.callerName || 'DropLag user');
      setCallScreenOpen(true);
      setCallMinimized(false);
      setError('');
    });
    socket.on('dispatch:call:accepted', ({ call }) => {
      if (call.call_id !== activeCallRef.current?.call_id) return;
      stopRingingTone();
      setCurrentCall(call);
      setStatus('Connecting…');
      createAndSendOffer(call)
        .catch(callError => {
          console.error('Could not start the audio connection:', callError);
          setError(callError.message);
          setStatus('Call failed');
        });
    });
    socket.on('dispatch:call:signal', signal => {
      processSignal(signal).catch(signalError => {
        console.error('Could not apply an audio call signal:', signalError);
        setError(signalError.message);
      });
    });
    const handleCallEnd = ({ call }) => {
      const activeMatches = call?.call_id === activeCallRef.current?.call_id;
      const incomingMatches = call?.call_id === incomingCallRef.current?.call_id;
      if (!activeMatches && !incomingMatches) return;
      setStatus(callStatusLabel(call.status));
      if (activeMatches) {
        setCurrentCall(null);
        cleanupMedia();
      }
      if (incomingMatches) {
        incomingCallRef.current = null;
        setIncomingCall(null);
        setCallScreenOpen(false);
        setCallMinimized(false);
      }
      refreshCalls();
    };
    socket.on('dispatch:call:rejected', handleCallEnd);
    socket.on('dispatch:call:ended', handleCallEnd);
    socket.on('dispatch:call:missed', event => {
      if (event.callId === activeCallRef.current?.call_id) {
        setStatus('Missed call');
        setCurrentCall(null);
        cleanupMedia();
      }
      if (event.callId === incomingCallRef.current?.call_id) {
        incomingCallRef.current = null;
        setIncomingCall(null);
        setStatus('Missed call');
        setCallScreenOpen(false);
        setCallMinimized(false);
      }
      refreshCalls();
    });
    socket.on('connect', () => {
      const reconnecting = socketHasConnectedRef.current;
      socketHasConnectedRef.current = true;
      setSocketConnected(true);
      setError('');
      if (reconnecting) {
        const call = activeCallRef.current;
        const peer = peerRef.current;
        if (peer?.connectionState === 'connected') {
          setStatus('Connected');
        } else if (call?.status === 'ACCEPTED' && call.caller_id === currentUserId) {
          setStatus('Reconnecting call…');
          createAndSendOffer(call, true).catch(callError => {
            console.error('Could not restart the audio connection:', callError);
            setError(callError.message);
          });
        } else {
          setStatus(previous => (
            previous === 'Reconnecting call service…' ? 'Connecting…' : previous
          ));
        }
      }
      refreshCalls();
    });
    socket.on('disconnect', () => {
      setSocketConnected(false);
      if (activeCallRef.current?.status === 'RINGING') stopRingingTone();
      if (activeCallRef.current || incomingCallRef.current) {
        setStatus('Reconnecting call service…');
      }
    });
    socket.on('connect_error', socketError => {
      console.warn('Voice call signaling is disconnected:', socketError.message);
      setSocketConnected(false);
      if (activeCallRef.current?.status === 'RINGING') stopRingingTone();
      if (activeCallRef.current || incomingCallRef.current) {
        setError(socketError?.message
          ? `Live voice calling is disconnected: ${socketError.message}`
          : 'Live voice calling is reconnecting. Call actions will retry automatically.');
      } else {
        setError('');
      }
    });
    return () => {
      active = false;
      window.clearInterval(refreshTimer);
      setSocketConnected(false);
      stopRingingTone();
      const callToEnd = activeCallRef.current;
      if (callToEnd) {
        requestRef.current(`/api/dispatch/calls/${encodeURIComponent(callToEnd.call_id)}/end`, {
          method: 'POST',
          body: JSON.stringify({})
        }).catch(endError => {
          console.error('Could not end a call while leaving its conversation:', endError);
        });
      }
      socket.disconnect();
      socketRef.current = null;
      cleanupMedia();
    };
  }, [
    cleanupMedia,
    contextKey,
    conversationQuery,
    createPeer,
    createAndSendOffer,
    currentUserId,
    deliveryId,
    processSignal,
    sendSignal,
    stopRingingTone,
    setCurrentCall,
    supportThreadId
  ]);

  const startCall = async () => {
    setError('');
    setStatus('Calling…');
    setCallContactName(contactName);
    setCallScreenOpen(true);
    setCallMinimized(false);
    try {
      void startRingingTone();
      const payload = {
        ...(deliveryId ? { deliveryId } : { supportThreadId })
      };
      const { call, iceServers } = await requestRef.current('/api/dispatch/calls', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      iceServersRef.current = iceServers;
      setCurrentCall(call);
      await waitForSocketConnection();
      await createPeer(call);
      setStatus('Ringing…');
      setCalls(previous => [call, ...previous.filter(item => item.call_id !== call.call_id)]);
    } catch (callError) {
      console.error('Could not start the voice call:', callError);
      cleanupMedia();
      setCurrentCall(null);
      setStatus('');
      setError(callError.message);
    }
  };

  const acceptCall = async () => {
    if (!incomingCall) return;
    setError('');
    try {
      const { call, iceServers } = await requestRef.current(
        `/api/dispatch/calls/${encodeURIComponent(incomingCall.call_id)}/accept`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      iceServersRef.current = iceServers;
      setCurrentCall(call);
      incomingCallRef.current = null;
      setIncomingCall(null);
      setCallMinimized(false);
      setCallScreenOpen(true);
      setStatus('Connecting…');
      await waitForSocketConnection();
      await createPeer(call);
      setCalls(previous => previous.map(item => item.call_id === call.call_id ? call : item));
    } catch (callError) {
      console.error('Could not accept the voice call:', callError);
      setError(callError.message);
    }
  };

  const rejectCall = async () => {
    if (!incomingCall) return;
    try {
      await requestRef.current(
        `/api/dispatch/calls/${encodeURIComponent(incomingCall.call_id)}/reject`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      incomingCallRef.current = null;
      setIncomingCall(null);
      setStatus('Call rejected');
      setCallScreenOpen(false);
      setCallMinimized(false);
    } catch (callError) {
      console.error('Could not reject the voice call:', callError);
      setError(callError.message);
    }
  };

  const endCall = async () => {
    const call = activeCallRef.current;
    if (!call) return;
    try {
      await requestRef.current(
        `/api/dispatch/calls/${encodeURIComponent(call.call_id)}/end`,
        { method: 'POST', body: JSON.stringify({}) }
      );
    } catch (callError) {
      console.error('Could not end the voice call on the server:', callError);
      setError(callError.message);
    } finally {
      setCurrentCall(null);
      cleanupMedia();
      setStatus('Call ended');
      setCalls(previous => previous.map(item => item.call_id === call.call_id
        ? { ...item, status: 'ENDED' }
        : item));
    }
  };

  const minimizeCall = () => {
    if (!activeCallRef.current && !incomingCallRef.current) return;
    setCallScreenOpen(false);
    setCallMinimized(true);
  };

  const restoreCall = () => {
    setCallMinimized(false);
    setCallScreenOpen(true);
  };

  const toggleMute = () => {
    const nextMuted = !muted;
    streamRef.current?.getAudioTracks().forEach(track => { track.enabled = !nextMuted; });
    setMuted(nextMuted);
  };

  const chooseSpeakerOutput = async () => {
    const audio = remoteAudioRef.current;
    if (!audio || !speakerSupported) return;
    try {
      if (speakerEnabled) {
        await audio.setSinkId('default');
        setSpeakerEnabled(false);
        return;
      }
      const output = await navigator.mediaDevices.selectAudioOutput();
      await audio.setSinkId(output.deviceId);
      setSpeakerEnabled(true);
    } catch (outputError) {
      if (outputError.name === 'AbortError') return;
      console.error('Could not select the call audio output:', outputError);
      setError('Could not change the call audio output. Try again.');
    }
  };

  const resetIncomingSwipe = () => {
    swipeDragRef.current = { dragging: false, startX: 0, offsetX: 0 };
    if (swipeThumbRef.current) {
      swipeThumbRef.current.style.transition = 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)';
      swipeThumbRef.current.style.transform = 'translateX(0px)';
    }
  };

  const startIncomingSwipe = event => {
    swipeDragRef.current = { dragging: true, startX: event.clientX, offsetX: 0 };
    event.currentTarget.style.transition = 'none';
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveIncomingSwipe = event => {
    if (!swipeDragRef.current.dragging || !swipeTrackRef.current || !swipeThumbRef.current) return;
    const maxTravel = Math.max(
      60,
      swipeTrackRef.current.clientWidth - swipeThumbRef.current.clientWidth - 12
    );
    const offsetX = Math.max(
      -maxTravel,
      Math.min(maxTravel, event.clientX - swipeDragRef.current.startX)
    );
    swipeDragRef.current.offsetX = offsetX;
    swipeThumbRef.current.style.transform = `translateX(${offsetX}px)`;
  };

  const finishIncomingSwipe = () => {
    if (!swipeDragRef.current.dragging) return;
    const thumbWidth = swipeThumbRef.current?.clientWidth || 48;
    const maxTravel = swipeTrackRef.current
      ? Math.max(60, swipeTrackRef.current.clientWidth - thumbWidth - 12)
      : 110;
    const threshold = maxTravel * 0.68;
    const offsetX = swipeDragRef.current.offsetX;
    if (offsetX >= threshold) {
      void acceptCall();
    } else if (offsetX <= -threshold) {
      void rejectCall();
    } else {
      resetIncomingSwipe();
    }
  };

  if (!contextKey) return null;
  return (
    <>
      <section
        className={compactLauncher
          ? 'dispatch-call-launcher is-compact'
          : 'mt-2 rounded-xl border border-violet-200 bg-white p-2.5'}
        aria-label="Voice calls"
      >
        <audio ref={remoteAudioRef} autoPlay />
        {!callScreenOpen && !callMinimized && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {!activeCall && !incomingCall && (
                <button
                  type="button"
                  onClick={startCall}
                  title={socketConnected ? 'Start an audio call' : 'Waiting for the live call service'}
                  className={compactLauncher
                    ? 'dispatch-call-icon-launcher'
                    : 'inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-3 py-2 text-[10px] font-bold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50'}
                  aria-label="Start voice call"
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  {!compactLauncher && 'Voice call'}
                </button>
              )}
              {!compactLauncher && (activeCall || incomingCall) && !socketConnected && !error && (
                <span role="status" className="text-[10px] font-semibold text-slate-500">
                  Connecting to call service…
                </span>
              )}
              {!compactLauncher && status && <span role="status" className="text-[10px] font-semibold text-slate-600">{status}</span>}
              {activeCall && (
                <>
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="rounded-lg border border-slate-300 p-2"
                    aria-pressed={muted}
                    aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                  >
                    {muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={endCall}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-3 py-2 text-[10px] font-bold text-white"
                  >
                    <PhoneOff className="h-3.5 w-3.5" /> End call
                  </button>
                </>
              )}
            </div>
            {incomingCall && !activeCall && (
              <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-violet-50 p-2">
                <span className="text-[10px] font-bold text-violet-950">
                  Incoming call from {incomingCall.callerName || 'DropLag user'}
                </span>
                <span className="flex gap-1.5">
                  <button type="button" onClick={acceptCall} className="rounded-md bg-emerald-700 px-2.5 py-1.5 text-[10px] font-bold text-white">
                    Accept
                  </button>
                  <button type="button" onClick={rejectCall} className="rounded-md bg-rose-700 px-2.5 py-1.5 text-[10px] font-bold text-white">
                    Reject
                  </button>
                </span>
              </div>
            )}
            {error && <p role="alert" className="mt-2 text-[10px] text-rose-700">{error}</p>}
            {!compactLauncher && calls.length > 0 && (
              <details className="mt-2">
                <summary className="cursor-pointer text-[9px] font-semibold text-slate-500">
                  Recent calls ({calls.length})
                </summary>
                <ul className="mt-1 space-y-1">
                  {calls.slice(0, 5).map(call => (
                    <li key={call.call_id} className="text-[9px] text-slate-600">
                      {callStatusLabel(call.status)} · {new Date(call.created_at).toLocaleString()}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </section>
      {callScreenOpen && createPortal(
        <div className="dispatch-call-backdrop">
          <section
            className="dispatch-call-screen"
            role="dialog"
            aria-modal="true"
            aria-label={incomingCall && !activeCall ? 'Incoming voice call' : 'Voice call'}
          >
            <header className="dispatch-call-header">
              <button
                type="button"
                className="dispatch-call-back-chat"
                onClick={() => {
                  if (activeCallRef.current || incomingCallRef.current) minimizeCall();
                  else setCallScreenOpen(false);
                }}
                aria-label="Back to chat"
              >
                <ChevronLeft size={20} aria-hidden="true" />
                <span>Chat</span>
              </button>
              <div className="dispatch-call-brand">
                <span className="dispatch-call-brand-dot" />
                <span>DropLag <i>VOICE</i></span>
              </div>
              {activeCall && (
                <button
                  type="button"
                  className="dispatch-call-minimize-icon"
                  onClick={minimizeCall}
                  aria-label="Minimize call"
                  title="Minimize call"
                >
                  <Minimize2 size={18} aria-hidden="true" />
                </button>
              )}
            </header>
            {incomingCall && !activeCall ? (
              <main className="dispatch-call-incoming">
                <span className="dispatch-call-phase is-incoming">
                  <i /> Incoming voice call
                </span>
                <h1>{incomingCall.callerName || 'DropLag user'}</h1>
                <p>Calling your DropLag chat</p>
                <div className="dispatch-call-avatar dispatch-call-avatar-ringing">
                  <span className="dispatch-call-avatar-ring" />
                  <span className="dispatch-call-avatar-ring is-delayed" />
                  <span className="dispatch-call-avatar-image">
                    <img src={brandLogo} alt="" />
                  </span>
                </div>
                {error && <p className="dispatch-call-error" role="alert">{error}</p>}
                <div
                  ref={swipeTrackRef}
                  className="dispatch-call-swipe-track"
                  aria-label="Swipe right to answer or left to decline"
                >
                  <span>Decline</span>
                  <span>Answer</span>
                  <button
                    ref={swipeThumbRef}
                    type="button"
                    className="dispatch-call-swipe-thumb"
                    onPointerDown={startIncomingSwipe}
                    onPointerMove={moveIncomingSwipe}
                    onPointerUp={finishIncomingSwipe}
                    onPointerCancel={finishIncomingSwipe}
                    aria-label="Drag to answer or decline"
                  >
                    <Phone size={18} aria-hidden="true" />
                  </button>
                </div>
                <div className="dispatch-call-incoming-actions">
                  <button type="button" onClick={rejectCall} aria-label="Decline call">
                    <PhoneOff size={23} aria-hidden="true" />
                    <span>Decline</span>
                  </button>
                  <button type="button" onClick={acceptCall} aria-label="Answer call">
                    <Phone size={23} aria-hidden="true" />
                    <span>Answer</span>
                  </button>
                </div>
              </main>
            ) : (
              <>
                <main className="dispatch-call-active">
                  <div className="dispatch-call-active-heading">
                    <span className="dispatch-call-phase">
                      <i /> {status || (error ? 'Call unavailable' : 'Connecting')}
                    </span>
                    <h1>{callContactName}</h1>
                    <p>{activeCall ? formatCallDuration(elapsedSeconds) : 'Voice call'}</p>
                  </div>
                  <div className={`dispatch-call-avatar ${!status.toLowerCase().includes('connected') ? 'dispatch-call-avatar-ringing' : ''}`}>
                    {!status.toLowerCase().includes('connected') && (
                      <>
                        <span className="dispatch-call-avatar-ring" />
                        <span className="dispatch-call-avatar-ring is-delayed" />
                      </>
                    )}
                    <span className="dispatch-call-avatar-image">
                      <img src={brandLogo} alt="" />
                    </span>
                  </div>
                  <div className="dispatch-call-waveform" aria-hidden="true">
                    {Array.from({ length: 25 }, (_, index) => (
                      <span
                        key={index}
                        style={{
                          height: `${16 + ((index * 17) % 25)}px`,
                          animationDelay: `${index * -45}ms`
                        }}
                      />
                    ))}
                  </div>
                  <p className="dispatch-call-caption">
                    {error ? 'Check your connection and try again.' : 'Secure voice call'}
                  </p>
                  {error && <p className="dispatch-call-error" role="alert">{error}</p>}
                </main>
                <footer className="dispatch-call-controls">
                  {activeCall ? (
                    <>
                      <button
                        type="button"
                        className={muted ? 'is-selected' : ''}
                        onClick={toggleMute}
                        aria-pressed={muted}
                        aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                      >
                        {muted ? <MicOff size={20} aria-hidden="true" /> : <Mic size={20} aria-hidden="true" />}
                        <span>{muted ? 'Muted' : 'Mute'}</span>
                      </button>
                      <button
                        type="button"
                        className={speakerEnabled ? 'is-selected' : ''}
                        onClick={chooseSpeakerOutput}
                        aria-pressed={speakerEnabled}
                        aria-label={speakerEnabled ? 'Use default call audio output' : 'Choose speaker audio output'}
                        title={speakerSupported
                          ? 'Choose the speaker or another audio output for this call'
                          : 'This browser does not expose call speaker routing.'}
                        disabled={!speakerSupported}
                      >
                        <Volume2 size={20} aria-hidden="true" />
                        <span>{!speakerSupported
                          ? 'Unavailable'
                          : speakerEnabled ? 'Speaker on' : 'Speaker'}</span>
                      </button>
                      <button type="button" onClick={minimizeCall} aria-label="Minimize call">
                        <Minimize2 size={20} aria-hidden="true" />
                        <span>Minimize</span>
                      </button>
                      <button type="button" className="is-end-call" onClick={endCall} aria-label="End call">
                        <PhoneOff size={20} aria-hidden="true" />
                        <span>End</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="dispatch-call-close-error"
                      onClick={() => setCallScreenOpen(false)}
                    >
                      Close
                    </button>
                  )}
                </footer>
              </>
            )}
          </section>
        </div>,
        document.body
      )}
      {callMinimized && (activeCall || incomingCall) && createPortal(
        <div
          className="dispatch-call-mini"
          role="status"
          aria-label={incomingCall && !activeCall ? 'Incoming call minimized' : 'Call minimized'}
        >
          <button
            type="button"
            className="dispatch-call-mini-main"
            onClick={restoreCall}
            aria-label={`Return to ${incomingCall && !activeCall ? 'incoming call' : 'call'} with ${callContactName}`}
          >
            <span className="dispatch-call-mini-avatar">
              <img src={brandLogo} alt="" />
            </span>
            <span className="dispatch-call-mini-copy">
              <strong>{callContactName}</strong>
              <span>
                <i />
                {incomingCall && !activeCall
                  ? 'Incoming call · Tap to return'
                  : `${formatCallDuration(elapsedSeconds)} · Tap to return`}
              </span>
            </span>
            <Expand size={18} aria-hidden="true" />
          </button>
          {incomingCall && !activeCall ? (
            <>
              <button
                type="button"
                className="dispatch-call-mini-mute is-decline"
                onClick={rejectCall}
                aria-label="Decline call"
              >
                <PhoneOff size={17} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="dispatch-call-mini-answer"
                onClick={acceptCall}
                aria-label="Answer call"
              >
                <Phone size={17} aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`dispatch-call-mini-mute ${muted ? 'is-selected' : ''}`}
                onClick={toggleMute}
                aria-pressed={muted}
                aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
              >
                {muted ? <MicOff size={17} aria-hidden="true" /> : <Mic size={17} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className="dispatch-call-mini-end"
                onClick={endCall}
                aria-label="End call"
              >
                <PhoneOff size={17} aria-hidden="true" />
              </button>
            </>
          )}
        </div>,
        document.body
      )}
    </>
  );
}
