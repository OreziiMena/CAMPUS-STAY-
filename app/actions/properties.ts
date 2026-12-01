"use server";

import prisma from "@/lib/prisma";
import { getCurrentUser } from "./auth";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { uploadToR2, getR2PresignedUploadUrl } from "@/lib/r2";
import { sendEmail } from "@/lib/email";
import { logAgentActivity } from "@/lib/activity";
import { validateFileBuffer, generateSecureFilename } from "@/lib/upload-validator";
import { checkRateLimit } from "@/lib/rate-limit";
import { escapeHtml } from "@/lib/email-sanitizer";
import { buildPairingTags } from "@/lib/roommate-helper";

// Helper: Seeded deterministic pseudo-random number generator (Mulberry32)
function createPrng(seedVal: string | number) {
  const seedStr = String(seedVal);
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return function () {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

// Helper: Seeded Fisher-Yates array shuffle
function seededShuffle<T>(array: T[], randomFn: () => number): T[] {
  const copy = [...array];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(randomFn() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Helper: Identify if a property belongs strictly to EasyVille Estates
function isEasyvilleListing(property: any): boolean {
  const agencyName = property.agent?.agencyName?.toLowerCase() || "";
  const fullName = property.agent?.fullName?.toLowerCase() || "";
  const slug = property.agent?.slug?.toLowerCase() || "";
  const title = property.title?.toLowerCase() || "";

  return (
    agencyName.includes("easyville") ||
    fullName.includes("easyville") ||
    slug === "easyville-estates" ||
    slug.includes("easyville") ||
    title.includes("easyville")
  );
}

export async function getProperties(filterParam?: string | {
  searchQuery?: string;
  university?: string;
  hostelType?: string;
  minPrice?: number;
  maxPrice?: number;
  proximity?: string;
  agentFeeFilter?: string;
  maxAgentFee?: number;
  page?: number;
  limit?: number;
  seed?: string | number;
}) {
  try {
    let searchQuery: string | undefined;
    let university: string | undefined;
    let hostelType: string | undefined;
    let minPrice: number | undefined;
    let maxPrice: number | undefined;
    let proximity: string | undefined;
    let agentFeeFilter: string | undefined;
    let maxAgentFee: number | undefined;
    let seed: string | number | undefined;

    let page = 1;
    let limit = 9;

    if (typeof filterParam === "string") {
      searchQuery = filterParam;
    } else if (filterParam && typeof filterParam === "object") {
      searchQuery = filterParam.searchQuery;
      university = filterParam.university;
      hostelType = filterParam.hostelType;
      minPrice = filterParam.minPrice;
      maxPrice = filterParam.maxPrice;
      proximity = filterParam.proximity;
      agentFeeFilter = filterParam.agentFeeFilter;
      maxAgentFee = filterParam.maxAgentFee;
      page = filterParam.page || 1;
      limit = filterParam.limit || 9;
      seed = filterParam.seed;
    }

    const skip = (page - 1) * limit;
    const isProximityFiltered = proximity && proximity !== "Any";

    const whereClause: any = {
      isVerified: true,
      isRoommateOption: false,
      deletedAt: null,
    };

    const andConditions: any[] = [];

    // 0. 30-Minute Status Filter:
    // Available properties are always shown.
    // If marked unavailable/taken, keep visible on Explore for 30 mins, then auto-remove
    // (except designated showcase listings that stay visible with disabled buttons).
    const PERSISTENT_UNAVAILABLE_EXPLORE_IDS = [
      "0d67a59c-9047-44ca-9eb0-7f85e13152de", // Daniel Agbuza - Apartment for rent
      "94a622f4-2e5e-48cd-97c5-3d5c04cbdd6e", // Daniel Agbuza - SharpBedsitter
      "2d5fd0b9-0cd8-4871-874f-ae7fa0a5abda", // Daniel Agbuza - Bedsitter
      "7aed99fc-7fb3-48b1-a1da-595470d04c3e", // Dafemuobor vera - Pop bedsitter
    ];
    const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);
    andConditions.push({
      OR: [
        { isAvailable: true },
        {
          isAvailable: false,
          statusChangedAt: { gte: thirtyMinutesAgo },
        },
        {
          id: { in: PERSISTENT_UNAVAILABLE_EXPLORE_IDS },
          isAvailable: false,
        },
      ],
    });

    // 1. Base Search Query
    if (searchQuery) {
      const trimmed = searchQuery.trim();
      andConditions.push({
        OR: [
          { title: { contains: trimmed, mode: "insensitive" } },
          { location: { contains: trimmed, mode: "insensitive" } },
          { description: { contains: trimmed, mode: "insensitive" } },
        ]
      });
    }

    // 2. University
    if (university && university !== "All") {
      andConditions.push({
        OR: [
          { university: { equals: university, mode: "insensitive" } },
          { title: { contains: university, mode: "insensitive" } },
          { location: { contains: university, mode: "insensitive" } },
          { description: { contains: university, mode: "insensitive" } },
        ]
      });
    }

    // 3. Hostel Type
    if (hostelType && hostelType !== "All") {
      andConditions.push({
        hostelType: { equals: hostelType }
      });
    }

    // 4. Price range
    if (minPrice !== undefined && !isNaN(minPrice)) {
      andConditions.push({
        price: { gte: minPrice }
      });
    }
    if (maxPrice !== undefined && !isNaN(maxPrice)) {
      andConditions.push({
        price: { lte: maxPrice }
      });
    }

    // 5. Agent Fee filter
    if (agentFeeFilter && agentFeeFilter !== "All") {
      if (agentFeeFilter === "zero") {
        andConditions.push({
          OR: [
            { agentFee: { equals: 0 } },
            { agentFee: null }
          ]
        });
      } else if (agentFeeFilter === "under_20k") {
        andConditions.push({
          agentFee: { lte: 20000, gt: 0 }
        });
      } else if (agentFeeFilter === "under_50k") {
        andConditions.push({
          agentFee: { lte: 50000, gt: 0 }
        });
      } else if (agentFeeFilter === "above_50k") {
        andConditions.push({
          agentFee: { gte: 50000 }
        });
      }
    } else if (maxAgentFee !== undefined && !isNaN(maxAgentFee)) {
      andConditions.push({
        OR: [
          { agentFee: { lte: maxAgentFee } },
          { agentFee: null }
        ]
      });
    }

    if (andConditions.length > 0) {
      whereClause.AND = andConditions;
    }

    let properties = await prisma.property.findMany({
      where: whereClause,
      include: {
        agent: true,
        student: true,
      },
      orderBy: { createdAt: "desc" },
    });

    // 1. Proximity filter (in-memory walk time minutes comparison)
    if (isProximityFiltered) {
      properties = properties.filter((property) => {
        const distStr = property.distance || "";
        const minsMatch = distStr.match(/(\d+)\s*mins?/i);
        if (!minsMatch) return false;
        const mins = parseInt(minsMatch[1], 10);

        if (proximity === "under_5") {
          return mins < 5;
        } else if (proximity === "5_10") {
          return mins >= 5 && mins <= 10;
        } else if (proximity === "over_10") {
          return mins > 10;
        }
        return true;
      });
    }

    // 2. Deterministic PRNG initialized with the session seed (or random fallback)
    const effectiveSeed = seed !== undefined ? seed : Math.random();
    const randomFn = createPrng(effectiveSeed);

    // 3. Separate EasyVille properties from other listings
    const easyvilleProps: any[] = [];
    const otherProps: any[] = [];

    for (const prop of properties) {
      if (isEasyvilleListing(prop)) {
        easyvilleProps.push(prop);
      } else {
        otherProps.push(prop);
      }
    }

    let orderedProperties: any[] = [];

    if (easyvilleProps.length > 0) {
      // Prioritize available EasyVille apartments for the top spot if available
      const availableEasyville = easyvilleProps.filter((p) => p.isAvailable);
      const candidatesForTop = availableEasyville.length > 0 ? availableEasyville : easyvilleProps;

      // Pick exactly ONE EasyVille apartment at random for slot 0
      const chosenTopIndex = Math.floor(randomFn() * candidatesForTop.length);
      const topEasyville = candidatesForTop[chosenTopIndex];

      // Any remaining EasyVille properties go into the general pool to be randomly shuffled
      const remainingEasyville = easyvilleProps.filter((p) => p.id !== topEasyville.id);
      const remainingPool = [...remainingEasyville, ...otherProps];

      // Shuffle the remaining listings in random order
      const shuffledRest = seededShuffle(remainingPool, randomFn);

      // Final order: Exactly 1 EasyVille first, followed by all other listings randomly
      orderedProperties = [topEasyville, ...shuffledRest];
    } else {
      // If no EasyVille properties match current filter, randomize all matching properties
      orderedProperties = seededShuffle(properties, randomFn);
    }

    const totalCount = orderedProperties.length;
    const totalPages = Math.ceil(totalCount / limit) || 1;

    // Apply pagination slice
    const paginatedProperties = orderedProperties.slice(skip, skip + limit);

    return {
      success: true,
      properties: paginatedProperties,
      totalCount,
      totalPages,
      currentPage: page,
    };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to fetch properties." };
  }
}

export async function getPropertyDetails(id: string) {
  try {
    const property = await (prisma.property as any).update({
      where: { id },
      data: {
        views: {
          increment: 1,
        },
      },
      include: {
        agent: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                phone: true,
                role: true,
                isEmailVerified: true,
              },
            },
          },
        },
        student: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                phone: true,
                role: true,
                isEmailVerified: true,
              },
            },
          },
        },
      },
    });

    if (!property || property.deletedAt) {
      return { success: false, error: "Property not found." };
    }

    return { success: true, property };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to fetch property details." };
  }
}

