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
      body: JSON.stringify({from:settings.from,to:[to],subject:'Open your Eppic Pawn Shop application',
        text:`You asked Eppic Pawn Shop for an application. Open this link within 30 minutes to carry on:\n\n${url}\n\nPlease don't send this link to anyone. Opening it does not mean we accept the item or the loan. If you didn't ask for this, you can ignore this email.`}),
    });
    if (!response.ok) throw new Error('Verification email delivery failed');
  };
}
