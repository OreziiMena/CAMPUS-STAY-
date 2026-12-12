"use server";

import prisma from "@/lib/prisma";
import { getCurrentUser } from "./auth";
import { triggerPusherEvent } from "@/lib/pusher";
import { sendEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/email-sanitizer";
import { after } from "next/server";
import { sendUserPush } from "@/lib/browser-push";

export async function getOrCreateChatRoom(propertyId: string) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Please log in to contact listing owner." };
    }

    if (user.role === "AGENT") {
      return {
        success: false,
        error: "Agents cannot initiate chats or inquire about listings. Messaging is reserved for students.",
      };
    }

    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      include: {
        agent: true,
        student: true,
      },
    });

    if (!property) {
      return { success: false, error: "Property not found." };
    }

    const recipientUserId = property.agent?.userId || property.student?.userId;
    if (!recipientUserId) {
      return { success: false, error: "Listing owner not found." };
    }

    if (recipientUserId === user.id) {
      return { success: false, error: "You cannot message yourself about your own listing." };
    }

    // If this is an agent listing and the current user is a student, verify inspection payment
    if (property.agentId && user.role === "STUDENT") {
      const payment = await prisma.inspectionPayment.findFirst({
        where: {
          studentId: user.id,
          propertyId: propertyId,
          status: "PAID",
        },
      });

      if (!payment) {
        return {
          success: false,
          error: "Inspection fee required. Please pay the ₦7,500 inspection fee before messaging the agent.",
          requiresPayment: true,
        };
      }
    }

    // Find or create chat room between student initiator and agent recipient for this property
    let chatRoom = await prisma.chatRoom.findFirst({
      where: {
        studentId: user.id,
        agentId: recipientUserId,
        propertyId: propertyId,
      },
    });

    if (!chatRoom) {
      chatRoom = await prisma.chatRoom.create({
        data: {
          studentId: user.id,
          agentId: recipientUserId,
          propertyId: propertyId,
        },
      });
    }

    return { success: true, chatRoomId: chatRoom.id };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to initialize conversation." };
  }
}

export async function getChatRooms() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized." };
    }

    const chatRooms = await prisma.chatRoom.findMany({
      where: {
        OR: [
          { studentId: user.id },
          { agentId: user.id },
        ],
      },
      include: {
        property: true,
        student: {
          include: {
            studentProfile: true,
          },
        },
        agent: {
          include: {
            agentProfile: true,
            studentProfile: true,
          },
        },
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // Map chat rooms to include target user name and role helper
    const formattedRooms = chatRooms.map((room) => {
      const isInitiator = room.studentId === user.id;
      
      let targetName = "Campus Tent User";
      let targetRoleLabel = "User";
      let targetRole: "AGENT" | "STUDENT" = "STUDENT";
      let targetAvatarText = "U";
      let targetVerified = false;

      if (isInitiator) {
        // Recipient is room.agent
        if (room.agent.studentProfile) {
          const username = room.agent.studentProfile.username || room.agent.email.split("@")[0] || "student";
          targetName = room.agent.studentProfile.username 
            ? `@${room.agent.studentProfile.username}` 
            : (room.agent.studentProfile.fullName || "Student");
          targetRoleLabel = "Student Partner";
          targetRole = "STUDENT";
          targetAvatarText = (username.replace(/^@/, "")[0] || "S").toUpperCase();
          targetVerified = false;
        } else {
          const agentName = room.agent.agentProfile?.fullName || "Agent";
          targetName = agentName;
          targetRoleLabel = "Agent";
          targetRole = "AGENT";
          targetAvatarText = agentName
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .map((n) => n[0].toUpperCase())
            .slice(0, 2)
            .join("") || "A";
          targetVerified = room.agent.agentProfile?.isVerified || false;
        }
      } else {
        // Recipient is room.student
        const username = room.student.studentProfile?.username || room.student.email.split("@")[0] || "student";
        targetName = room.student.studentProfile?.username 
          ? `@${room.student.studentProfile.username}` 
          : (room.student.studentProfile?.fullName || "Student");
        targetRoleLabel = "Student";
        targetRole = "STUDENT";
        targetAvatarText = (username.replace(/^@/, "")[0] || "S").toUpperCase();
        targetVerified = false;
      }

      return {
        id: room.id,
        propertyId: room.property.id,
        propertyTitle: room.property.title,
        propertyImage: room.property.images?.[0] || "https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?ixlib=rb-4.0.3",
        targetName,
        targetRoleLabel,
        targetRole,
        targetAvatarText,
        targetVerified,
        lastMessage: room.messages?.[0]?.text || "No messages yet",
        lastMessageAt: room.messages?.[0]?.createdAt || room.createdAt,
      };
    });

    return { success: true, chatRooms: formattedRooms, currentUserId: user.id };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to fetch conversations." };
  }
}

export async function getChatMessages(chatRoomId: string) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized." };
    }

    const chatRoom = await prisma.chatRoom.findUnique({
      where: { id: chatRoomId },
    });

    if (!chatRoom) {
      return { success: false, error: "Conversation not found." };
    }

    if (chatRoom.studentId !== user.id && chatRoom.agentId !== user.id) {
      return { success: false, error: "Unauthorized access to this conversation." };
    }

    // Mark messages sent by others in this room as read
    await prisma.message.updateMany({
      where: {
        chatRoomId,
        senderId: { not: user.id },
        isRead: false,
      },
      data: { isRead: true },
    });

    const messages = await prisma.message.findMany({
      where: { chatRoomId },
      orderBy: { createdAt: "asc" },
    });

    return { success: true, messages, currentUserId: user.id };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to fetch messages." };
  }
}

