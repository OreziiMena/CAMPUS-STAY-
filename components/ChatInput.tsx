"use client";

import React, { useState, useRef } from "react";

interface ChatInputProps {
  onSendMessage: (text: string) => Promise<boolean | void> | boolean | void;
  disabled?: boolean;
  placeholder?: string;
}

export default function ChatInput({
  onSendMessage,
  disabled = false,
  placeholder = "Type your message here...",
}: ChatInputProps) {
  const [text, setText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const pending = useRef(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const draft = text;
    const message = draft.trim();
    if (!message || pending.current || disabled) return;

    pending.current = true;
    setIsSubmitting(true);
    try {
      if (await onSendMessage(message) !== false) {
        setText((current) => current === draft ? "" : current);
      }
    } catch (error) {
      console.error("Failed to send message from ChatInput:", error);
    } finally {
      pending.current = false;
      setIsSubmitting(false);
    }
  };

  const isSendDisabled = disabled || isSubmitting || !text.trim();

  return (
    <form onSubmit={handleSubmit} className="chat-input-bar">
      <input
        ref={inputRef}
        type="text"
        aria-label="Message"
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={disabled}
        autoComplete="off"
        autoCorrect="on"
        autoCapitalize="sentences"
        spellCheck={true}
        enterKeyHint="send"
        className="chat-text-input"
        maxLength={2000}
      />
      <button
        type="submit"
        className="send-message-btn"
        disabled={isSendDisabled}
        aria-label="Send message"
        title="Send message"
        onPointerDown={(event) => {
          if (document.activeElement === inputRef.current) event.preventDefault();
        }}
      >
        {isSubmitting ? (
          <i className="fas fa-spinner fa-spin"></i>
        ) : (
          <i className="fas fa-paper-plane"></i>
        )}
      </button>
    </form>
  );
}
