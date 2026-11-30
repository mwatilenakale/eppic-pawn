/**
 * `npm run setup` — writes the `.env` file by asking four questions.
 *
 * This exists because the setup guide was asked for four times and was still
 * too complicated. Reading it, the genuinely hard parts were not conceptual:
 * they were copying four opaque strings without a typo, generating a 64-hex
 * key, and getting `PUBLIC_BASE_URL` to match the Twilio console
 * character-for-character — which, if it is wrong by a trailing slash, makes
 * every message fail a signature check and the agent look dead.
 *
 * None of that needed a human. So this asks the four things only the owner
 * knows, validates each one as it is typed rather than at start-up, generates
 * the key itself, and prints the exact line to paste into Twilio.
 *
 * It never overwrites an existing `.env` without being told to, and it prints
 * no secret back to the screen beyond what the owner just typed.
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

const QUESTIONS: Question[] = [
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
  {
    key: 'OWNER_PHONE',
    ask: 'Your own WhatsApp number',
    help: 'Where approval requests arrive. Local Namibian format is fine — 081 123 4567.',
    clean: (input) => {
      const value = input.trim();
      return normalizePhone(value) ? { value } : { error: 'That does not look like a phone number.' };
    },
  },
  {
    key: 'PUBLIC_BASE_URL',
    ask: 'The public address of this server',
    help: 'Paste the https:// line cloudflared or ngrok printed. No path, no trailing slash — just the address.',
    clean: (input) => {
      const value = input.trim().replace(/\/+$/, '');
      let url: URL;
      try {
        url = new URL(value);
      } catch {
        return { error: 'That is not a web address. It should start with https://' };
      }
      if (url.protocol !== 'https:') return { error: 'It must start with https:// — Twilio refuses plain http.' };
      if (url.origin !== value) return { error: `Drop the path. Use just ${url.origin}` };
      return { value };
    },
  },
];

async function main(): Promise<void> {
  const io = createInterface({ input: process.stdin, output: process.stdout });

  console.log('\nEppic Pawn Shop — WhatsApp setup\n');

  if (existsSync(ENV_PATH)) {
    console.log('There is already a .env file here.\n');
    const answer = (await io.question('Replace it? Your current settings would be lost. (yes/no) ')).trim().toLowerCase();
    if (answer !== 'yes' && answer !== 'y') {
      console.log('\nLeft alone. Nothing was changed.\n');
      io.close();
      return;
    }
    console.log('');
  }

  console.log('Five questions. Press Ctrl+C at any point and nothing is written.\n');

  const answers = new Map<string, string>();
  for (const [index, question] of QUESTIONS.entries()) {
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

  // Generated, not asked: nobody should be typing this, and nobody should be
  // choosing it badly. It decrypts every customer ID photo the shop holds.
  const mediaKey = randomBytes(32).toString('hex');

  const env = [
    '# Written by `npm run setup`. Never commit this file — .gitignore covers it.',
    '',
    'MESSAGING_PROVIDER=twilio',
    `TWILIO_ACCOUNT_SID=${answers.get('TWILIO_ACCOUNT_SID')}`,
    `TWILIO_AUTH_TOKEN=${answers.get('TWILIO_AUTH_TOKEN')}`,
    `TWILIO_WHATSAPP_FROM=${answers.get('TWILIO_WHATSAPP_FROM')}`,
    'TWILIO_CONTENT_SIDS={}',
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

  const webhook = `${answers.get('PUBLIC_BASE_URL')}/webhooks/twilio`;

  console.log(`\nWritten: ${ENV_PATH}\n`);
  console.log('─'.repeat(64));
  console.log('\nTWO THINGS LEFT.\n');
  console.log('1. In the Twilio Console, open your WhatsApp sandbox settings and');
  console.log('   put this in the box labelled "When a message comes in", with');
  console.log('   the method set to POST:\n');
  console.log(`      ${webhook}\n`);
  console.log('   Copy it exactly. Twilio signs every message using this address,');
  console.log('   and the agent checks that signature. One extra slash and every');
  console.log('   message is rejected.\n');
  console.log('2. Then run these two commands:\n');
  console.log('      npm run link      makes your dashboard link');
  console.log('      npm start         starts the agent\n');
  console.log('─'.repeat(64));
  console.log('\nKeep a copy of EPPIC_MEDIA_KEY from the .env file somewhere safe.');
  console.log('It is the only copy, and it cannot be regenerated.\n');
}

await main();