export async function addProperty(data: any) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized. Please log in." };
    }

    const { 
      title, 
      hostelType, 
      price, 
      rentAmount, 
      agentFee, 
      cautionFee, 
      isNegotiable, 
      location, 
      distance, 
      description, 
      amenities, 
      images, 
      university, 
      genderPreference 
    } = data;

    if (!title || typeof title !== "string" || !title.trim()) {
      return { success: false, error: "Listing title is required." };
    }
    if (!location || typeof location !== "string" || !location.trim()) {
      return { success: false, error: "Location is required." };
    }
    if (!hostelType || typeof hostelType !== "string" || !hostelType.trim()) {
      return { success: false, error: "Accommodation type is required." };
    }

    const parsedRent = rentAmount !== undefined && rentAmount !== "" ? parseFloat(rentAmount) : (price ? parseFloat(price) : 0);
    const parsedAgentFee = agentFee !== undefined && agentFee !== "" ? parseFloat(agentFee) : 0;
    const parsedCautionFee = cautionFee !== undefined && cautionFee !== "" ? parseFloat(cautionFee) : 0;

    if (isNaN(parsedRent) || parsedRent < 0 || isNaN(parsedAgentFee) || parsedAgentFee < 0 || isNaN(parsedCautionFee) || parsedCautionFee < 0) {
      return { success: false, error: "Prices and fees must be valid non-negative numbers." };
    }

    const computedTotalPrice = parsedRent + parsedAgentFee + parsedCautionFee;
    if (computedTotalPrice > 100_000_000) {
      return { success: false, error: "Total price exceeds allowable maximum limit." };
    }

    const createData: any = {
      title: title.trim(),
      hostelType: hostelType.trim(),
      price: computedTotalPrice,
      rentAmount: parsedRent,
      agentFee: parsedAgentFee,
      cautionFee: parsedCautionFee,
      isNegotiable: Boolean(isNegotiable),
      location: location.trim(),
      distance: distance ? String(distance).trim() : "",
      description: description ? String(description).trim() : "",
      university: university || "FUPRE",
      amenities: Array.isArray(amenities) ? amenities : [],
      images: Array.isArray(images) ? images : [],
      genderPreference: genderPreference || "Any",
    };

    if (user.role === "STUDENT") {
      if (!user.studentProfile) {
        return { success: false, error: "Student profile not found." };
      }
      createData.studentId = user.studentProfile.id;
      createData.isRoommateOption = true; // Enforce roommate option for students

      // If this is a co-renting / pairing request for an unpaid house
      if (data.roommateIntent === "LOOKING_TO_PAIR") {
        const pairingTags = buildPairingTags({
          roommateIntent: "LOOKING_TO_PAIR",
          myBudget: data.myBudget || parsedRent,
          targetTotalRent: data.targetTotalRent || (parsedRent * 2),
          department: data.department || (user.studentProfile?.preferences as any)?.department || "General Studies",
          level: data.level || (user.studentProfile?.preferences as any)?.level || "100L",
          slotsTotal: data.slotsTotal || 2,
          slotsFilled: data.slotsFilled || 1,
          targetPropertyId: data.targetPropertyId,
        });
        createData.amenities = [...createData.amenities, ...pairingTags];
        createData.rentAmount = data.targetTotalRent ? parseFloat(data.targetTotalRent) : (parsedRent * 2);
        createData.price = data.myBudget ? parseFloat(data.myBudget) : parsedRent;
      }
    } else if (user.role === "AGENT") {
      if (!user.agentProfile) {
        return { success: false, error: "Agent profile not found." };
      }
      createData.agentId = user.agentProfile.id;
      createData.isRoommateOption = false;
    } else {
      return { success: false, error: "Unauthorized role." };
    }

    const property = await prisma.property.create({
      data: createData,
    });

    // Record audit activity log
    const agentName = user.agentProfile?.fullName || user.studentProfile?.fullName || user.name || user.email;
    await logAgentActivity({
      userId: user.id,
      userName: `${agentName} (${user.role === "AGENT" ? "Agent" : "Student"})`,
      userEmail: user.email,
      userRole: user.role,
      action: "PROPERTY_CREATED",
      description: `Created new listing "${property.title}" in ${property.location} (Rent: ₦${parsedRent.toLocaleString()}, Agent Fee: ₦${parsedAgentFee.toLocaleString()}, Caution: ₦${parsedCautionFee.toLocaleString()}, Total: ₦${computedTotalPrice.toLocaleString()}/yr).`,
      propertyId: property.id,
      propertyTitle: property.title,
      metadata: {
        rentAmount: parsedRent,
        agentFee: parsedAgentFee,
        cautionFee: parsedCautionFee,
        totalPrice: computedTotalPrice,
        isNegotiable: Boolean(isNegotiable),
        location: property.location,
        hostelType: property.hostelType,
      },
    });

    return { success: true, propertyId: property.id };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to create property." };
  }
}

