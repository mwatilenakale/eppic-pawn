/**
 * Which product is this? (Valuation roadmap phase 2.)
 *
 * The same way the South African motor trade gives every make, model,
 * variant and year one M&M code, and a game-price site keeps one page per
 * title: one key per product, so that a product researched for one customer
 * is already known for the next thousand. "iPhone 13 Pro 256 GB, good" and
 * "my iphone 13pro 256gb" are one product; a 13 Pro Max is another.
 *
 * Condition, mileage, battery and accessories are deliberately not part of
 * the identity: they are adjustments (condition.ts), calculated in code, so
 * a cracked phone is priced from the same evidence as a perfect one and then
 * marked down by the approved table — not researched separately.
 *
 * When a description cannot be parsed into a known shape the key falls back
 * to its identifying words, and the match is reported as "loose", which
 * costs it confidence (standards section 6).
 */

export type IdentityMatch = 'exact' | 'model' | 'loose';

export interface ProductIdentity {
  key: string;
  categorySlug: string;
  /** Human-readable: "Apple iPhone 13 Pro 256GB". */
  label: string;
  match: IdentityMatch;
  fields: Record<string, string>;
}

export function identify(categorySlug: string, description: string): ProductIdentity {
  const text = normalise(description);
  const parsed = PARSERS[categorySlug]?.(text) ?? null;
  if (parsed && parsed.fields['model']) {
    const fields = Object.fromEntries(Object.entries(parsed.fields).filter(([, value]) => value)) as Record<string, string>;
    const order = KEY_FIELDS[categorySlug] ?? Object.keys(fields);
    const key = `${categorySlug}|${order.map((field) => fields[field] ?? '').join('|')}`;
    const complete = order.every((field) => fields[field]);
    return { key, categorySlug, label: parsed.label, match: complete ? 'exact' : 'model', fields };
  }
  const words = looseWords(text);
  return { key: `${categorySlug}|~${words.join(' ')}`, categorySlug, label: description.trim().slice(0, 80), match: 'loose', fields: {} };
}

/**
 * Whether a listing found on the web is the product asked about. A listing
 * that names a different model, storage, engine or year is not evidence for
 * this one; a listing that leaves a field out is given the benefit of it.
 */
export function sameProduct(wanted: ProductIdentity, listingTitle: string): boolean {
  if (wanted.match === 'loose') return true;
  const found = identify(wanted.categorySlug, listingTitle);
  if (found.match === 'loose') return true;
  for (const [field, value] of Object.entries(wanted.fields)) {
    const other = found.fields[field];
    if (other && other !== value) return false;
  }
  return true;
}

/** The fields that make a key, per category: what the approved standards call the preliminary identity. */
export const KEY_FIELDS: Record<string, string[]> = {
  phones: ['brand', 'model', 'storage'],
  laptops: ['brand', 'model', 'chip', 'ram', 'storage'],
  tvs: ['brand', 'size', 'panel'],
  consoles: ['model', 'edition'],
  cars: ['make', 'model', 'engine', 'year'],
};

type Parser = (text: string) => { label: string; fields: Record<string, string | undefined> } | null;

