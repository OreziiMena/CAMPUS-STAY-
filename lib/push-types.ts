export type PushPreferences = {
  chat: boolean;
  property: boolean;
  marketplace: boolean;
};

export type PushDevice = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};
