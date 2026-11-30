// Static endpoint: every UDOT camera for the cams page filter (built at deploy time).
import { allUdotCams } from '../lib/data';

export function GET() {
  return new Response(JSON.stringify(allUdotCams()), { headers: { 'Content-Type': 'application/json' } });
}
