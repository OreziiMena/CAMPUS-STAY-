export type PushPreferences = {
  chat: boolean;
  property: boolean;
  marketplace: boolean;
};

export type PushDevice = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export const pushBroadcastDestinations = [
  { value: "/marketplace", label: "Marketplace" },
  { value: "/", label: "Explore" },
  { value: "/roommates", label: "Roommates" },
  { value: "/tenant-guide", label: "Tenant guide" },
] as const;

export type PushBroadcastDraft = {
  title: string;
  body: string;
  url: string;
};

export type PushBroadcastProgress = PushBroadcastDraft & {
  id: string;
  status: "sending" | "complete";
  accepted: number;
  failed: number;
};
