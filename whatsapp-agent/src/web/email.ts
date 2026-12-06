/** Email delivery is injected in tests. Never print verification links or keys.
 * API contract: https://resend.com/docs/api-reference/emails/send-email
 */
import type { Config } from '../config.ts';

export type VerificationMailer = (message: { to: string; url: string; requestId: string }) => Promise<void>;

export function verificationMailer(config: Config, send: typeof fetch = fetch): VerificationMailer | undefined {
  const settings = config.verificationEmail;
  if (!settings) return undefined;
  if (/[\r\n]/.test(settings.from)) throw new Error('Invalid application email sender');
  if (new URL(config.publicBaseUrl).protocol !== 'https:') throw new Error('Application email links require a public HTTPS origin');
  return async ({to,url,requestId}) => {
    const response = await send('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: {authorization:`Bearer ${settings.apiKey}`,'content-type':'application/json','idempotency-key':requestId},
      body: JSON.stringify({from:settings.from,to:[to],subject:'Open your private Eppic application',
        text:`You requested an Eppic item application. Open this one-time link within 30 minutes to verify your email and continue:\n\n${url}\n\nDo not forward this link. Verification does not approve a loan or verify item ownership. If you did not request this, ignore this email.`}),
    });
    if (!response.ok) throw new Error('Verification email delivery failed');
  };
}