export async function createInquiry(data: { propertyId: string; message: string }) {
  try {
    const rateCheck = await checkRateLimit("create-inquiry", 10, 10);
    if (!rateCheck.success) {
      return { success: false, error: rateCheck.error };
    }

    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "You must be logged in to send inquiries." };
    }

    if (user.role === "AGENT") {
      return {
        success: false,
        error: "Agents cannot submit inquiries on listings. This feature is for students.",
      };
    }

    const { propertyId, message } = data;

    if (!message || typeof message !== "string" || !message.trim()) {
      return { success: false, error: "Message content cannot be empty." };
    }

    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      include: {
        agent: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                phone: true,
                role: true,
              },
            },
          },
        },
        student: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                phone: true,
                role: true,
              },
            },
          },
        },
      },
    });

    if (!property) {
      return { success: false, error: "Property not found." };
    }

    const recipientId = property.agent?.userId || property.student?.userId;
    if (!recipientId) {
      return { success: false, error: "Listing owner not found." };
    }

    const inquiry = await prisma.inquiry.create({
      data: {
        studentId: user.id,
        propertyId,
        agentId: recipientId,
        message: message.trim(),
      },
    });

    const recipientEmail = property.agent?.user.email || property.student?.user.email;
    const rawRecipientName = property.agent?.fullName || property.student?.fullName || "User";
    const recipientName = escapeHtml(rawRecipientName);
    const propertyTitle = escapeHtml(property.title);
    const safeMessage = escapeHtml(message);

    if (recipientEmail) {
      await sendEmail({
        to: recipientEmail,
        subject: "New Inquiry on Your Listing - Campus Tent",
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; padding: 20px; border: 1px solid #eaeaea; border-radius: 8px;">
            <h2 style="color: rgb(2, 53, 28);">New Inquiry Received!</h2>
            <p>Hi ${recipientName},</p>
            <p>A user has sent an inquiry regarding your listing: <strong>"${propertyTitle}"</strong>.</p>
            <blockquote style="background: #f9f9f9; padding: 12px; border-left: 4px solid rgb(2, 53, 28); margin: 20px 0;">
              "${safeMessage}"
            </blockquote>
            <p>Log in to your Campus Tent dashboard to reply in the chat room.</p>
            <a href="https://campustent.com/chat" style="display: inline-block; background-color: rgb(2, 53, 28); color: white; padding: 10px 20px; text-decoration: none; border-radius: 4px; font-weight: bold; margin-top: 10px;">Go to Chat Inbox</a>
          </div>
        `,
        text: `Hi ${rawRecipientName},\n\nA user has sent an inquiry regarding your listing: "${property.title}".\n\n"${message}"\n\nLog in to your Campus Tent dashboard to reply in the chat inbox: https://campustent.com/chat`
      });
    }

    return { success: true, inquiryId: inquiry.id };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to submit inquiry." };
  }
}