export async function sendChatMessage(chatRoomId: string, text: string) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized." };
    }

    if (!text || text.trim() === "") {
      return { success: false, error: "Message cannot be empty." };
    }

    const chatRoom = await prisma.chatRoom.findUnique({
      where: { id: chatRoomId },
      include: {
        property: true,
      },
    });

    if (!chatRoom) {
      return { success: false, error: "Conversation not found." };
    }

    if (chatRoom.studentId !== user.id && chatRoom.agentId !== user.id) {
      return { success: false, error: "Unauthorized to send messages in this conversation." };
    }

    const isFirstMessage = (await prisma.message.count({
      where: { chatRoomId }
    })) === 0;

    const message = await prisma.message.create({
      data: {
        chatRoomId,
        senderId: user.id,
        text: text.trim(),
      },
    });

    const recipientId = chatRoom.studentId === user.id ? chatRoom.agentId : chatRoom.studentId;
    after(() => sendUserPush(recipientId, "chat", {
      title: "New Campus Tent reply",
      body: "Open Campus Tent to read your message.",
      url: `/chat?roomId=${encodeURIComponent(chatRoomId)}`,
      tag: `chat-${chatRoomId}`,
    }).catch(() => console.warn("Chat reply push failed")));

    // Trigger Pusher real-time broadcast on private conversation channel
    await triggerPusherEvent(`private-chat-${chatRoomId}`, "new-message", {
      id: message.id,
      chatRoomId: message.chatRoomId,
      senderId: message.senderId,
      text: message.text,
      createdAt: message.createdAt.toISOString(),
    });

    // If first message in a roommate matching conversation, notify the recipient via email
    if (isFirstMessage) {
      (async () => {
        try {
          if (chatRoom.property.isRoommateOption) {
            const recipientUser = await prisma.user.findUnique({
              where: { id: recipientId },
              include: { studentProfile: true }
            });

            if (recipientUser) {
              const senderName = escapeHtml(user.studentProfile?.fullName || user.email);
              const recipientName = escapeHtml(recipientUser.studentProfile?.fullName || "Student");
              const listingTitle = escapeHtml(chatRoom.property.title);
              const safeText = escapeHtml(text);
              const rawPhone = user.phone || (user as any).studentProfile?.phone || "";
              const senderPhone = rawPhone ? escapeHtml(rawPhone) : "";
              const phoneDigits = rawPhone ? rawPhone.replace(/\D/g, "") : "";
              const cleanPhone = phoneDigits.startsWith("0") ? `234${phoneDigits.slice(1)}` : phoneDigits;

              await sendEmail({
                to: recipientUser.email,
                subject: `New Roommate Inquiry on Campus Tent!`,
                html: `
                  <div style="font-family: 'Poppins', sans-serif; max-width: 600px; margin: 0 auto; padding: 25px; border: 1px solid #eaeaea; border-radius: 16px;">
                    <h2 style="color: rgb(2, 53, 28); font-weight: 700;">New Roommate Interest!</h2>
                    <p>Hello ${recipientName},</p>
                    <p><strong>${senderName}</strong> has sent you a message regarding your roommate listing: <strong>"${listingTitle}"</strong> on Campus Tent.</p>
                    
                    <div style="background-color: #f9f9f9; padding: 15px; border-left: 4px solid rgb(2, 53, 28); border-radius: 4px; margin: 20px 0; font-style: italic;">
                       "${safeText}"
                    </div>

                    ${senderPhone ? `
                    <div style="background-color: #f8fafc; padding: 12px 16px; border-radius: 8px; margin: 15px 0; border: 1px solid #e2e8f0;">
                      <p style="margin: 0; font-size: 0.95rem;">
                        <strong>Phone / WhatsApp:</strong> 
                        <a href="tel:${senderPhone}" style="color: rgb(2, 53, 28); font-weight: 600; text-decoration: none;">${senderPhone}</a>
                        ${cleanPhone ? `&nbsp;(<a href="https://wa.me/${cleanPhone}" style="color: #128C7E; font-weight: 600; text-decoration: underline;" target="_blank">Chat on WhatsApp</a>)` : ""}
                      </p>
                    </div>
                    ` : ""}
                    
                    <p>Please log in to your dashboard to reply and coordinate details:</p>
                    <div style="text-align: center; margin: 25px 0;">
                      <a href="${process.env.NEXT_PUBLIC_APP_URL || 'https://campustent.com'}/chat?roomId=${encodeURIComponent(chatRoomId)}" style="background-color: rgb(2, 53, 28); color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; display: inline-block;">
                        Open Chat Room
                      </a>
                    </div>
                    <p style="color: #666; font-size: 0.85rem;">Best regards,<br/>The Campus Tent Team</p>
                  </div>
                `,
                allowPhoneNumbers: true,
                isInspectionMessage: true,
              });
            }
          }
        } catch (emailErr) {
          console.error("Failed to send roommate notification email:", emailErr);
        }
      })();
    }

    return { success: true, message };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to send message." };
  }
}

