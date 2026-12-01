// ads.txt: tells ad buyers which sellers may sell ads on goupcanyon.com. Lists Google only once
// data/google.json has an AdSense publisher ID (f08c47fec0942fa0 is Google's fixed certification ID).
import { publisherId } from '../lib/google';

export function GET() {
  const body = publisherId
    ? `google.com, ${publisherId}, DIRECT, f08c47fec0942fa0\n`
    : '# UpCanyon does not sell ads yet.\n';
  return new Response(body, { headers: { 'Content-Type': 'text/plain' } });
}
