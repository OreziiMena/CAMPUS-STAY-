"use client";

import React, { useEffect, useState, useRef, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import { 
  getChatRooms, 
  getChatMessages, 
  sendChatMessage, 
  getOrCreateChatRoom 
} from "@/app/actions/chat";
import { pusherClient, isPusherClientConfigured } from "@/lib/pusher-client";
import ChatInput from "@/components/ChatInput";
import "./chat.css";
import { useToast } from "@/components/ToastProvider";

interface ChatRoom {
  id: string;
  propertyId: string;
  propertyTitle: string;
  propertyImage: string;
  targetName: string;
  targetRoleLabel: string;
  targetRole?: "AGENT" | "STUDENT";
  targetAvatarText?: string;
  lastMessage: string;
  lastMessageAt: Date | string;
  targetVerified?: boolean;
}

interface Message {
  id: string;
  chatRoomId: string;
  senderId: string;
  text: string;
  createdAt: Date | string;
}

function ChatContent() {
  const { showToast } = useToast();
  const searchParams = useSearchParams();
  const router = useRouter();
  const initPropertyId = searchParams.get("propertyId");
  const initRoomId = searchParams.get("roomId");

  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string>("");

  const [loadingRooms, setLoadingRooms] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [roomFilter, setRoomFilter] = useState("");
  const [messageError, setMessageError] = useState("");

  const [isTabVisible, setIsTabVisible] = useState(true);
  const [isIdle, setIsIdle] = useState(false);

  const selectedRoomIdRef = useRef<string | null>(null);

  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsTabVisible(document.visibilityState === "visible");
    };

    let idleTimer: NodeJS.Timeout;
    const resetIdleTimer = () => {
      setIsIdle(false);
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        setIsIdle(true);
      }, 120000); // 2 minutes
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("mousemove", resetIdleTimer);
    window.addEventListener("keydown", resetIdleTimer);
    resetIdleTimer();

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("mousemove", resetIdleTimer);
      window.removeEventListener("keydown", resetIdleTimer);
      clearTimeout(idleTimer);
    };
  }, []);

  const chatPageRef = useRef<HTMLDivElement>(null);
  const messagesFeedRef = useRef<HTMLDivElement>(null);
  const followMessages = useRef(true);

  useEffect(() => {
    const page = chatPageRef.current;
    const viewport = window.visualViewport;
    if (!page || !viewport) return;

    let frame = 0;
    const updateViewport = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const keyboardOpen =
          viewport.scale === 1 &&
          document.documentElement.clientHeight - viewport.height > 120;

        page.toggleAttribute("data-keyboard-open", keyboardOpen);
        if (keyboardOpen) {
          page.style.setProperty("--chat-viewport-top", viewport.offsetTop + "px");
          page.style.setProperty("--chat-viewport-height", viewport.height + "px");
        }
      });
    };

    updateViewport();
    viewport.addEventListener("resize", updateViewport);
    viewport.addEventListener("scroll", updateViewport);

    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", updateViewport);
      viewport.removeEventListener("scroll", updateViewport);
    };
  }, []);

  useEffect(() => {
    const feed = messagesFeedRef.current;
    if (!feed) return;

    const observer = new ResizeObserver(() => {
      if (followMessages.current) feed.scrollTop = feed.scrollHeight;
    });
    observer.observe(feed);
    return () => observer.disconnect();
  }, [selectedRoomId]);

  const selectRoom = (roomId: string | null) => {
    if (roomId === selectedRoomIdRef.current) return;
    selectedRoomIdRef.current = roomId;
    followMessages.current = true;
    setMessages([]);
    setMessageError("");
    setLoadingMessages(Boolean(roomId));
    setSelectedRoomId(roomId);
  };

  // Load rooms and handle initial property conversation trigger
  useEffect(() => {
    let cancelled = false;
    const initializeChat = async () => {
      setLoadingRooms(true);
      
      // Fetch conversations list
      const roomsRes = await getChatRooms();
      if (cancelled) return;
      if (roomsRes.success && roomsRes.chatRooms) {
        setRooms(roomsRes.chatRooms);
        setCurrentUserId(roomsRes.currentUserId || "");
        
        //If a specific property chat was initiated
        if (initPropertyId) {
          const createRes = await getOrCreateChatRoom(initPropertyId);
          if (cancelled) return;
          if (createRes.success && createRes.chatRoomId) {
            const newRoomId = createRes.chatRoomId;
            
            // Refresh list to include newly created room
            const refreshRes = await getChatRooms();
            if (cancelled) return;
            if (refreshRes.success && refreshRes.chatRooms) {
              setRooms(refreshRes.chatRooms);
            }
            selectRoom(newRoomId);
            
            // Remove propertyId query param from url cleanly
            router.replace("/chat", { scroll: false });
          } else {
            showToast(createRes.error || "Failed to initialize conversation.", "error");
          }
        } else if (initRoomId) {
          //  If a specific chat room was selected directly
          if (roomsRes.chatRooms.some((room) => room.id === initRoomId)) {
            selectRoom(initRoomId);
          } else {
            showToast("This conversation is unavailable.", "error");
          }
          router.replace("/chat", { scroll: false });
        }
      }
      setLoadingRooms(false);
    };

    void initializeChat().catch(() => {
      if (cancelled) return;
      setLoadingRooms(false);
      showToast("Could not load the inbox. Please try again.", "error");
    });
    return () => { cancelled = true; };
  }, [initPropertyId, initRoomId, router]);

  // Load message history on conversation select
  useEffect(() => {
    if (!selectedRoomId) return;

    const loadMessages = async () => {
      try {
        const res = await getChatMessages(selectedRoomId);
        if (cancelled) return;
        if (res.success && res.messages) {
          setMessages((latest) => {
            const history = new Map(res.messages.map((message) => [message.id, message]));
            return [...res.messages, ...latest.filter((message) => !history.has(message.id))];
          });
        } else {
          setMessageError("Could not load messages. Reopen the conversation to try again.");
        }
      } catch {
        if (!cancelled) setMessageError("Could not load messages. Reopen the conversation to try again.");
      } finally {
        if (!cancelled) setLoadingMessages(false);
      }
    };

    let cancelled = false;
    void loadMessages();
    return () => { cancelled = true; };
  }, [selectedRoomId]);

  // Real-Time Listener (WebSockets - Pusher) for ALL rooms with stable subscription lifecycle
  const roomsIdsSignature = rooms.map((r) => r.id).sort().join(",");
  useEffect(() => {
    if (!pusherClient || !isPusherClientConfigured || rooms.length === 0) return;

    const subscriptions = rooms.map((room) => {
      const channelName = `private-chat-${room.id}`;
      const channel = pusherClient!.subscribe(channelName);

      channel.bind("new-message", (data: any) => {
        // 1. If this message is for the currently active room, append or deduplicate
        if (room.id === selectedRoomIdRef.current) {
          setMessages((prev) => {
            // If already present by verified id, ignore
            if (prev.some((m) => m.id === data.id)) return prev;
            
            // Deduplicate optimistic messages (match by text and sender)
            const tempIndex = prev.findIndex(
              (m) => m.id.startsWith("temp-") && m.text === data.text && m.senderId === data.senderId
            );
            if (tempIndex !== -1) {
              return prev.map((m, idx) => (idx === tempIndex ? data : m));
            }
            
            return [...prev, data];
          });
        }
        
        // 2. Refresh the rooms list to update the sidebar last-message preview and sorting order globally
        getChatRooms().then((roomsRes) => {
          if (roomsRes.success && roomsRes.chatRooms) {
            setRooms(roomsRes.chatRooms);
          }
        });
      });

      return { roomId: room.id, channel };
    });

    return () => {
      subscriptions.forEach((sub) => {
        pusherClient!.unsubscribe(`private-chat-${sub.roomId}`);
      });
    };
  }, [roomsIdsSignature]);

  // Periodically refresh the entire conversation list to ensure sidebar is updated globally with adaptive intervals
  useEffect(() => {
    // Dynamic Polling Rate: 5s if active, 15s if idle, 30s if tab is hidden
    const intervalTime = !isTabVisible ? 30000 : isIdle ? 15000 : 5000;

    const pollRoomsInterval = setInterval(async () => {
      const res = await getChatRooms();
      if (res.success && res.chatRooms) {
        setRooms((prevRooms) => {
          const hasChanges = prevRooms.length !== res.chatRooms.length ||
            prevRooms.some((r, i) => r.lastMessage !== res.chatRooms[i]?.lastMessage);
          if (hasChanges) {
            return res.chatRooms;
          }
          return prevRooms;
        });
      }
    }, intervalTime);

    return () => clearInterval(pollRoomsInterval);
  }, [isTabVisible, isIdle]);

  // Real-Time Fallback (Polling) for messages if Pusher credentials are not provided with adaptive intervals
  useEffect(() => {
    if (!selectedRoomId || isPusherClientConfigured) return;

    // Dynamic Polling Rate: 3s if active, 8s if idle, 15s if tab is hidden
    const intervalTime = !isTabVisible ? 15000 : isIdle ? 8000 : 3000;

    const pollInterval = setInterval(async () => {
      const res = await getChatMessages(selectedRoomId);
      if (selectedRoomId !== selectedRoomIdRef.current) return;
      if (res.success && res.messages) {
        setMessageError("");
        setMessages((prev) => {
          if (
            prev.length !== res.messages.length ||
            prev[prev.length - 1]?.id !== res.messages[res.messages.length - 1]?.id
          ) {
            return res.messages;
          }
          return prev;
        });
      }
    }, intervalTime);

    return () => clearInterval(pollInterval);
  }, [selectedRoomId, isTabVisible, isIdle]);

  useEffect(() => {
    const feed = messagesFeedRef.current;
    if (feed && followMessages.current) feed.scrollTop = feed.scrollHeight;
  }, [messages, loadingMessages]);

  const handleSendMessage = async (textToSend: string) => {
    if (!selectedRoomId || !textToSend.trim()) return false;

    const trimmed = textToSend.trim();
    const tempId = `temp-${crypto.randomUUID()}`;
    const optimisticMsg: Message = {
      id: tempId,
      chatRoomId: selectedRoomId,
      senderId: currentUserId,
      text: trimmed,
      createdAt: new Date().toISOString(),
    };

    followMessages.current = true;
    setMessages((prev) => [...prev, optimisticMsg]);

    // 2. Send payload to server
    try {
      const res = await sendChatMessage(selectedRoomId, trimmed);
      if (res.success && res.message) {
        const msg = res.message;
        const confirmedMsg: Message = {
          id: msg.id,
          chatRoomId: msg.chatRoomId,
          senderId: msg.senderId,
          text: msg.text,
          createdAt: typeof msg.createdAt === "string" ? msg.createdAt : msg.createdAt.toISOString(),
        };

        setMessages((prev) => {
          // If Pusher already pushed this message by id, ensure tempId is removed
          if (prev.some((m) => m.id === confirmedMsg.id)) {
            return prev.filter((m) => m.id !== tempId);
          }
          // Otherwise replace the tempId
          return prev.map((m) => (m.id === tempId ? confirmedMsg : m));
        });
        setRooms((previous) => previous.map((room) =>
          room.id === selectedRoomId && new Date(room.lastMessageAt) <= new Date(confirmedMsg.createdAt)
            ? { ...room, lastMessage: trimmed, lastMessageAt: confirmedMsg.createdAt }
            : room,
        ));
        return true;
      } else {
        // Rollback optimistic message on failure
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        showToast(res.error || "Failed to send message.", "error");
      }
    } catch {
      // Rollback optimistic message on network error
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      showToast("Network error. Please try again.", "error");
    }
    return false;
  };

  const selectedRoom = rooms.find((r) => r.id === selectedRoomId);
  const query = roomFilter.trim().toLowerCase();
  const visibleRooms = rooms.filter((room) =>
    [room.targetName, room.propertyTitle, room.lastMessage].some((value) =>
      value?.toLowerCase().includes(query),
    ),
  );

  return (
    <div className="chat-page" ref={chatPageRef}>
      <Navbar />

      <div className={`chat-container ${selectedRoomId ? "show-chat" : ""}`}>
        {/* Sidebar */}
        <aside className="chat-sidebar">
          <div className="sidebar-search">
            <h1>Inbox</h1>
            <label className="conversation-search">
              <i className="fas fa-search" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search conversations"
                placeholder="Search conversations"
                value={roomFilter}
                onChange={(event) => setRoomFilter(event.target.value)}
              />
            </label>
          </div>

          <div className="conversations-list">
            {loadingRooms ? (
              <div className="chat-loader">
                <i className="fas fa-spinner fa-spin"></i> Loading...
              </div>
            ) : visibleRooms.length === 0 ? (
              <div className="no-conversations-msg">
                {query ? "No matching conversations." : "No conversations yet."}
              </div>
            ) : (
              visibleRooms.map((room) => (
                <button
                  type="button"
                  key={room.id}
                  className={`conversation-item ${room.id === selectedRoomId ? "active" : ""}`}
                  aria-current={room.id === selectedRoomId ? "true" : undefined}
                  onClick={() => selectRoom(room.id)}
                >
                  <span className={`conversation-avatar ${room.targetRole === "AGENT" ? "agent-avatar" : ""}`} aria-hidden="true">
                    {room.targetAvatarText || (room.targetName ? room.targetName.replace(/^@/, "")[0]?.toUpperCase() : "U")}
                  </span>
                  <span className="conversation-details">
                    <span className="conversation-title-row">
                       {room.targetName}
                       {room.targetVerified && (
                         <i className="fas fa-check-circle verified-icon verified-icon-chat" title="Verified User"></i>
                       )}
                    </span>
                    <span className="listing-title-sub">{room.propertyTitle}</span>
                    <span className="last-msg">{room.lastMessage}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </aside>

        {/* Main Conversation Window */}
        <main className="chat-main">
          {!selectedRoomId ? (
            <div className="chat-empty-state">
              <i className="far fa-comments"></i>
              <h2>Select a conversation</h2>
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <div className="chat-header">
                <div className="chat-header-user-info">
                  <button type="button" onClick={() => selectRoom(null)} className="chat-back-btn" aria-label="Back to inbox">
                    <i className="fas fa-arrow-left" aria-hidden="true" />
                  </button>
                  {selectedRoom && (
                    <>
                      <div className={`conversation-avatar ${selectedRoom.targetRole === "AGENT" ? "agent-avatar" : ""}`} aria-hidden="true">
                        {selectedRoom.targetAvatarText || (selectedRoom.targetName ? selectedRoom.targetName.replace(/^@/, "")[0]?.toUpperCase() : "U")}
                      </div>
                      <div className="header-info">
                        <h3 className="conversation-title-row">
                          {selectedRoom.targetName}
                          {selectedRoom.targetVerified && (
                            <i className="fas fa-check-circle verified-icon verified-icon-chat-header" title="Verified User"></i>
                          )}
                        </h3>
                        <p>{selectedRoom.propertyTitle}</p>
                      </div>
                    </>
                  )}
                </div>
                {selectedRoom && (
                  <Link href={`/apartment-details?id=${selectedRoom.propertyId}`} className="property-link-btn">
                    View listing
                  </Link>
                )}
              </div>

              {/* Chat Messages */}
              <div
                className="messages-feed"
                ref={messagesFeedRef}
                role="log"
                aria-label="Messages"
                onScroll={(event) => {
                  const feed = event.currentTarget;
                  followMessages.current = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 64;
                }}
              >
                {loadingMessages ? (
                  <div className="chat-loader">
                    <i className="fas fa-spinner fa-spin"></i> Loading messages...
                  </div>
                ) : messageError ? (
                  <p className="chat-empty-state">{messageError}</p>
                ) : messages.length === 0 ? (
                  <p className="chat-empty-state">Start the conversation with a message.</p>
                ) : (
                  <>
                    {messages.map((msg) => (
                      <div 
                        key={msg.id}
                        className={`message-bubble-wrapper ${msg.senderId === currentUserId ? "sent" : "received"}`}
                      >
                        <div className="message-bubble">
                          {msg.text}
                          <span className="message-time">
                            {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>

              {/* Message Input */}
              <ChatInput
                key={selectedRoomId}
                onSendMessage={handleSendMessage}
                disabled={loadingMessages || !selectedRoom}
                placeholder="Write a message"
              />
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default function ChatPage() {
  return (
    <Suspense fallback={
      <div className="chat-loader chat-loader-fullscreen">
        <i className="fas fa-spinner fa-spin"></i> Loading chat workspace...
      </div>
    }>
      <ChatContent />
    </Suspense>
  );
}