export async function getUnreadMessagesCount() {
  try {
    const user = await getCurrentUser();
    if (!user) return { success: true, count: 0 };

    const count = await prisma.message.count({
      where: {
        chatRoom: {
          OR: [
            { studentId: user.id },
            { agentId: user.id },
          ],
        },
        senderId: { not: user.id },
        isRead: false,
      },
    });

    return { success: true, count };
  } catch {
    return { success: false, count: 0 };
  }
}

export async function getOrCreateRoommateChatRoom(recipientUserId: string) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Please log in to contact potential roommates." };
    }

    if (recipientUserId === user.id) {
      return { success: false, error: "You cannot message yourself." };
    }

    // 1. Locate a roommate hostel listing published by the recipient
    let property = await prisma.property.findFirst({
      where: {
        student: { userId: recipientUserId },
        isRoommateOption: true,
      },
    });

    // 2. If the recipient has no listing, check if the initiator has a roommate listing
    if (!property) {
      property = await prisma.property.findFirst({
        where: {
          student: { userId: user.id },
          isRoommateOption: true,
        },
      });
    }

    // 3. If neither has a listing, link the chat to a fallback system property
    if (!property) {
      property = await prisma.property.findFirst({
        where: { title: "General Roommate Match" },
      });

      if (!property) {
        property = await prisma.property.create({
          data: {
            title: "General Roommate Match",
            hostelType: "Shared Hostel Room",
            price: 0,
            location: "Campus Tent Community",
            distance: "Flexible Proximity",
            description: "A placeholder listing for student-to-student roommate matching chat rooms.",
            amenities: ["Roommate Search"],
            images: ["https://images.unsplash.com/photo-1522708323590-d24dbb6b0267"],
            isAvailable: true,
            isVerified: true,
          },
        });
      }
    }

    // Find or create ChatRoom
    let chatRoom = await prisma.chatRoom.findFirst({
      where: {
        studentId: user.id,
        agentId: recipientUserId,
        propertyId: property.id,
      },
    });

    if (!chatRoom) {
      // Try reverse search
      chatRoom = await prisma.chatRoom.findFirst({
        where: {
          studentId: recipientUserId,
          agentId: user.id,
          propertyId: property.id,
        },
      });
    }

    if (!chatRoom) {
      chatRoom = await prisma.chatRoom.create({
        data: {
          studentId: user.id,
          agentId: recipientUserId,
          propertyId: property.id,
        },
      });
    }

    return { success: true, chatRoomId: chatRoom.id };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to initialize roommate conversation." };
  }
}
