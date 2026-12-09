import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, Maximize2, Send, X } from 'lucide-react';
import brandLogo from './assets/droplag-logo.png';
import DispatchCallControls from './DispatchCallControls.jsx';
import { createRealtimeSocket } from './realtime-socket.js';

export default function DeliveryChatPanel({
  deliveryId,
  currentUserId,
  request,
  autoOpen = false,
  fullPage = false,
  fullScreenOnOpen = false,
  onClose,
  conversationTitle = 'Delivery chat',
  isDarkMode = false
}) {
  const [open, setOpen] = useState(autoOpen);
  const [expanded, setExpanded] = useState(autoOpen && fullScreenOnOpen);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef(null);
  const pendingMessageRef = useRef(null);
  const callContactName = conversationTitle.replace(/^Chat with\s+/i, '');

  useEffect(() => {
    if (!expanded) return undefined;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = event => {
      if (event.key === 'Escape') {
        setExpanded(false);
        if (fullScreenOnOpen) {
          setOpen(false);
          onClose?.();
        }
      }
    };
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [expanded, fullScreenOnOpen, onClose]);

  useEffect(() => {
    pendingMessageRef.current = null;
  }, [deliveryId]);

  useEffect(() => {
    if (!open || !deliveryId) return undefined;
    let active = true;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const { messages: latestMessages } = await request(
          `/api/dispatch/deliveries/${encodeURIComponent(deliveryId)}/messages`
        );
        if (active) {
          setMessages(latestMessages);
          setError('');
        }
      } catch (requestError) {
        console.error('Could not refresh delivery chat:', requestError);
        if (active) setError(`Chat could not be refreshed: ${requestError.message}`);
      } finally {
        refreshing = false;
      }
    };
    refresh();
    const timerId = window.setInterval(refresh, 4_000);
    const socket = createRealtimeSocket();
    const refreshForMessage = message => {
      if (message?.delivery_id === deliveryId) refresh();
    };
    socket.on('dispatch:message', refreshForMessage);
    socket.on('connect', refresh);
    return () => {
      active = false;
      window.clearInterval(timerId);
      socket.disconnect();
    };
  }, [deliveryId, open, request]);

  useEffect(() => {
    if (open && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, open]);

  const send = async event => {
    event.preventDefault();
    const message = draft.trim();
    if (!message || sending) return;
    setSending(true);
    setError('');
    if (!pendingMessageRef.current || pendingMessageRef.current.body !== message) {
      pendingMessageRef.current = { id: crypto.randomUUID(), body: message };
    }
    try {
      const { message: sentMessage } = await request(
        `/api/dispatch/deliveries/${encodeURIComponent(deliveryId)}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({ message, clientMessageId: pendingMessageRef.current.id })
        }
      );
      setMessages(previous => previous.some(item => item.message_id === sentMessage.message_id)
        ? previous
        : [...previous, sentMessage]);
      setDraft('');
      pendingMessageRef.current = null;
    } catch (requestError) {
      console.error('Could not send delivery chat message:', requestError);
      setError(`Message was not sent: ${requestError.message}`);
    } finally {
      setSending(false);
    }
  };

  if (!deliveryId) return null;
  const unreadCount = messages.filter(message =>
    message.sender_id !== currentUserId && !message.read_at
  ).length;
  const closeExpanded = () => {
    setExpanded(false);
    setOpen(false);
    onClose?.();
  };

  const panel = (
    <section
      className={expanded
        ? 'delivery-chat-expanded support-chat-panel'
        : fullPage
          ? 'delivery-chat-panel-full-page'
          : 'delivery-chat-panel'}
      data-theme={isDarkMode ? 'dark' : 'light'}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded ? 'true' : undefined}
      aria-label={expanded ? conversationTitle : undefined}
    >
      {expanded ? (
        <header className="delivery-chat-expanded-header support-chat-header">
          <button
            type="button"
            className="support-chat-back-button"
            onClick={() => {
              if (fullScreenOnOpen) closeExpanded();
              else setExpanded(false);
            }}
            aria-label="Back from chat"
          >
            <ChevronLeft size={22} />
          </button>
          <span className="support-chat-avatar" aria-hidden="true">
            <img src={brandLogo} alt="" />
          </span>
          <div className="support-chat-header-copy">
            <h3>{conversationTitle}</h3>
            <span><i aria-hidden="true" />Private delivery chat</span>
          </div>
          <div className="support-chat-header-actions">
            <DispatchCallControls
              deliveryId={deliveryId}
              currentUserId={currentUserId}
              request={request}
              contactName={callContactName}
              compactLauncher
            />
            {unreadCount > 0 && <span className="support-chat-case">{unreadCount} unread</span>}
            <button type="button" className="support-chat-close-button" onClick={closeExpanded} aria-label="Close chat">
              <X size={20} />
            </button>
          </div>
        </header>
      ) : fullPage ? (
        <div className="delivery-chat-panel-header">
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setExpanded(true);
            }}
            className="delivery-chat-toggle"
            aria-label={`Open ${conversationTitle}`}
          >
            <span className="delivery-chat-panel-title">{conversationTitle}</span>
            <span className="delivery-chat-private-badge">
              {unreadCount ? `${unreadCount} unread` : 'Private chat'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setExpanded(true);
            }}
            className="delivery-chat-expand-button"
            aria-label="Expand chat"
            title="Expand chat"
          >
            <Maximize2 size={16} />
          </button>
        </div>
      ) : (
        <div className="delivery-chat-panel-header">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(previous => !previous)}
            className="delivery-chat-toggle"
          >
            <span className="delivery-chat-panel-title">{conversationTitle}</span>
            <span className="delivery-chat-private-badge">
              {unreadCount ? `${unreadCount} unread` : open ? 'Close' : 'Open'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setExpanded(true);
            }}
            className="delivery-chat-expand-button"
            aria-label="Expand chat"
            title="Expand chat"
          >
            <Maximize2 size={16} />
          </button>
        </div>
      )}
      {open && (
        <>
          {!expanded && (
            <DispatchCallControls
              deliveryId={deliveryId}
              currentUserId={currentUserId}
              request={request}
              contactName={callContactName}
            />
          )}
          <div
            ref={listRef}
            aria-live="polite"
            role={expanded ? 'log' : undefined}
            className={expanded
              ? 'support-chat-messages delivery-chat-messages-expanded'
              : `mt-3 space-y-2 overflow-y-auto rounded-xl bg-slate-50 p-2 ${fullPage ? 'delivery-chat-messages-full-page' : 'max-h-56'}`}
          >
            {messages.length === 0 && (
              expanded
                ? (
                  <div className="support-chat-message-row is-incoming">
                    <span className="support-chat-message-avatar" aria-hidden="true">
                      <img src={brandLogo} alt="" />
                    </span>
                    <div className="support-chat-bubble">
                      No messages yet. Send a message to start the conversation.
                    </div>
                  </div>
                )
                : <p className="py-4 text-center text-[10px] text-slate-500">No messages yet.</p>
            )}
            {messages.map(message => {
              const ownMessage = message.sender_id === currentUserId;
              if (expanded) {
                return (
                  <div
                    key={message.message_id}
                    className={`support-chat-message-row ${ownMessage ? 'is-outgoing' : 'is-incoming'}`}
                  >
                    {!ownMessage && (
                      <span className="support-chat-message-avatar" aria-hidden="true">
                        <img src={brandLogo} alt="" />
                      </span>
                    )}
                    <div className="support-chat-bubble">
                      {message.body}
                      <span className="support-chat-message-meta">
                        {new Date(message.sent_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                        {ownMessage && (
                          <span className="support-chat-message-status" aria-label={message.read_at ? 'Read' : 'Sent'}>
                            {message.read_at ? '✓✓' : message.delivered_at ? '✓✓' : '✓'}
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                );
              }
              return (
                <article
                  key={message.message_id}
                  className={`max-w-[90%] rounded-xl px-2.5 py-2 ${
                    ownMessage ? 'ml-auto bg-violet-700 text-white' : 'bg-white text-slate-800'
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words text-[10px]">{message.body}</p>
                  <p className={`mt-1 text-right text-[8px] ${ownMessage ? 'text-violet-100' : 'text-slate-400'}`}>
                    {new Date(message.sent_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {ownMessage ? ` · ${message.read_at ? 'Read' : message.delivered_at ? 'Delivered' : 'Sent'}` : ''}
                  </p>
                </article>
              );
            })}
          </div>
          {error && <p role="alert" className={expanded ? 'support-chat-error' : 'mt-2 text-[9px] text-rose-700'}>{error}</p>}
          <form onSubmit={send} className={expanded ? 'support-chat-composer' : 'mt-2 flex gap-2'}>
            {expanded ? (
              <>
                <label htmlFor={`delivery-chat-${deliveryId}`} className="sr-only">Message</label>
                <div className="support-chat-composer-footer">
                  <textarea
                    id={`delivery-chat-${deliveryId}`}
                    rows={1}
                    aria-label="Message"
                    maxLength={2000}
                    value={draft}
                    onChange={event => setDraft(event.target.value)}
                    placeholder="Type a message..."
                    className="support-chat-input"
                  />
                  <button type="submit" disabled={sending || !draft.trim()} aria-label={sending ? 'Sending message' : 'Send message'}>
                    <span className="sr-only">{sending ? 'Sending' : 'Send'}</span>
                    <Send size={18} aria-hidden="true" />
                  </button>
                </div>
              </>
            ) : (
              <>
                <input
                  aria-label="Message"
                  maxLength={2000}
                  value={draft}
                  onChange={event => setDraft(event.target.value)}
                  placeholder="Send a delivery update"
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-2 text-[10px] text-slate-900"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  className="rounded-lg bg-violet-700 px-3 py-2 text-[10px] font-bold text-white disabled:opacity-50"
                >
                  {sending ? 'Sending' : 'Send'}
                </button>
              </>
            )}
          </form>
        </>
      )}
    </section>
  );

  return expanded ? createPortal(panel, document.body) : panel;
}
