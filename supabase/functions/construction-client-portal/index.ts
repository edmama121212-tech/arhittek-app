// Custom 256-bit scoped bearer authentication is enforced by the gateway and SQL.
// Deploy this function with verify_jwt=false; the bearer is NOT a Supabase JWT.
import '../../../construction-finance.js';
import '../../../client-portal.js';
import '../../../client-portal-gateway.js';
import webpush from 'npm:web-push@3.6.7';
import { createOwnerPush } from './owner-push.mjs';
const runtime = globalThis as typeof globalThis & {
 ARHITTEKConstructionFinance: unknown;
 ARHITTEKClientPortal: {validateSnapshot: unknown};
 ARHITTEKClientGateway: {createHandler: (options: Record<string, unknown>) => (request: Request) => Promise<Response>};
 EdgeRuntime?: {waitUntil: (work: Promise<unknown>) => void};
};
const url = Deno.env.get('SUPABASE_URL') || '';
const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const modern = Deno.env.get('SUPABASE_SECRET_KEYS');
let secret = legacy;
if (!secret && modern) { try { secret = JSON.parse(modern).default; } catch { /* Fail closed at startup. */ } }
let ownerPush: ReturnType<typeof createOwnerPush> | undefined;
const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY');
const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY');
if (vapidPublicKey && vapidPrivateKey) {
 try {
  webpush.setVapidDetails('mailto:admin@arhittek.ru', vapidPublicKey, vapidPrivateKey);
  ownerPush = createOwnerPush({supabaseUrl:url, serviceKey:secret,
   deliver:(subscription, payload, options) => webpush.sendNotification(subscription,payload,options)});
 } catch { /* Keep the portal online. The queue can be delivered after configuration is restored. */ }
}
const handler = runtime.ARHITTEKClientGateway.createHandler({supabaseUrl: url, serviceKey: secret,
 finance: runtime.ARHITTEKConstructionFinance, validate: runtime.ARHITTEKClientPortal.validateSnapshot,
 onMessageSaved:(messageId: string) => {
  if (!ownerPush || !runtime.EdgeRuntime) return;
  runtime.EdgeRuntime.waitUntil(ownerPush.send(messageId).catch(() => {}));
 }
});
Deno.serve(request => new URL(request.url).pathname.endsWith('/construction-client-portal/push')
 ? ownerPush?.recover(request) ?? new Response(null,{status:503,headers:{'Cache-Control':'no-store'}})
 : handler(request));
