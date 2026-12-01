// Google AdSense + Search Console settings (data/google.json) and the on/off switch.
import google from '../../../data/google.json';

// The build's environment wins over .env files, read the same way everywhere (Vite's static
// import.meta.env replacement could disagree between pages).
export const adsEnabled = (process.env.PUBLIC_ADS_ENABLED ?? import.meta.env.PUBLIC_ADS_ENABLED) === 'true';
export const adsenseClient: string | null = (google.adsenseClient as string | null) || null;
/** Real Google ads load only with the switch on AND a publisher ID. */
export const adsLive = adsEnabled && !!adsenseClient;
export const nonPersonalizedOnly = google.nonPersonalizedOnly !== false;
export const searchConsoleVerification: string | null = (google.searchConsoleVerification as string | null) || null;
export type AdSlotName = keyof typeof google.adSlots;
export const adSlotId = (slot: string): string | null => ((google.adSlots as Record<string, string | null>)[slot]) || null;
/** pub-XXXX for ads.txt, from ca-pub-XXXX. */
export const publisherId = adsenseClient?.replace(/^ca-/, '') ?? null;