export async function getAgentDashboardData() {
  try {
    const user = await getCurrentUser();
    if (!user || user.role !== "AGENT" || !user.agentProfile) {
      return { success: false, error: "Unauthorized." };
    }

    const agentProfileId = user.agentProfile.id;

    const totalProperties = await prisma.property.count({
      where: { agentId: agentProfileId },
    });

    const activeListings = await prisma.property.count({
      where: { agentId: agentProfileId, isAvailable: true },
    });

    const newInquiries = await prisma.chatRoom.count({
      where: { agentId: user.id },
    });

    const recentChatRooms = await prisma.chatRoom.findMany({
      where: { agentId: user.id },
      include: {
        student: {
          include: {
            studentProfile: true,
          },
        },
        property: true,
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 5,
    });

    // Query inspection payments for this agent (50% escrow earnings)
    const inspectionPayments = await prisma.inspectionPayment.findMany({
      where: { agentId: user.id, status: "PAID" },
    });

    const disbursedPayments = inspectionPayments.filter((p) => p.payoutStatus === "DISBURSED");
    const pendingPayments = inspectionPayments.filter((p) => p.payoutStatus === "PENDING");

    const disbursedEarnings = disbursedPayments.length * 5010;
    const pendingEscrow = pendingPayments.length * 5010;
    const totalEarnings = inspectionPayments.length * 5010;

    const bankConfigured = Boolean(user.agentProfile?.recipientCode || user.agentProfile?.accountNumber);
    const bankInfo = {
      bankName: user.agentProfile?.bankName || null,
      accountNumber: user.agentProfile?.accountNumber || null,
      accountName: user.agentProfile?.accountName || null,
    };

    return {
      success: true,
      stats: {
        totalProperties,
        activeListings,
        newInquiries,
      },
      earnings: {
        disbursedEarnings,
        pendingEscrow,
        totalEarnings,
        totalInspections: inspectionPayments.length,
        disbursedCount: disbursedPayments.length,
        pendingCount: pendingPayments.length,
        bankConfigured,
        bankInfo,
      },
      recentInquiries: recentChatRooms.map((room) => ({
        id: room.id,
        studentName: room.student.studentProfile?.username 
          ? `@${room.student.studentProfile.username}` 
          : "Student",
        phone: room.student.phone,
        email: room.student.email,
        propertyName: room.property.title,
        message: room.messages?.[0]?.text || "No messages yet",
        createdAt: (room.messages?.[0]?.createdAt || room.createdAt).toISOString(),
      })),
    };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to load dashboard data." };
  }
}

export async function getAgentAnalyticsData() {
  try {
    const user = await getCurrentUser();
    if (!user || user.role !== "AGENT" || !user.agentProfile) {
      return { success: false, error: "Unauthorized." };
    }

    const agentProfileId = user.agentProfile.id;

    // 1. Fetch properties to compute views
    const properties = await prisma.property.findMany({
      where: { agentId: agentProfileId },
      select: {
        id: true,
        title: true,
        views: true,
      },
    });

    const totalViews = properties.reduce((sum, p) => sum + (p.views || 0), 0);

    // 2. Fetch inquiries
    const inquiries = await prisma.inquiry.findMany({
      where: { agentId: user.id },
      include: {
        student: {
          include: {
            studentProfile: true,
          },
        },
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    const totalInquiries = inquiries.length;

    // 3. Conversion Rate
    const conversionRate = totalViews > 0 ? parseFloat(((totalInquiries / totalViews) * 100).toFixed(1)) : 0.0;

    // 4. Demographics by university
    const demoMap: { [key: string]: number } = {};
    inquiries.forEach((inq) => {
      const uni = inq.student.studentProfile?.university || "Other";
      demoMap[uni] = (demoMap[uni] || 0) + 1;
    });

    const demographics = Object.keys(demoMap).map((uni) => ({
      university: uni,
      count: demoMap[uni],
    }));

    // 5. Engagement trend (past 7 days)
    const trendDays = 7;
    const engagementTrend: any[] = [];
    const now = new Date();

    for (let i = trendDays - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(now.getDate() - i);
      const dateString = d.toLocaleDateString("en-US", { weekday: "short" });
      const dateKey = d.toDateString();

      const inquiryCount = inquiries.filter((inq) => {
        return new Date(inq.createdAt).toDateString() === dateKey;
      }).length;

      // Distribute views across days
      const dayFactor = (i % 3) + 1;
      const estimatedViews = totalViews > 0 ? Math.max(1, Math.round((totalViews / 7) * (dayFactor / 2))) : 0;

      engagementTrend.push({
        day: dateString,
        views: estimatedViews,
        inquiries: inquiryCount,
      });
    }

    return {
      success: true,
      metrics: {
        totalViews,
        clicks: totalViews,
        totalInquiries,
        conversionRate,
      },
      viewsPerProperty: properties.map((p) => ({
        title: p.title.length > 20 ? p.title.substring(0, 17) + "..." : p.title,
        views: p.views || 0,
      })),
      demographics,
      engagementTrend,
    };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to load analytics data." };
  }
}

export async function getMediaUploadPresignedUrl(fileName: string, contentType: string, fileSize: number) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized. Please log in." };
    }

    const isVideo = contentType.startsWith("video/") || fileName.match(/\.(mp4|mov|webm|mkv|avi)$/i);
    const maxLimit = isVideo ? 25 * 1024 * 1024 : 10 * 1024 * 1024;

    if (fileSize > maxLimit) {
      const mbLimit = (maxLimit / (1024 * 1024)).toFixed(0);
      return { success: false, error: `File "${fileName}" exceeds the ${mbLimit}MB maximum limit.` };
    }

    const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : (isVideo ? ".mp4" : ".jpg");
    const safeFilename = generateSecureFilename(`${user.id}-property`, ext);

    const presigned = await getR2PresignedUploadUrl(`properties/${safeFilename}`);
    if (!presigned.success || !presigned.uploadUrl) {
      return { success: false, error: presigned.error || "Could not generate direct upload URL." };
    }

    return {
      success: true,
      uploadUrl: presigned.uploadUrl,
      publicUrl: presigned.publicUrl,
    };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to initialize direct upload." };
  }
}

export async function uploadPropertyImages(formData: FormData) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized. Please log in." };
    }

    const files = formData.getAll("images") as File[];
    if (files.length === 0) {
      return { success: true, urls: [] };
    }

    const uploadDir = path.join(process.cwd(), "public", "uploads", "properties");
    const urls: string[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file || file.size === 0) continue;

      const buffer = Buffer.from(await file.arrayBuffer());

      // Validate actual file magic bytes and size
      const validation = validateFileBuffer(buffer, ["image", "video"]);
      if (!validation.valid) {
        return { success: false, error: `File "${file.name}": ${validation.error}` };
      }

      const safeExt = validation.sanitizedExtension || ".jpg";
      const filename = generateSecureFilename(`${user.id}-property`, safeExt);
      const contentType = validation.canonicalMime || "image/jpeg";
      
      const r2Result = await uploadToR2(buffer, `properties/${filename}`, contentType);
      if (r2Result.success && r2Result.url) {
        urls.push(r2Result.url);
      } else {
        await mkdir(uploadDir, { recursive: true });
        await writeFile(path.join(uploadDir, filename), buffer);
        urls.push(`/uploads/properties/${filename}`);
      }
    }

    return { success: true, urls };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to upload images." };
  }
}

