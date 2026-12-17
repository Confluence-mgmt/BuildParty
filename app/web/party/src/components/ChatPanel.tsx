import { useEffect, useId, useRef, useState } from "react";
import { PROTOCOL_VERSION, type ClientMessage } from "@buildparty/protocol";
import type { ChatEntry } from "../lib/partyState";

export function ChatPanel({
  buddyName,
  chat,
  typing,
  send,
  greet = false,
}: {
  buddyName: string;
  chat: ChatEntry[];
  typing: boolean;
  send: (msg: ClientMessage) => void;
  /** T-43: before the buddy has said anything, it greets and explains the three steps. */
  greet?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, and an effect may only return a cleanup.
    end.current?.scrollIntoView?.({ block: "end" });
  }, [chat.length, typing]);

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    send({ v: PROTOCOL_VERSION, type: "chat-to-buddy", text: t.slice(0, 4000) });
    setText("");
  };

  return (
    <div className="chat">
      <ol className="messages" role="log" aria-label={`Chat with ${buddyName}`}>
        {chat.length === 0 &&
          (greet ? (
            <li className="msg buddy greeting">
              <span className="who">{buddyName}</span>
              <span className="text">{buddyGreeting(buddyName)}</span>
            </li>
          ) : (
            <li className="msg buddy hint">Say hi to {buddyName}. Tell them the game you would love to play with your friends.</li>
          ))}
        {chat.map((m) => (
          <li key={m.id} className={`msg ${m.from}`}>
            <span className="who">{m.from === "me" ? "You" : m.buddyName ?? buddyName}</span>
            <span className="text">{m.text}</span>
          </li>
        ))}
        <li ref={end} aria-hidden="true" className="end" />
      </ol>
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

/** T-43: two sentences: who the buddy is and the three steps, ending on what to do now. */
export function buddyGreeting(buddyName: string): string {
  return (
    `Hi, I'm ${buddyName}, your AI buddy for this party! ` +
    "We'll make your game in three steps: ideate (everyone pitches and votes), realize (pick the look and the plan) and implement (agents build it while you play), so start by telling me a game you'd love to play with your friends."
  );
}
