/** 11-character YouTube ID from a link (watch, youtu.be, shorts, live, embed) or a bare ID, or null. */
export function youtubeId(v: string): string | null {
  const m = v.trim().match(/(?:youtu\.be\/|v=|\/embed\/|\/shorts\/|\/live\/)([\w-]{11})/) ?? v.trim().match(/^([\w-]{11})$/);
  return m ? m[1] : null;
}