const PARSERS: Record<string, Parser> = {
  phones(text) {
    const iphone = /\biphone\s*(\d{1,2}|se|xr|xs|x)\s*(pro\s*max|pro|plus|mini|max|e)?\b/.exec(text);
    const storage = storageOf(text, 16);
    if (iphone) {
      const model = `iphone ${iphone[1]}${iphone[2] ? ` ${iphone[2].replace(/\s+/g, ' ')}` : ''}`;
      return { label: `Apple ${title(model)}${storage ? ` ${storage.toUpperCase()}` : ''}`, fields: { brand: 'apple', model, storage } };
    }
    const galaxy = /\b(?:samsung\s*)?galaxy\s*((?:[asmn]|note)\s*\d{1,2}[a-z]?(?:\s*(?:ultra|plus|\+|fe|edge|lite))?|z\s*(?:fold|flip)\s*\d?)/.exec(text)
      ?? /\bsamsung\s*((?:[asm])\d{1,2}[a-z]?(?:\s*(?:ultra|plus|\+|fe))?)\b/.exec(text);
    if (galaxy) {
      const model = `galaxy ${galaxy[1]!.replace(/\s+/g, ' ').replace(/\+/, ' plus').replace(/\s+/g, ' ').trim()}`;
      return { label: `Samsung ${title(model)}${storage ? ` ${storage.toUpperCase()}` : ''}`, fields: { brand: 'samsung', model, storage } };
    }
    const other = /\b(huawei|xiaomi|redmi|oppo|vivo|nokia|tecno|infinix|itel|pixel|honor|motorola|oneplus)\s+([a-z0-9]+(?:\s+(?:pro|plus|max|ultra|lite|\d+[a-z]?))?)/.exec(text);
    if (other) {
      const brand = other[1] === 'pixel' ? 'google' : other[1] === 'redmi' ? 'xiaomi' : other[1]!;
      const model = `${other[1] === 'pixel' || other[1] === 'redmi' ? `${other[1]} ` : ''}${other[2]}`;
      return { label: `${title(brand)} ${title(model)}${storage ? ` ${storage.toUpperCase()}` : ''}`, fields: { brand, model, storage } };
    }
    return null;
  },

  laptops(text) {
    const mac = /\bmacbook\s*(air|pro)?/.exec(text);
    const chip = /\b(m[1-4](?:\s*(?:pro|max|ultra))?|i[3579](?:[- ]\d{4,5}[a-z]*)?|ryzen\s*[3579]|celeron|pentium)\b/.exec(text)?.[1]?.replace(/\s+/g, ' ').replace(/^(i[3579])[- ].*/, '$1');
    const ram = ramOf(text);
    const storage = storageOf(text, 64);
    if (mac) {
      const model = `macbook${mac[1] ? ` ${mac[1]}` : ''}`;
      return { label: `Apple ${title(model)} ${[chip?.toUpperCase(), ram && `${ram.toUpperCase()} RAM`, storage?.toUpperCase()].filter(Boolean).join(' ')}`.trim(), fields: { brand: 'apple', model, chip, ram, storage } };
    }
    const brand = /\b(dell|hp|lenovo|asus|acer|msi|huawei|samsung|microsoft|toshiba)\b/.exec(text)?.[1];
    if (!brand) return null;
    const line = new RegExp(`\\b${brand}\\s+([a-z]+(?:\\s*\\d{2,4}[a-z]?)?)`).exec(text)?.[1]?.trim();
    return { label: `${title(brand)} ${title(line ?? '')} ${[chip?.toUpperCase(), ram && `${ram.toUpperCase()} RAM`, storage?.toUpperCase()].filter(Boolean).join(' ')}`.replace(/\s+/g, ' ').trim(), fields: { brand, model: line, chip, ram, storage } };
  },

  tvs(text) {
    const brand = /\b(samsung|lg|sony|hisense|tcl|philips|panasonic|sinotec|jvc|skyworth|telefunken|xiaomi)\b/.exec(text)?.[1];
    const size = /\b(\d{2,3})\s*(?:in|inch|inches|"|”|'')/.exec(text)?.[1];
    const panel = /\b(neo\s*qled|qled|oled|qned|nanocell|led|lcd)\b/.exec(text)?.[1]?.replace(/\s+/g, ' ');
    if (!brand || !size) return null;
    return { label: `${title(brand)} ${size}" ${panel ? panel.toUpperCase() : 'TV'}`, fields: { brand, model: `${size}in`, size: `${size}in`, panel } };
  },

  consoles(text) {
    const ps = /\b(?:ps|playstation)\s*([2345])\b\s*(pro|slim|digital|disc)?/.exec(text);
    if (ps) {
      const edition = ps[2] ?? (/digital/.test(text) ? 'digital' : /slim/.test(text) ? 'slim' : /disc/.test(text) ? 'disc' : undefined);
      return { label: `PlayStation ${ps[1]}${edition ? ` ${title(edition)}` : ''}`, fields: { model: `ps${ps[1]}`, edition } };
    }
    const xbox = /\bxbox\s*(series\s*[xs]|one\s*[xs]|one)\b/.exec(text);
    if (xbox) {
      const model = `xbox ${xbox[1]!.replace(/\s+/g, ' ')}`;
      return { label: title(model), fields: { model, edition: storageOf(text, 128) ?? 'standard' } };
    }
    const nintendo = /\b(?:nintendo\s*)?switch\s*(oled|lite|2)?\b/.exec(text);
    if (nintendo && /switch/.test(text)) {
      return { label: `Nintendo Switch${nintendo[1] ? ` ${title(nintendo[1])}` : ''}`, fields: { model: 'switch', edition: nintendo[1] ?? 'standard' } };
    }
    return null;
  },

  cars(input) {
    let text = input;
    const makes = 'toyota|volkswagen|vw|ford|nissan|honda|mazda|hyundai|kia|bmw|mercedes(?:-benz)?|audi|isuzu|mitsubishi|suzuki|renault|chevrolet|opel|haval|gwm|mahindra|jeep|land rover|lexus|peugeot|subaru|datsun|tata|chery|jac|volvo|mini|fiat|citroen|proton|baic';
    let make = new RegExp(`\\b(${makes})\\b`).exec(text)?.[1];
    // "2016 Polo Vivo": people name the model, not the maker.
    if (!make) {
      const known = /\b(polo|golf|jetta|tiguan|amarok|corolla|hilux|fortuner|yaris|etios|quantum|ranger|fiesta|everest|focus|navara|np200|np300|almera|i10|i20|tucson|picanto|rio|swift|jimny|kwid|duster)\b/.exec(text)?.[1];
      if (!known) return null;
      make = MODEL_MAKES[known]!;
      text = `${make} ${text}`;
    }
    const canonicalMake = make === 'vw' ? 'volkswagen' : make.startsWith('mercedes') ? 'mercedes-benz' : make;
    const after = text.slice(text.indexOf(make) + make.length).trim().split(/\s+/)
      .filter((word) => !/^(19|20)\d{2}$/.test(word));
    const modelWords: string[] = [];
    const first = after[0];
    if (first && !/^\d\.\d/.test(first) && !ENGINE_WORDS.test(first) && !TRIM_WORDS.test(first) && !/km$/.test(first)) {
      modelWords.push(first);
      // "Golf 7", "Polo Vivo", "Land Cruiser", "C 200": the second word is part of the model.
      const second = after[1];
      if (second && (/^\d{1,3}$/.test(second) || /^(vivo|cruiser|prado|rover|gti|cross|max|sport)$/.test(second))) modelWords.push(second);
    }
    const model = modelWords.join(' ').replace(/[^a-z0-9 -]/g, '').trim() || undefined;
    const litres = /\b(\d\.\d)\s*(?:l\b)?/.exec(text)?.[1];
    const engineType = /\b(tsi|tdi|tfsi|d-4d|d4d|vvti|vvt-i|gd-6|gd6|crdi|dci|ecoboost|turbo|tdci|gti|i-vtec)\b/.exec(text)?.[1]?.replace(/-/g, '');
    const engine = [litres, engineType].filter(Boolean).join(' ') || undefined;
    const year = /\b(19[89]\d|20[0-3]\d)\b/.exec(text)?.[1];
    return { label: `${[year, title(canonicalMake), title(model ?? ''), engine?.toUpperCase()].filter(Boolean).join(' ')}`, fields: { make: canonicalMake, model, engine, year } };
  },
};

const MODEL_MAKES: Record<string, string> = {
  polo: 'volkswagen', golf: 'volkswagen', jetta: 'volkswagen', tiguan: 'volkswagen', amarok: 'volkswagen',
  corolla: 'toyota', hilux: 'toyota', fortuner: 'toyota', yaris: 'toyota', etios: 'toyota', quantum: 'toyota',
  ranger: 'ford', fiesta: 'ford', everest: 'ford', focus: 'ford', navara: 'nissan', np200: 'nissan', np300: 'nissan',
  almera: 'nissan', i10: 'hyundai', i20: 'hyundai', tucson: 'hyundai', picanto: 'kia', rio: 'kia', swift: 'suzuki',
  jimny: 'suzuki', kwid: 'renault', duster: 'renault',
};

const ENGINE_WORDS = /^(tsi|tdi|tfsi|d-?4d|vvt-?i|gd-?6|crdi|dci|ecoboost|turbo|tdci|i-vtec)$/;
const TRIM_WORDS = /^(comfortline|highline|trendline|life|style|gt|r-line|rline|xs|xr|sx|gl|gls|glx|raider|legend|srx|sr|xl|xlt|wildtrak|limited|base|sport|luxury|auto|manual|dsg|automatic|hatch|sedan|bakkie|double|single|cab|4x4|4x2)$/;

function normalise(description: string): string {
  return description.toLowerCase()
    .replace(/[“”″]/g, '"')
    .replace(/(\d+)\s*(gb|tb)\b/g, '$1$2')
    .replace(/\biphone(\d)/g, 'iphone $1')
    .replace(/(\d)(pro|plus|max|mini)\b/g, '$1 $2')
    .replace(/[(),;/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Storage is the larger GB/TB figure (a phone's "8GB 256GB" is RAM and storage); at least `min` GB. */
function storageOf(text: string, minGb: number): string | undefined {
  const sizes = [...text.matchAll(/\b(\d+)(gb|tb)\b/g)].map((m) => ({ text: `${m[1]}${m[2]}`, gb: Number(m[1]) * (m[2] === 'tb' ? 1024 : 1) }));
  const best = sizes.filter((size) => size.gb >= minGb).sort((a, b) => b.gb - a.gb)[0];
  return best?.text;
}

/** RAM is the smaller GB figure, at most 64. */
function ramOf(text: string): string | undefined {
  const explicit = /\b(\d{1,2})gb\s*(?:ram|memory|unified)/.exec(text);
  if (explicit) return `${explicit[1]}gb`;
  const sizes = [...text.matchAll(/\b(\d+)gb\b/g)].map((m) => Number(m[1])).filter((gb) => gb <= 64).sort((a, b) => a - b);
  return sizes.length > 1 || (sizes.length === 1 && [...text.matchAll(/\b\d+(gb|tb)\b/g)].length > 1) ? `${sizes[0]}gb` : undefined;
}

const FILLER = new Set(['a', 'an', 'the', 'my', 'i', 'it', 'is', 'and', 'with', 'in', 'on', 'of', 'for', 'to', 'want', 'pawn', 'sell',
  'have', 'used', 'good', 'very', 'great', 'excellent', 'fair', 'condition', 'working', 'new', 'like', 'box', 'charger', 'no', 'not']);

function looseWords(text: string): string[] {
  return [...new Set(text.replace(/[^a-z0-9.\s]/g, ' ').split(/\s+/).filter((word) => word && !FILLER.has(word) && !/^\d{5,}$/.test(word)))];
}

function title(text: string): string {
  return text.replace(/\b([a-z])/g, (letter) => letter.toUpperCase()).replace(/\bIphone\b/, 'iPhone').replace(/\bMacbook\b/, 'MacBook').replace(/\bSe\b/, 'SE').replace(/\bXr\b/, 'XR').replace(/\bXs\b/, 'XS');
}
