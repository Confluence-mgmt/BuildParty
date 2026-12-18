import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { PROTOCOL_VERSION, type ClientMessage } from "@buildparty/protocol";
import type { ChatEntry } from "../lib/partyState";
import { seatStyle } from "./ui";
import { buddyMood, MOOD_LABEL, openQuestion } from "./chat/mood";
import "./chat/chat.css";

/**
 * The buddy chat (T-11, T-43; restyled by UI-2, hybrid spec 4.3): bubbles with
 * an edge in the owner's seat colour, quick-reply chips under the buddy's
 * question plus "Say it my way" (Rosebud-style options instead of typing), a
 * mini sticky card when the buddy posts to the Board, and a header with the
 * buddy's name, a mood dot and the open question pinned.
 */
export function ChatPanel({
  buddyName,
  chat,
  typing,
  send,
  greet = false,
  seatIndex,
  onOpenBoard,
}: {
  buddyName: string;
  chat: ChatEntry[];
  typing: boolean;
  send: (msg: ClientMessage) => void;
  /** T-43: before the buddy has said anything, it greets and explains the three steps. */
  greet?: boolean;
  /** UI-2: my seat (my colour on my bubbles and my buddy's). */
  seatIndex?: number;
  /** UI-2: "Posted to Board": show the Board (the Stage tab on a phone). */
  onOpenBoard?: (cardId: string) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, and an effect may only return a cleanup.
    end.current?.scrollIntoView?.({ block: "end" });
  }, [chat.length, typing]);

  const say = (t: string) => {
    const clean = t.trim();
    if (!clean) return;
    send({ v: PROTOCOL_VERSION, type: "chat-to-buddy", text: clean.slice(0, 4000) });
  };
  const submit = () => {
    if (!text.trim()) return;
    say(text);
    setText("");
  };

  const mood = buddyMood(chat, typing);
  const question = openQuestion(chat);
  // The open question is pinned at the top only while its bubble is scrolled out of view.
  const questionEl = useRef<HTMLDivElement>(null);
  const questionInView = useInView(questionEl, question?.id);

  return (
    <div className="chat" style={seatStyle(seatIndex)} data-testid="buddy-chat">
      <div className="chat-top">
        <div className="chat-head" data-testid="chat-head">
          <span className={`mood-dot mood-${mood}`} aria-hidden="true" />
          <span className="chat-buddy display">{buddyName}</span>
          <span className="chat-mood" data-testid="buddy-mood">
            {MOOD_LABEL[mood]}
          </span>
        </div>
        {question && !questionInView && (
          // One text node, so the pin never reads as a second copy of the bubble's words.
          <p className="chat-pinned" data-testid="pinned-question">
            {`Needs you · ${lastLine(question.text)}`}
          </p>
        )}
      </div>
      <div className="messages" role="log" aria-label={`Chat with ${buddyName}`}>
        {chat.length === 0 &&
          (greet ? (
            <div className="msg buddy greeting" data-testid="chat-msg">
              <span className="who">{buddyName}</span>
              <span className="text">{buddyGreeting(buddyName)}</span>
            </div>
          ) : (
            <div className="msg buddy hint" data-testid="chat-msg">Say hi to {buddyName}. Tell them the game you would love to play with your friends.</div>
          ))}
        {chat.map((m) =>
          m.from === "board" && m.card ? (
            <div key={m.id} className="msg posted" data-testid="chat-msg">
              <div className="sticky-card mini" style={seatStyle(seatIndex)} data-testid="posted-card">
                <span className="sticky-kind">{m.card.kind}</span>
                <strong className="mini-title">{m.card.title}</strong>
                <span className="mini-line">{m.card.oneLine}</span>
              </div>
              <button type="button" className="link posted-link" data-testid="posted-to-board" onClick={() => onOpenBoard?.(m.card!.id)}>
                Posted to Board <span aria-hidden="true">↗</span>
              </button>
            </div>
          ) : (
            <div key={m.id} className={`msg ${m.from}`} data-testid="chat-msg" ref={question?.id === m.id ? questionEl : undefined}>
              <span className="who">{m.from === "me" ? "You" : m.buddyName ?? buddyName}</span>
              <span className="text">{m.text}</span>
              {question?.id === m.id && m.choices && (
                <div className="quick-replies" role="group" aria-label={`Quick replies to ${m.buddyName ?? buddyName}`}>
                  {m.choices.map((c) => (
                    <button key={c} type="button" className="chip" data-testid="quick-reply" onClick={() => say(c)}>
                      {c}
                    </button>
                  ))}
                  <button type="button" className="chip chip-own" data-testid="say-my-way" onClick={() => input.current?.focus()}>
                    Say it my way
                  </button>
                </div>
              )}
            </div>
          ),
        )}
        <div ref={end} aria-hidden="true" className="end" />
      </div>
      <p className="typing" aria-live="polite">
        {typing ? `${buddyName} is typing…` : ""}
      </p>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor={id} className="visually-hidden">
          Message your buddy
        </label>
        <input
          id={id}
          ref={input}
          value={text}
          maxLength={4000}
          autoComplete="off"
          placeholder={`Message ${buddyName}`}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit">Send</button>
        <button type="button" className="mic" disabled aria-label="Mic: voice later" title="Voice later">
          🎤<span className="mic-note">voice later</span>
        </button>
      </form>
    </div>
  );
}

/** True while the element is on screen; true when the browser cannot tell (no IntersectionObserver). */
function useInView(el: RefObject<HTMLElement | null>, key: unknown): boolean {
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const node = el.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => setInView(e ? e.isIntersecting : true), { threshold: 0.25 });
    io.observe(node);
    return () => io.disconnect();
  }, [el, key]);
  return inView;
}

/** The question itself: the buddy's last line (its card or context sits above it). */
function lastLine(text: string): string {
  return text.trim().split("\n").at(-1) ?? text;
}

/** T-43: two sentences: who the buddy is and the three steps, ending on what to do now. */
export function buddyGreeting(buddyName: string): string {
  return (
    `Hi, I'm ${buddyName}, your AI buddy for this party! ` +
    "We'll make your game in three steps: ideate (everyone pitches and votes), realize (pick the look and the plan) and implement (agents build it while you play), so start by telling me a game you'd love to play with your friends."
  );
}