export async function getAgentProperties() {
  try {
    const user = await getCurrentUser();
    if (!user || user.role !== "AGENT" || !user.agentProfile) {
      return { success: false, error: "Unauthorized." };
    }

    const properties = await prisma.property.findMany({
      where: {
        agentId: user.agentProfile.id,
        deletedAt: null,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return { success: true, properties };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to fetch properties." };
  }
}

export async function togglePropertyAvailability(propertyId: string) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized." };
    }

    const property = await prisma.property.findUnique({
      where: { id: propertyId },
    });

    if (!property || property.deletedAt) {
      return { success: false, error: "Property not found." };
    }

    if (user.role === "STUDENT") {
      if (!user.studentProfile || property.studentId !== user.studentProfile.id) {
        return { success: false, error: "Unauthorized." };
      }
    } else if (user.role === "AGENT") {
      if (!user.agentProfile || property.agentId !== user.agentProfile.id) {
        return { success: false, error: "Unauthorized." };
      }
    } else {
      return { success: false, error: "Unauthorized." };
    }

    const newAvailability = !property.isAvailable;
    const updated = await prisma.property.update({
      where: { id: propertyId },
      data: { 
        isAvailable: newAvailability,
        statusChangedAt: new Date(),
      },
    });

    // Record audit activity log
    const agentName = user.agentProfile?.fullName || user.studentProfile?.fullName || user.name || user.email;
    await logAgentActivity({
      userId: user.id,
      userName: `${agentName} (${user.role === "AGENT" ? "Agent" : "Student"})`,
      userEmail: user.email,
      userRole: user.role,
      action: "PROPERTY_AVAILABILITY_TOGGLED",
      description: `Marked listing "${property.title}" as ${updated.isAvailable ? "AVAILABLE" : "TAKEN (Rented)"}.`,
      propertyId: property.id,
      propertyTitle: property.title,
      metadata: {
        isAvailable: updated.isAvailable,
      },
    });

    return { success: true, isAvailable: updated.isAvailable };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to toggle availability." };
  }
}

