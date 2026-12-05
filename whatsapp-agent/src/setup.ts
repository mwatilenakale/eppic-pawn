/**
 * `npm run setup` — writes the `.env` file by asking a handful of questions.
 *
 * This exists because the setup guide was asked for four times and was still
 * too complicated. Reading it, the genuinely hard parts were not conceptual:
 * they were copying opaque strings without a typo, generating secrets, and
 * getting `PUBLIC_BASE_URL` to match the provider's console
 * character-for-character — which, if it is wrong by a trailing slash, makes
 * every message fail a signature check and the agent look dead.
 *
 * None of that needed a human. So this asks only the things the owner knows,
 * validates each one as it is typed rather than at start-up, generates the
 * secrets itself, and prints the exact values to paste into the console.
 *
 * `WHATSAPP_VERIFY_TOKEN` is generated here, on the owner's own machine, and
 * never travels anywhere. That matters: it is the one secret in this setup
 * that exists purely so Meta and this server can recognise each other, so
 * nobody else — including whoever helped write this file — ever needs to see
 * it. `npm run setup -- --show` reads it back out of `.env` when Meta asks
 * for it again.
 *
 * It never overwrites an existing `.env` without being told to.
 */

import { createInterface } from 'node:readline/promises';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { normalizePhone } from './whatsapp/webhook.ts';

const ENV_PATH = resolve(import.meta.dirname, '..', '.env');

interface Question {
  key: string;
  ask: string;
  help: string;
  /** Returns the cleaned value, or an error message to show and ask again. */
  clean: (input: string) => { value: string } | { error: string };
}

const OWNER_PHONE: Question = {
  key: 'OWNER_PHONE',
  ask: 'Your own WhatsApp number',
  help: 'Where approval requests arrive. NOT the business number. Local format is fine — 081 123 4567.',
  clean: (input) => {
    const value = input.trim();
    return normalizePhone(value) ? { value } : { error: 'That does not look like a phone number.' };
  },
};

const PUBLIC_BASE_URL: Question = {
  key: 'PUBLIC_BASE_URL',
  ask: 'The public address of this server',
  help: 'Your deployed https:// address, or the line cloudflared/ngrok printed. No path, no trailing slash.',
  clean: (input) => {
    const value = input.trim().replace(/\/+$/, '');
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return { error: 'That is not a web address. It should start with https://' };
    }
    if (url.protocol !== 'https:') return { error: 'It must start with https:// — Meta and Twilio both refuse plain http.' };
    if (url.origin !== value) return { error: `Drop the path. Use just ${url.origin}` };
    return { value };
  },
};

const META_QUESTIONS: Question[] = [
  {
    key: 'WHATSAPP_PHONE_NUMBER_ID',
    ask: 'WhatsApp Phone number ID',
    help: 'Meta app → WhatsApp → API Setup. A long number UNDER the business number — not the number itself.',
    clean: (input) => {
      const value = input.replace(/\D/g, '');
      if (!/^\d{10,20}$/.test(value)) return { error: 'That should be 10–20 digits, from under the business number in API Setup.' };
      if (value.startsWith('264') || value.startsWith('0')) {
        return { error: 'That looks like a phone number. The Phone number ID is the long ID printed under it.' };
      }
      return { value };
    },
  },
  {
    key: 'WHATSAPP_TOKEN',
    ask: 'WhatsApp access token',
    help: 'Use a SYSTEM USER token (Business Settings → System users → Generate). The temporary one in API Setup dies in 24 hours.',
    clean: (input) => {
      const value = input.trim();
      if (value.length < 40) return { error: 'That is too short to be an access token. They are long — 100+ characters.' };
      if (/\s/.test(value)) return { error: 'That has a space in it. Copy the whole token with nothing either side.' };
      return { value };
    },
  },
  {
    key: 'WHATSAPP_APP_SECRET',
    ask: 'Meta App Secret',
    help: 'Meta app → Settings → Basic → App Secret (click Show). 32 letters and numbers.',
    clean: (input) => {
      const value = input.replace(/\s+/g, '');
      return /^[0-9a-f]{32}$/i.test(value)
        ? { value }
        : { error: 'That is not an App Secret. It is 32 letters and numbers, from Settings → Basic.' };
    },
  },
  OWNER_PHONE,
  PUBLIC_BASE_URL,
];

