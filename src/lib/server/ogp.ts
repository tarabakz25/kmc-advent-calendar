import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { Ogp } from '#lib/ogp.ts';

/** 読む HTML の上限。OGP は <head> にあるので、ここまでで足りる。 */
const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 5;

/** 内部ネットワーク（localhost・プライベート IP など）を指していれば true。 */
export function isPrivateIp(ip: string): boolean {
	if (isIP(ip) === 4) {
		const [a, b] = ip.split('.').map(Number);
		return (
			a === 0 ||
			a === 10 ||
			a === 127 ||
			(a === 100 && b >= 64 && b < 128) ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b < 32) ||
			(a === 192 && b === 168) ||
			(a === 198 && (b === 18 || b === 19)) ||
			a >= 224
		);
	}
	const v = ip.toLowerCase();
	if (v === '::' || v === '::1') return true;
	if (v.startsWith('::ffff:')) {
		const m = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
		return m ? isPrivateIp(m[1]) : true;
	}
	return /^(fc|fd|fe[89ab])/.test(v);
}

async function assertPublic(u: URL) {
	if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
	if (u.username || u.password) throw new Error('credentials in url');
	const host = u.hostname.replace(/^\[|\]$/g, '');
	const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
	if (!addrs.length || addrs.some((a) => isPrivateIp(a.address)))
		throw new Error('private address');
}

const ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' '
};

function decodeEntities(s: string) {
	return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
		if (e[0] === '#') {
			const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
		}
		return ENTITIES[e.toLowerCase()] ?? all;
	});
}

const clean = (s: string | undefined, max: number) => {
	const t = decodeEntities(s ?? '')
		.replace(/\s+/g, ' ')
		.trim();
	return t.length > max ? t.slice(0, max - 1) + '…' : t;
};

function attrsOf(tag: string) {
	const out: Record<string, string> = {};
	for (const m of tag.matchAll(/([a-zA-Z_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g))
		out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
	return out;
}

/** HTML から OGP を読む。タイトルが取れなければ null。 */
export function parseOgp(html: string, base: URL): Ogp | null {
	const head = html.split(/<\/head\s*>/i)[0];
	const meta = new Map<string, string>();
	for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
		const a = attrsOf(m[0]);
		const key = (a.property || a.name || a.itemprop || '').toLowerCase();
		if (key && a.content !== undefined && !meta.has(key)) meta.set(key, a.content);
	}
	const titleTag = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
	const title = clean(meta.get('og:title') || meta.get('twitter:title') || titleTag, 200);
	if (!title) return null;

	const rawImg =
		meta.get('og:image:secure_url') ||
		meta.get('og:image') ||
		meta.get('og:image:url') ||
		meta.get('twitter:image') ||
		meta.get('twitter:image:src');
	let image: string | null = null;
	if (rawImg) {
		try {
			const u = new URL(decodeEntities(rawImg.trim()), base);
			if (u.protocol === 'https:' || u.protocol === 'http:') image = u.href;
		} catch {
			/* 壊れた URL は無視 */
		}
	}
	return {
		title,
		description: clean(
			meta.get('og:description') || meta.get('twitter:description') || meta.get('description'),
			300
		),
		image,
		site: clean(meta.get('og:site_name'), 80)
	};
}

function charsetOf(contentType: string, bytes: Uint8Array) {
	const fromHeader = contentType.match(/charset=["']?([\w-]+)/i)?.[1];
	if (fromHeader) return fromHeader;
	const sniff = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
	return sniff.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
}

/** <head> が読み終わるか上限に来るまで本文を読む。 */
async function readHead(res: Response): Promise<Uint8Array> {
	const reader = res.body?.getReader();
	if (!reader) return new Uint8Array();
	const chunks: Uint8Array[] = [];
	let size = 0;
	const tail = new TextDecoder('latin1');
	try {
		while (size < MAX_BYTES) {
			const { done, value } = await reader.read();
			if (done) break;
			chunks.push(value);
			size += value.byteLength;
			if (/<\/head\s*>/i.test(tail.decode(value, { stream: true }))) break;
		}
	} finally {
		reader.cancel().catch(() => {});
	}
	const out = new Uint8Array(Math.min(size, MAX_BYTES));
	let off = 0;
	for (const c of chunks) {
		const part = c.subarray(0, out.length - off);
		out.set(part, off);
		off += part.length;
		if (off >= out.length) break;
	}
	return out;
}

async function fetchOgpUncached(raw: string): Promise<Ogp | null> {
	let u = new URL(raw);
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		// リダイレクト先も含め、毎回 内部ネットワークでないことを確かめる。
		await assertPublic(u);
		const res = await fetch(u, {
			redirect: 'manual',
			signal,
			headers: {
				'user-agent': 'Mozilla/5.0 (compatible; KMCAdventCalendarBot/1.0; link preview)',
				accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
				'accept-language': 'ja,en;q=0.8'
			}
		});
		if (res.status >= 300 && res.status < 400) {
			res.body?.cancel().catch(() => {});
			const loc = res.headers.get('location');
			if (!loc) return null;
			u = new URL(loc, u);
			continue;
		}
		if (!res.ok) {
			res.body?.cancel().catch(() => {});
			return null;
		}
		const type = res.headers.get('content-type') ?? '';
		if (type && !/text\/html|application\/xhtml/i.test(type)) {
			res.body?.cancel().catch(() => {});
			return null;
		}
		const bytes = await readHead(res);
		let html: string;
		try {
			html = new TextDecoder(charsetOf(type, bytes)).decode(bytes);
		} catch {
			html = new TextDecoder().decode(bytes);
		}
		return parseOgp(html, u);
	}
	return null;
}

type Entry = { at: number; ok: boolean; value: Promise<Ogp | null> };
const cache = new Map<string, Entry>();
const CACHE_MAX = 500;
const TTL_OK = 6 * 60 * 60 * 1000;
const TTL_NG = 10 * 60 * 1000;

/**
 * URL のページから OGP を取る。取れなければ null（例外は投げない）。
 * 結果はサーバーのメモリに数時間覚えておく。
 */
export function fetchOgp(url: string): Promise<Ogp | null> {
	const now = Date.now();
	const hit = cache.get(url);
	if (hit && now - hit.at < (hit.ok ? TTL_OK : TTL_NG)) return hit.value;

	const entry: Entry = { at: now, ok: true, value: Promise.resolve(null) };
	entry.value = fetchOgpUncached(url)
		.catch(() => null)
		.then((r) => {
			entry.ok = r !== null;
			return r;
		});
	cache.delete(url);
	cache.set(url, entry);
	while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
	return entry.value;
}