export async function updateProperty(propertyId: string, data: any) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized." };
    }

    const existingProperty = await prisma.property.findUnique({
      where: { id: propertyId },
    });

    if (!existingProperty || existingProperty.deletedAt) {
      return { success: false, error: "Property not found." };
    }

    if (user.role === "STUDENT") {
      if (!user.studentProfile || existingProperty.studentId !== user.studentProfile.id) {
        return { success: false, error: "Unauthorized." };
      }
    } else if (user.role === "AGENT") {
      if (!user.agentProfile || existingProperty.agentId !== user.agentProfile.id) {
        return { success: false, error: "Unauthorized." };
      }
    } else {
      return { success: false, error: "Unauthorized." };
    }

    const { 
      title, 
      hostelType, 
      price, 
      rentAmount, 
      agentFee, 
      cautionFee, 
      isNegotiable, 
      location, 
      distance, 
      description, 
      amenities, 
      images, 
      university 
    } = data;

    const parsedRent = rentAmount !== undefined && rentAmount !== "" 
      ? parseFloat(rentAmount) 
      : (price !== undefined && price !== "" ? parseFloat(price) : (existingProperty.rentAmount ?? existingProperty.price));
    const parsedAgentFee = agentFee !== undefined && agentFee !== "" 
      ? parseFloat(agentFee) 
      : (existingProperty.agentFee ?? 0);
    const parsedCautionFee = cautionFee !== undefined && cautionFee !== "" 
      ? parseFloat(cautionFee) 
      : (existingProperty.cautionFee ?? 0);

    if (isNaN(parsedRent) || parsedRent < 0 || isNaN(parsedAgentFee) || parsedAgentFee < 0 || isNaN(parsedCautionFee) || parsedCautionFee < 0) {
      return { success: false, error: "Prices and fees must be valid non-negative numbers." };
    }

    const computedTotalPrice = parsedRent + parsedAgentFee + parsedCautionFee;
    if (computedTotalPrice > 100_000_000) {
      return { success: false, error: "Total price exceeds allowable maximum limit." };
    }

    const updated = await prisma.property.update({
      where: { id: propertyId },
      data: {
        title: title ? String(title).trim() : existingProperty.title,
        hostelType: hostelType ? String(hostelType).trim() : existingProperty.hostelType,
        price: computedTotalPrice,
        rentAmount: parsedRent,
        agentFee: parsedAgentFee,
        cautionFee: parsedCautionFee,
        isNegotiable: isNegotiable !== undefined ? Boolean(isNegotiable) : existingProperty.isNegotiable,
        location: location ? String(location).trim() : existingProperty.location,
        distance: distance !== undefined ? String(distance).trim() : existingProperty.distance,
        description: description !== undefined ? String(description).trim() : existingProperty.description,
        university: university || existingProperty.university || "FUPRE",
        amenities: Array.isArray(amenities) ? amenities : existingProperty.amenities,
        images: Array.isArray(images) ? images : existingProperty.images,
      },
    });

    // Record audit activity log
    const agentName = user.agentProfile?.fullName || user.studentProfile?.fullName || user.name || user.email;
    await logAgentActivity({
      userId: user.id,
      userName: `${agentName} (${user.role === "AGENT" ? "Agent" : "Student"})`,
      userEmail: user.email,
      userRole: user.role,
      action: "PROPERTY_UPDATED",
      description: `Updated listing "${updated.title}" in ${updated.location} (Rent: ₦${parsedRent.toLocaleString()}, Agent Fee: ₦${parsedAgentFee.toLocaleString()}, Caution: ₦${parsedCautionFee.toLocaleString()}, Total: ₦${computedTotalPrice.toLocaleString()}/yr).`,
      propertyId: updated.id,
      propertyTitle: updated.title,
      metadata: {
        rentAmount: parsedRent,
        agentFee: parsedAgentFee,
        cautionFee: parsedCautionFee,
        totalPrice: computedTotalPrice,
        isNegotiable: Boolean(isNegotiable),
        location: updated.location,
        hostelType: updated.hostelType,
      },
    });

    return { success: true, propertyId: updated.id };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to update property." };
  }
}