const TWILIO_QUESTIONS: Question[] = [
  {
    key: 'TWILIO_ACCOUNT_SID',
    ask: 'Twilio Account SID',
    help: 'Twilio Console home page, top left. Starts with AC, then 32 letters and numbers.',
    clean: (input) => {
      const value = input.replace(/\s+/g, '');
      return /^AC[0-9a-f]{32}$/i.test(value)
        ? { value }
        : { error: 'That is not an Account SID. It starts with AC and is 34 characters long.' };
    },
  },
  {
    key: 'TWILIO_AUTH_TOKEN',
    ask: 'Twilio Auth Token',
    help: 'Same page, under the SID — click to reveal it. 32 letters and numbers.',
    clean: (input) => {
      const value = input.replace(/\s+/g, '');
      return /^[0-9a-f]{32}$/i.test(value)
        ? { value }
        : { error: 'That is not an Auth Token. It is 32 letters and numbers, with no AC in front.' };
    },
  },
  {
    key: 'TWILIO_WHATSAPP_FROM',
    ask: 'The Twilio WhatsApp number',
    help: 'The sandbox number is +1 415 523 8886. Type it however you like; the whatsapp: prefix is added for you.',
    clean: (input) => {
      const digits = input.replace(/[^\d+]/g, '').replace(/^\+?/, '+');
      return /^\+[1-9]\d{7,14}$/.test(digits)
        ? { value: `whatsapp:${digits}` }
        : { error: 'That does not look like a phone number in international form, e.g. +14155238886.' };
    },
  },
  OWNER_PHONE,
  PUBLIC_BASE_URL,
];

/** Reads one value back out of `.env` without printing the rest of the file. */
function fromEnvFile(key: string): string | null {
  if (!existsSync(ENV_PATH)) return null;
  for (const line of readFileSync(ENV_PATH, 'utf8').split('\n')) {
    const match = new RegExp(`^${key}=(.*)$`).exec(line.trim());
    if (match) return match[1]!.trim() || null;
  }
  return null;
}

function showExisting(): void {
  const provider = fromEnvFile('MESSAGING_PROVIDER') ?? 'meta';
  const base = fromEnvFile('PUBLIC_BASE_URL');
  const verify = fromEnvFile('WHATSAPP_VERIFY_TOKEN');

  if (!base) {
    console.log('\nNo .env file here yet, or no PUBLIC_BASE_URL in it. Run `npm run setup` first.\n');
    return;
  }

  console.log('\nWhat to put in the provider console\n');
  if (provider === 'twilio') {
    console.log('  When a message comes in (POST):');
    console.log(`     ${base}/webhooks/twilio\n`);
  } else {
    console.log('  Callback URL:');
    console.log(`     ${base}/webhook\n`);
    console.log('  Verify token:');
    console.log(`     ${verify ?? '(not set — re-run `npm run setup`)'}\n`);
    console.log('  Then subscribe to the "messages" field. Nothing else is needed.\n');
  }
}

