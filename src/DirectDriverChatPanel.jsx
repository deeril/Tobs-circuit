import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BadgeCheck,
  ChevronLeft,
  Headset,
  Image,
  MessageSquare,
  MoreVertical,
  Plus,
  Send,
  Smile,
  UserRound
} from 'lucide-react';
import DispatchCallControls from './DispatchCallControls.jsx';
import { createRealtimeSocket } from './realtime-socket.js';

function formatChatTime(value) {
  const date = new Date(value || '');
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function DirectDriverChatPanel({
  driverId,
  adminId,
  currentUserId,
  role,
  request,
  peerName = '',
  isDarkMode = false
}) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [attachmentNotice, setAttachmentNotice] = useState(false);
  const listRef = useRef(null);

  const messagesPath = role === 'DRIVER'
    ? '/api/driver/business-admin/messages'
    : `/api/admin/drivers/${encodeURIComponent(driverId)}/messages`;
  const conversationId = adminId && driverId
    ? `business-driver:${adminId}:${driverId}`
    : '';
  const conversationTitle = peerName || (role === 'DRIVER' ? 'Admin' : 'Rider');
  const PeerAvatar = role === 'DRIVER' ? Headset : UserRound;
  const OwnAvatar = role === 'DRIVER' ? UserRound : Headset;

  useEffect(() => {
    if (!driverId || !adminId || !currentUserId) return undefined;
    let active = true;
    const refresh = async () => {
      try {
        const { messages: latestMessages = [] } = await request(messagesPath);
        if (active) {
          setMessages(latestMessages);
          setError('');
        }
      } catch (loadError) {
        if (active) setError(loadError.message);
      }
    };
    refresh();
    const timerId = window.setInterval(refresh, 4_000);
    const socket = createRealtimeSocket();
    const refreshForMessage = message => {
      if (message?.driver_id === driverId) refresh();
    };
    socket.on('dispatch:driver-message', refreshForMessage);
    socket.on('connect', refresh);
    return () => {
      active = false;
      window.clearInterval(timerId);
      socket.disconnect();
    };
  }, [adminId, currentUserId, driverId, messagesPath, request]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!fullScreen) return undefined;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = event => {
      if (event.key === 'Escape') setFullScreen(false);
    };
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [fullScreen]);

  const send = async event => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError('');
    try {
      const { message } = await request(messagesPath, {
        method: 'POST',
        body: JSON.stringify({ message: text, clientMessageId: crypto.randomUUID() })
      });
      setMessages(previous => previous.some(item => item.message_id === message.message_id)
        ? previous
        : [...previous, message]);
      setDraft('');
      setEmojiPickerOpen(false);
      setAttachmentNotice(false);
    } catch (sendError) {
      setError(sendError.message);
    } finally {
      setSending(false);
    }
  };

  if (!driverId || !adminId || !conversationId) return null;
  return (
    <>
      {!fullScreen && (
        <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-3" aria-label="Direct rider conversation">
          <header className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-extrabold text-slate-900">
              {role === 'DRIVER' ? 'Chat with your business admin' : 'Direct rider chat'}
            </h3>
            <button
              type="button"
              className="direct-driver-chat-open"
              onClick={() => setFullScreen(true)}
              aria-label="Open full-screen direct chat"
              title="Open full-screen chat"
            >
              <MessageSquare size={15} aria-hidden="true" />
            </button>
          </header>
          <DispatchCallControls
            supportThreadId={conversationId}
            currentUserId={currentUserId}
            request={request}
            contactName={conversationTitle}
          />
          <div ref={listRef} aria-live="polite" className="max-h-56 space-y-2 overflow-y-auto rounded-lg bg-slate-50 p-2">
            {messages.length === 0 && (
              <p className="py-4 text-center text-[10px] text-slate-500">No messages yet.</p>
            )}
            {messages.map(message => {
              const ownMessage = message.sender_id === currentUserId;
              return (
                <article key={message.message_id} className={`max-w-[90%] rounded-xl px-2.5 py-2 ${ownMessage ? 'ml-auto bg-violet-700 text-white' : 'bg-white text-slate-800'}`}>
                  <p className="whitespace-pre-wrap break-words text-[10px]">{message.body}</p>
                  <p className={`mt-1 text-right text-[8px] ${ownMessage ? 'text-violet-100' : 'text-slate-400'}`}>
                    {formatChatTime(message.sent_at)}
                  </p>
                </article>
              );
            })}
          </div>
          {error && <p role="alert" className="text-[10px] text-rose-700">{error}</p>}
          <form onSubmit={send} className="flex gap-2">
            <input
              aria-label="Direct rider message"
              maxLength={2000}
              value={draft}
              onChange={event => setDraft(event.target.value)}
              placeholder="Write a message"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-2 text-[10px] text-slate-900"
            />
            <button type="submit" disabled={sending || !draft.trim()} className="rounded-lg bg-violet-700 px-3 py-2 text-white disabled:opacity-50" aria-label="Send rider message">
              <Send size={14} />
            </button>
          </form>
        </section>
      )}
      {fullScreen && createPortal(
        <div
          className="support-chat-backdrop"
          data-theme={isDarkMode ? 'dark' : 'light'}
          onClick={() => setFullScreen(false)}
        >
          <section
            className="support-chat-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="direct-driver-chat-title"
            onClick={event => event.stopPropagation()}
          >
            <header className="support-chat-header">
              <button
                type="button"
                className="support-chat-back-button"
                onClick={() => setFullScreen(false)}
                aria-label="Back from chat"
              >
                <ChevronLeft className="h-6 w-6" aria-hidden="true" />
              </button>
              <span className={`support-chat-avatar direct-driver-chat-peer-avatar ${role === 'DRIVER' ? 'is-admin' : 'is-rider'}`} aria-hidden="true">
                <PeerAvatar size={31} strokeWidth={2.2} />
              </span>
              <div className="support-chat-header-copy">
                <h3 id="direct-driver-chat-title">
                  {conversationTitle}
                  {role === 'DRIVER' && <BadgeCheck className="support-chat-verified" aria-label="Business admin" />}
                </h3>
                <span><i aria-hidden="true" />{role === 'DRIVER' ? 'Business administrator' : 'Private rider chat'}</span>
              </div>
              <div className="support-chat-header-actions direct-driver-chat-header-actions">
                <DispatchCallControls
                  supportThreadId={conversationId}
                  currentUserId={currentUserId}
                  request={request}
                  contactName={conversationTitle}
                  compactLauncher
                />
                <button
                  type="button"
                  className="direct-driver-chat-more"
                  onClick={() => setDetailsOpen(open => !open)}
                  aria-label="Conversation details"
                  aria-expanded={detailsOpen}
                >
                  <MoreVertical size={20} aria-hidden="true" />
                </button>
                {detailsOpen && (
                  <div className="direct-driver-chat-details" role="dialog" aria-label="Conversation details">
                    <strong>Private conversation</strong>
                    <span>Messages are shared only between you and {conversationTitle}.</span>
                  </div>
                )}
              </div>
            </header>
            <div ref={listRef} className="support-chat-messages" role="log" aria-live="polite">
              {messages.length === 0 && (
                <div className="support-chat-message-row is-incoming">
                  <span className="support-chat-message-avatar direct-driver-chat-message-avatar is-peer" aria-hidden="true">
                    <PeerAvatar size={19} />
                  </span>
                  <div className="support-chat-bubble">
                    {role === 'DRIVER'
                      ? 'Good morning! Send a message to your business admin to start the conversation.'
                      : 'Send a private message to this rider.'}
                  </div>
                </div>
              )}
              {messages.map(message => {
                const ownMessage = message.sender_id === currentUserId;
                return (
                  <div
                    key={message.message_id}
                    className={`support-chat-message-row ${ownMessage ? 'is-outgoing' : 'is-incoming'}`}
                  >
                    {!ownMessage && (
                      <span className="support-chat-message-avatar direct-driver-chat-message-avatar is-peer" aria-hidden="true">
                        <PeerAvatar size={18} />
                      </span>
                    )}
                    <div className="support-chat-bubble">
                      {message.body}
                      <span className="support-chat-message-meta">
                        {formatChatTime(message.sent_at)}
                        {ownMessage && (
                          <span className="support-chat-message-status" aria-label={message.read_at ? 'Read' : 'Sent'}>
                            {message.read_at ? '✓✓' : message.delivered_at ? '✓✓' : '✓'}
                          </span>
                        )}
                      </span>
                    </div>
                    {ownMessage && (
                      <span className="support-chat-message-avatar direct-driver-chat-message-avatar is-own" aria-hidden="true">
                        <OwnAvatar size={18} />
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            {error && <p className="support-chat-error" role="alert">{error}</p>}
            <form onSubmit={send} className="support-chat-composer">
              <label htmlFor={`direct-chat-${driverId}`} className="sr-only">Direct rider message</label>
              <div className="support-chat-composer-footer direct-driver-chat-composer-footer">
                <button
                  type="button"
                  className="direct-driver-chat-composer-action"
                  onClick={() => setAttachmentNotice(open => !open)}
                  aria-label="Attachment options"
                  aria-expanded={attachmentNotice}
                >
                  <Plus size={23} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="direct-driver-chat-composer-action direct-driver-chat-image-action"
                  onClick={() => setAttachmentNotice(open => !open)}
                  aria-label="Attach an image"
                  title="Photo sharing is not available in direct messages yet"
                >
                  <Image size={20} aria-hidden="true" />
                </button>
                <div className="direct-driver-chat-message-field">
                <textarea
                  id={`direct-chat-${driverId}`}
                  rows={1}
                  maxLength={2000}
                  value={draft}
                  onChange={event => setDraft(event.target.value)}
                  placeholder="Type a message..."
                  className="support-chat-input"
                />
                  <button
                    type="button"
                    className="direct-driver-chat-composer-action direct-driver-chat-emoji-action"
                    onClick={() => setEmojiPickerOpen(open => !open)}
                    aria-label="Choose an emoji"
                    aria-expanded={emojiPickerOpen}
                  >
                    <Smile size={21} aria-hidden="true" />
                  </button>
                  {emojiPickerOpen && (
                    <div className="direct-driver-chat-emoji-picker" role="group" aria-label="Emoji picker">
                      {['🙂', '👍', '🙏', '✅', '📦', '📍'].map(emoji => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            setDraft(currentDraft => `${currentDraft}${emoji}`);
                            setEmojiPickerOpen(false);
                          }}
                          aria-label={`Add ${emoji}`}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button type="submit" disabled={sending || !draft.trim()} aria-label={sending ? 'Sending message' : 'Send message'}>
                  <Send className="h-5 w-5" aria-hidden="true" />
                </button>
                {attachmentNotice && (
                  <p className="direct-driver-chat-attachment-note" role="status">
                    Photo and location sharing are not available in this chat yet.
                  </p>
                )}
              </div>
            </form>
          </section>
        </div>,
        document.body
      )}
    </>
  );
}