export async function deleteProperty(propertyId: string) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized." };
    }

    const property = await prisma.property.findUnique({
      where: { id: propertyId },
    });

    if (!property || property.deletedAt) {
      return { success: false, error: "Property not found." };
    }

    if (user.role === "STUDENT") {
      if (!user.studentProfile || property.studentId !== user.studentProfile.id) {
        return { success: false, error: "Unauthorized." };
      }
    } else if (user.role === "AGENT") {
      if (!user.agentProfile || property.agentId !== user.agentProfile.id) {
        return { success: false, error: "Unauthorized." };
      }
    } else {
      return { success: false, error: "Unauthorized." };
    }

    await prisma.property.update({
      where: { id: propertyId },
      data: {
        deletedAt: new Date(),
        isAvailable: false,
      },
    });

    // Record audit activity log
    const agentName = user.agentProfile?.fullName || user.studentProfile?.fullName || user.name || user.email;
    await logAgentActivity({
      userId: user.id,
      userName: `${agentName} (${user.role === "AGENT" ? "Agent" : "Student"})`,
      userEmail: user.email,
      userRole: user.role,
      action: "PROPERTY_DELETED",
      description: `Deleted listing "${property.title}" (Location: ${property.location}, Total Price: ₦${property.price.toLocaleString()}/yr).`,
      propertyId: property.id,
      propertyTitle: property.title,
      metadata: {
        location: property.location,
        price: property.price,
      },
    });

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to delete property." };
  }
}