async function main(): Promise<void> {
  if (process.argv.includes('--show')) {
    showExisting();
    return;
  }

  const io = createInterface({ input: process.stdin, output: process.stdout });

  console.log('\nEppic Pawn Shop — WhatsApp setup\n');

  if (existsSync(ENV_PATH)) {
    console.log('There is already a .env file here.');
    console.log('(To just see your callback URL and verify token again: npm run setup -- --show)\n');
    const answer = (await io.question('Replace it? Your current settings would be lost. (yes/no) ')).trim().toLowerCase();
    if (answer !== 'yes' && answer !== 'y') {
      console.log('\nLeft alone. Nothing was changed.\n');
      io.close();
      return;
    }
    console.log('');
  }

  console.log('Which are you using?\n');
  console.log('  1. Meta WhatsApp Cloud API   (developers.facebook.com — your own number)');
  console.log('  2. Twilio                    (a middleman, has a quick sandbox)\n');

  let provider: 'meta' | 'twilio' | null = null;
  while (!provider) {
    const choice = (await io.question('  1 or 2 > ')).trim();
    if (choice === '1' || choice.toLowerCase() === 'meta') provider = 'meta';
    else if (choice === '2' || choice.toLowerCase() === 'twilio') provider = 'twilio';
    else console.log('  Type 1 or 2.');
  }

  const questions = provider === 'meta' ? META_QUESTIONS : TWILIO_QUESTIONS;
  console.log(`\n${questions.length} questions. Press Ctrl+C at any point and nothing is written.\n`);

  const answers = new Map<string, string>();
  for (const [index, question] of questions.entries()) {
    console.log(`${index + 1}. ${question.ask}`);
    console.log(`   ${question.help}`);
    for (;;) {
      const input = await io.question('   > ');
      const result = question.clean(input);
      if ('value' in result) {
        answers.set(question.key, result.value);
        break;
      }
      console.log(`   ${result.error}`);
    }
    console.log('');
  }

  const name = (await io.question('Your name, as the agent should refer to you internally [Lukas]: ')).trim() || 'Lukas';
  io.close();

  // Generated, never asked for. The media key decrypts every customer ID
  // photo the shop holds; the verify token exists only so Meta and this
  // server can recognise each other. Both are made here, on this machine, so
  // neither has to be sent to anybody — including whoever helped set this up.
  const mediaKey = randomBytes(32).toString('hex');
  const verifyToken = `eppic-${randomBytes(24).toString('base64url')}`;

  const providerLines = provider === 'meta'
    ? [
        'MESSAGING_PROVIDER=meta',
        `WHATSAPP_PHONE_NUMBER_ID=${answers.get('WHATSAPP_PHONE_NUMBER_ID')}`,
        `WHATSAPP_TOKEN=${answers.get('WHATSAPP_TOKEN')}`,
        `WHATSAPP_APP_SECRET=${answers.get('WHATSAPP_APP_SECRET')}`,
        '',
        '# Generated here. Paste the same value into Meta\'s webhook form.',
        `WHATSAPP_VERIFY_TOKEN=${verifyToken}`,
      ]
    : [
        'MESSAGING_PROVIDER=twilio',
        `TWILIO_ACCOUNT_SID=${answers.get('TWILIO_ACCOUNT_SID')}`,
        `TWILIO_AUTH_TOKEN=${answers.get('TWILIO_AUTH_TOKEN')}`,
        `TWILIO_WHATSAPP_FROM=${answers.get('TWILIO_WHATSAPP_FROM')}`,
        'TWILIO_CONTENT_SIDS={}',
      ];

  const env = [
    '# Written by `npm run setup`. Never commit this file — .gitignore covers it.',
    '',
    ...providerLines,
    '',
    `OWNER_PHONE=${answers.get('OWNER_PHONE')}`,
    `OWNER_NAME=${name}`,
    `PUBLIC_BASE_URL=${answers.get('PUBLIC_BASE_URL')}`,
    '',
    '# Encrypts customer ID photos and signatures. Generated once, here.',
    '# Keep a copy somewhere safe and private. If it is lost, those photos',
    '# cannot be read again; if it leaks, somebody has customers ID documents.',
    `EPPIC_MEDIA_KEY=${mediaKey}`,
    '',
    'EPPIC_DB_PATH=data/eppic.db',
    'EPPIC_MEDIA_DIR=data/media',
    'PORT=8080',
    '',
    '# Optional. Without it the agent asks you for the amount instead of',
    '# suggesting one; everything else works.',
    'OPENAI_API_KEY=',
    '',
  ].join('\n');

  mkdirSync(dirname(ENV_PATH), { recursive: true });
  writeFileSync(ENV_PATH, env, { mode: 0o600 });

  const base = answers.get('PUBLIC_BASE_URL')!;

  console.log(`\nWritten: ${ENV_PATH}\n`);
  console.log('─'.repeat(68));

  if (provider === 'meta') {
    console.log('\nPUT THESE TWO INTO META\n');
    console.log('In your Meta app → WhatsApp → Configuration → Edit webhook:\n');
    console.log('  Callback URL');
    console.log(`     ${base}/webhook\n`);
    console.log('  Verify token');
    console.log(`     ${verifyToken}\n`);
    console.log('Click Verify and save. Then, under Webhook fields, subscribe to');
    console.log('"messages". That one field is all the agent needs.\n');
    console.log('The server must already be running when you click Verify — Meta');
    console.log('calls that URL immediately and fails the save if nothing answers.\n');
  } else {
    console.log('\nPUT THIS INTO TWILIO\n');
    console.log('Sandbox settings, box labelled "When a message comes in", POST:\n');
    console.log(`     ${base}/webhooks/twilio\n`);
  }

  console.log('─'.repeat(68));
  console.log('\nThen:\n');
  console.log('   npm run link      makes your dashboard link');
  console.log('   npm start         starts the agent\n');
  console.log('To see the callback URL and verify token again:\n');
  console.log('   npm run setup -- --show\n');
  console.log('Keep a copy of EPPIC_MEDIA_KEY from the .env file somewhere safe.');
  console.log('It is the only copy, and it cannot be regenerated.\n');
}

await main();
