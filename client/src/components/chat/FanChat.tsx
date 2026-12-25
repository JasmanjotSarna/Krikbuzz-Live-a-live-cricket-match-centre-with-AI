import React, { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { api } from '../../api';
import type { ChatMessage } from '../../types';

interface FanChatProps {
  matchId: string;
  messages: ChatMessage[];
  currentUserId: string;
}

const QUICK_REACTIONS = ['SIX!', 'WICKET!', 'What a shot!', 'Great over!'];

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function FanChat({ matchId, messages, currentUserId }: FanChatProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasNewBelow, setHasNewBelow] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (atBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setHasNewBelow(false);
    } else if (messages.length > 0) {
      setHasNewBelow(true);
    }
  }, [messages.length]);

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    atBottomRef.current = nearBottom;
    if (nearBottom) setHasNewBelow(false);
  }

  async function sendText(val: string) {
    const trimmed = val.trim();
    if (!trimmed || sending) return;
    setError(null);
    setSending(true);
    try {
      await api.postChat(matchId, trimmed);
      setText('');
      atBottomRef.current = true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Message rejected');
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="side-module" aria-labelledby="chat-heading">
      <div className="side-module-head">
        <h2 id="chat-heading" className="section-title">
          FAN CHAT
        </h2>
        <span className="format-pill">MODERATED</span>
      </div>

      <div ref={listRef} className="chat-stream" aria-live="polite" onScroll={onScroll}>
        {messages.length === 0 ? (
          <div className="empty-state">No messages yet. Start the stadium roar.</div>
        ) : (
          messages.map((m) => {
            const isOwn = m.user_id === currentUserId;
            return (
              <div key={m.id} className={`chat-bubble ${isOwn ? 'is-own' : ''}`}>
                <div className="chat-avatar" aria-hidden="true">
                  {initialsOf(m.user_name)}
                </div>
                <div className="chat-content">
                  <div className="chat-meta">
                    <span className="chat-author">{m.user_name}</span>
                    <span className="chat-time">{formatTime(m.created_at)}</span>
                  </div>
                  <div className="chat-text">{m.text}</div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {hasNewBelow && (
        <button
          type="button"
          className="new-msg-btn"
          onClick={() => {
            if (listRef.current) {
              listRef.current.scrollTop = listRef.current.scrollHeight;
              setHasNewBelow(false);
            }
          }}
        >
          New messages below
        </button>
      )}

      <div className="quick-reactions" aria-label="Quick reactions">
        {QUICK_REACTIONS.map((r) => (
          <button
            key={r}
            type="button"
            className="reaction-chip"
            disabled={sending}
            onClick={() => void sendText(r)}
          >
            {r}
          </button>
        ))}
      </div>

      <form
        className="compact-form"
        onSubmit={(e) => {
          e.preventDefault();
          void sendText(text);
        }}
      >
        <label htmlFor="chat-input" className="sr-only">
          Fan chat message
        </label>
        <input
          id="chat-input"
          className="field-input"
          type="text"
          maxLength={280}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Say something..."
        />
        <button type="submit" className="btn-accent" disabled={sending} aria-label="Send chat message">
          {sending ? '...' : <Send size={15} />}
        </button>
      </form>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
