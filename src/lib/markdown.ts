/**
 * サイト内で書く記事の Markdown。エディタ（GUI / Markdown）・プレビュー・記事ページで共有する。
 *
 * ブロック: 見出し1〜4・段落（中央 / 右寄せ）・箇条書き・番号付きリスト・引用（出典つき）・コード・
 * 数式（$$ … $$）・表（| a | b | と |---|---|）・
 * 画像（`.mp4` などの動画なら再生できる形）・埋め込み（URL だけの行 → リンクカード。YouTube はプレーヤー）・ファイル（[名前.pdf](URL)）・目次（[toc]）・区切り線。
 * 行内: **太字** __太字__ *斜体* ~~取り消し線~~ `コード` [リンク](https://…) $数式$（\$ で $ そのもの）。
 *
 * `<p align="center">` は記法として読むだけで、HTML としては一切通さない。リンク・画像は http(s) だけ
 * （画像・ファイルは、エディタからアップロードした `/uploads/…` も可）。
 */

import { RE_UPLOAD_PATH } from './upload.ts';

export type BlockType =
	| 'p'
	| 'h1'
	| 'h2'
	| 'h3'
	| 'h4'
	| 'ul'
	| 'ol'
	| 'quote'
	| 'code'
	| 'math'
	| 'table'
	| 'img'
	| 'embed'
	| 'file'
	| 'toc'
	| 'hr';

export type Align = '' | 'center' | 'right';

export type Block = {
	id: number;
	type: BlockType;
	/**
	 * 本文。画像ならキャプション（代替テキスト）、ファイルならファイル名、
	 * 数式なら TeX、表なら Markdown の表そのもの（| a | b | の行）。
	 */
	text: string;
	/** コードブロックの言語。 */
	lang: string;
	/** 画像・埋め込み・ファイルの URL。 */
	url: string;
	/** 引用の出典。 */
	cite: string;
	/** 段落の配置。 */
	align: Align;
};

/** 本文の上限（文字数）。 */
export const BODY_MAX = 100_000;

let nextId = 1;
export function blk(type: BlockType, text = '', extra: Partial<Block> = {}): Block {
	return { id: nextId++, type, text, lang: '', url: '', cite: '', align: '', ...extra };
}

const RE_FENCE = /^```\s*(\S*)/;
const RE_HEAD = /^(#{1,4})\s+(.*)$/;
/** `$$` で始まる行（数式ブロック）。`$$ x^2 $$` のように1行で閉じてもよい。 */
const RE_MATH = /^\$\$(.*)$/;
/** 表の行（| で始まり | で終わる）。 */
const RE_TROW = /^\s*\|.*\|\s*$/;
/** 表の見出しの下の区切り（|---|:--:|）。 */
const RE_TSEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const RE_HR = /^(-{3,}|\*{3,})\s*$/;
const RE_IMG = /^!\[([^\]]*)\]\(([^)\s]*)\)\s*$/;
const RE_QUOTE = /^>\s?/;
const RE_UL = /^\s*[-*+]\s+/;
const RE_OL = /^\s*\d+[.)]\s+/;
const RE_ALIGN = /^<p align="(center|right)">([\s\S]*)$/;
const RE_ALIGN_END = /<\/p>\s*$/;
const RE_EMBED = /^https?:\/\/\S+\s*$/;
const RE_FILE =
	/^\[([^\]]+)\]\(((?:https?:\/\/|\/uploads\/)[^)\s]+\.(?:pdf|docx?|xlsx?|pptx?|zip|txt|csv|key|pages|numbers|md))\)\s*$/i;
const RE_TOC = /^\[toc\]\s*$/i;
/** 引用の最後の行が「— 出典」なら出典として扱う。 */
const RE_CITE = /^(?:—|―|--)\s*(.+)$/;

/** 表の始まり（| の行の次が |---| の区切り）。 */
const isTableAt = (lines: string[], i: number) =>
	RE_TROW.test(lines[i]) &&
	i + 1 < lines.length &&
	RE_TSEP.test(lines[i + 1]) &&
	lines[i + 1].includes('|');

function isStart(l: string) {
	return (
		RE_ALIGN.test(l) ||
		RE_EMBED.test(l) ||
		RE_FILE.test(l) ||
		RE_TOC.test(l) ||
		/^```/.test(l) ||
		/^#{1,4}\s+/.test(l) ||
		RE_MATH.test(l) ||
		RE_QUOTE.test(l) ||
		RE_UL.test(l) ||
		RE_OL.test(l) ||
		RE_HR.test(l) ||
		RE_IMG.test(l)
	);
}

/**
 * Markdown をブロックに分ける。
 * `lineOut` を渡すと、各ブロックが始まる行番号（0 始まり）をブロックと同じ順で入れる。
 */
export function parse(md: string, lineOut?: number[]): Block[] {
	const lines = String(md || '')
		.replace(/\r/g, '')
		.split('\n');
	const out: Block[] = [];
	let i = 0;
	let m: RegExpMatchArray | null;
	const add = (line: number, b: Block) => {
		out.push(b);
		lineOut?.push(line);
	};
	while (i < lines.length) {
		const l = lines[i];
		if (/^\s*$/.test(l)) {
			i++;
			continue;
		}
		const start = i;
		if ((m = l.match(RE_FENCE))) {
			const buf: string[] = [];
			i++;
			while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
			i++;
			add(start, blk('code', buf.join('\n'), { lang: m[1] || '' }));
			continue;
		}
		if ((m = l.match(RE_MATH))) {
			const one = m[1].match(/^(.*?)\$\$\s*$/);
			if (one) {
				add(start, blk('math', one[1].trim()));
				i++;
				continue;
			}
			// 閉じる `$$` の行まで（閉じ忘れたら最後まで）。
			const buf = m[1].trim() ? [m[1]] : [];
			i++;
			while (i < lines.length) {
				const e = lines[i++].match(/^(.*?)\$\$\s*$/);
				if (e) {
					if (e[1].trim()) buf.push(e[1]);
					break;
				}
				buf.push(lines[i - 1]);
			}
			add(start, blk('math', buf.join('\n').trim()));
			continue;
		}
		if (isTableAt(lines, i)) {
			const buf = [l, lines[i + 1]];
			i += 2;
			while (i < lines.length && RE_TROW.test(lines[i])) buf.push(lines[i++]);
			add(start, blk('table', buf.map((x) => x.trim()).join('\n')));
			continue;
		}
		if ((m = l.match(RE_ALIGN))) {
			// 閉じタグまで。閉じ忘れても、空行で段落を終える（以降の本文を飲み込まない）。
			const buf = [m[2]];
			i++;
			while (!RE_ALIGN_END.test(buf[buf.length - 1]) && i < lines.length && !/^\s*$/.test(lines[i]))
				buf.push(lines[i++]);
			add(start, blk('p', buf.join('\n').replace(RE_ALIGN_END, ''), { align: m[1] as Align }));
			continue;
		}
		if (RE_EMBED.test(l)) {
			add(start, blk('embed', '', { url: l.trim() }));
			i++;
			continue;
		}
		if ((m = l.match(RE_FILE))) {
			add(start, blk('file', m[1], { url: m[2] }));
			i++;
			continue;
		}
		if (RE_TOC.test(l)) {
			add(start, blk('toc'));
			i++;
			continue;
		}
		if ((m = l.match(RE_HEAD))) {
			add(start, blk(`h${m[1].length}` as BlockType, m[2]));
			i++;
			continue;
		}
		if (RE_HR.test(l)) {
			add(start, blk('hr'));
			i++;
			continue;
		}
		if ((m = l.match(RE_IMG))) {
			add(start, blk('img', m[1], { url: m[2] }));
			i++;
			continue;
		}
		if (RE_QUOTE.test(l)) {
			const buf: string[] = [];
			while (i < lines.length && RE_QUOTE.test(lines[i]))
				buf.push(lines[i++].replace(RE_QUOTE, ''));
			let cite = '';
			if (buf.length > 1 && (m = buf[buf.length - 1].match(RE_CITE))) {
				cite = m[1];
				buf.pop();
			}
			add(start, blk('quote', buf.join('\n'), { cite }));
			continue;
		}
		if (RE_UL.test(l)) {
			while (i < lines.length && RE_UL.test(lines[i]))
				add(i, blk('ul', lines[i++].replace(RE_UL, '')));
			continue;
		}
		if (RE_OL.test(l)) {
			while (i < lines.length && RE_OL.test(lines[i]))
				add(i, blk('ol', lines[i++].replace(RE_OL, '')));
			continue;
		}
		const buf: string[] = [];
		do buf.push(lines[i++]);
		while (
			i < lines.length &&
			!/^\s*$/.test(lines[i]) &&
			!isStart(lines[i]) &&
			!isTableAt(lines, i)
		);
		add(start, blk('p', buf.join('\n')));
	}
	return out;
}

export function serialize(blocks: Block[]): string {
	let out = '';
	let num = 0;
	blocks.forEach((b, i) => {
		const prev = blocks[i - 1];
		const t = b.text || '';
		const one = t.replace(/\n/g, ' ');
		const sameList = !!prev && prev.type === b.type && (b.type === 'ul' || b.type === 'ol');
		num = b.type === 'ol' ? (sameList ? num + 1 : 1) : 0;
		let line: string;
		switch (b.type) {
			case 'h1':
				line = `# ${one}`;
				break;
			case 'h2':
				line = `## ${one}`;
				break;
			case 'h3':
				line = `### ${one}`;
				break;
			case 'h4':
				line = `#### ${one}`;
				break;
			case 'math':
				line = '$$\n' + t + '\n$$';
				break;
			case 'table':
				line = t;
				break;
			case 'ul':
				line = `- ${one}`;
				break;
			case 'ol':
				line = `${num}. ${one}`;
				break;
			case 'quote':
				line =
					t
						.split('\n')
						.map((x) => `> ${x}`)
						.join('\n') + (b.cite ? `\n> — ${b.cite.replace(/\n/g, ' ')}` : '');
				break;
			case 'code':
				line = '```' + (b.lang || '') + '\n' + t + '\n```';
				break;
			case 'img':
				line = `![${t.replace(/[\]\n]/g, ' ')}](${b.url || ''})`;
				break;
			case 'embed':
				line = b.url || '';
				break;
			case 'file':
				line = `[${t.replace(/[\]\n]/g, ' ') || 'ファイル'}](${b.url || ''})`;
				break;
			case 'toc':
				line = '[toc]';
				break;
			case 'hr':
				line = '---';
				break;
			default:
				line = b.align ? `<p align="${b.align}">${t}</p>` : t;
		}
		out += (i === 0 ? '' : sameList ? '\n' : '\n\n') + line;
	});
	return out;
}

/** 行内の断片。`i-m` は数式（text は TeX）。 */
export type Seg = {
	text: string;
	cls: '' | 'i-b' | 'i-i' | 'i-s' | 'i-c' | 'i-m';
	href: string | null;
};

const isHttp = (u: string) => /^https?:\/\//i.test(u);
/** 画像・ファイルの URL として使えるか（http(s) か、アップロードしたファイル）。 */
export const isMediaUrl = (u: string) => isHttp(u) || RE_UPLOAD_PATH.test(u);
/** 画像ブロックの URL が動画か（拡張子で見る）。 */
export const isVideoUrl = (u: string) =>
	/\.(?:mp4|m4v|webm|mov)(?:[?#].*)?$/i.test(String(u || ''));

/**
 * YouTube の動画の URL なら、動画 ID と開始秒を返す。
 * watch?v= / youtu.be / shorts / embed / live の形を受け付ける。
 */
export function youtubeOf(u: string): { id: string; start: number } | null {
	let url: URL;
	try {
		url = new URL(String(u || '').trim());
	} catch {
		return null;
	}
	if (!/^https?:$/.test(url.protocol)) return null;
	const host = url.hostname.replace(/^(?:www|m|music)\./, '');
	let id: string | null = null;
	if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
	else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
		if (url.pathname === '/watch') id = url.searchParams.get('v');
		else id = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)/)?.[1] ?? null;
	}
	if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
	// t=90 / t=1m30s / start=90
	const t = url.searchParams.get('t') ?? url.searchParams.get('start') ?? '';
	let start = 0;
	const tm = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
	if (t && tm) start = +(tm[1] ?? 0) * 3600 + +(tm[2] ?? 0) * 60 + +(tm[3] ?? 0);
	return { id, start };
}

/** 行内の記法を分解する。リンクは http(s) のものだけを通す。 */
export function inline(text: string): Seg[] {
	const segs: Seg[] = [];
	// __太字__ は `__init__` のような識別子を巻き込まないよう、前後が英数字でないときだけ。
	// $数式$ は「$5 と $10」のような金額を巻き込まないよう、$ の内側が空白で始まらず・終わらず、
	// 閉じる $ の直後が数字でないときだけ。
	const re =
		/(`[^`]+`)|(\*\*[^*]+\*\*)|((?<![\p{L}\p{N}_])__[^_]+__(?![\p{L}\p{N}_]))|(~~[^~]+~~)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\([^)\s]+\))|(\\\$)|(\$(?=[^\s$])(?:\\.|[^\\$\n])+?(?<=[^\s\\])\$(?!\d))/gu;
	let last = 0;
	let m: RegExpExecArray | null;
	const push = (t: string, cls: Seg['cls'] = '') => {
		if (t) segs.push({ text: t, cls, href: null });
	};
	while ((m = re.exec(text))) {
		push(text.slice(last, m.index));
		const tok = m[0];
		if (m[1]) push(tok.slice(1, -1), 'i-c');
		else if (m[2] || m[3]) push(tok.slice(2, -2), 'i-b');
		else if (m[4]) push(tok.slice(2, -2), 'i-s');
		else if (m[5]) push(tok.slice(1, -1), 'i-i');
		else if (m[7]) push('$');
		else if (m[8]) push(tok.slice(1, -1), 'i-m');
		else {
			const lm = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
			if (lm && isHttp(lm[2])) segs.push({ text: lm[1], cls: '', href: lm[2] });
			else push(tok);
		}
		last = m.index + tok.length;
	}
	push(text.slice(last));
	return segs;
}

export type TocItem = { anchor: string; text: string; level: 1 | 2 };

/** 表示用のブロック。連続するリスト項目は1つにまとめる。 */
export type ViewBlock =
	| { kind: 'h1' | 'h2' | 'h3' | 'h4'; segs: Seg[]; anchor: string }
	| { kind: 'p'; segs: Seg[]; align: Align }
	| { kind: 'quote'; segs: Seg[]; cite: string }
	| { kind: 'ul' | 'ol'; items: Seg[][] }
	| { kind: 'code'; text: string; lang: string }
	| { kind: 'math'; tex: string }
	| { kind: 'table'; head: Seg[][]; align: TableAlign[]; rows: Seg[][][] }
	| { kind: 'img'; url: string | null; caption: string }
	| { kind: 'video'; url: string; caption: string }
	| { kind: 'embed'; href: string | null; host: string }
	| { kind: 'youtube'; id: string; start: number; href: string }
	| { kind: 'file'; href: string | null; name: string; ext: string; host: string }
	| { kind: 'toc'; items: TocItem[] }
	| { kind: 'hr' };

export type TableAlign = '' | 'left' | 'center' | 'right';
export type Table = { head: string[]; align: TableAlign[]; rows: string[][] };

/** 表の1行をセルに分ける。`\|` は区切りではなく | そのもの。 */
function cellsOf(line: string): string[] {
	const t = line
		.trim()
		.replace(/^\|/, '')
		.replace(/(?<!\\)\|$/, '');
	return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

/** Markdown の表を読む。列の数は見出しの行に合わせる。 */
export function parseTable(text: string): Table {
	const lines = String(text || '')
		.split('\n')
		.filter((l) => l.trim());
	const head = cellsOf(lines[0] ?? '');
	const n = Math.max(1, head.length);
	const fit = (cs: string[]) => Array.from({ length: n }, (_, k) => cs[k] ?? '');
	const sep = lines[1] && RE_TSEP.test(lines[1]) ? cellsOf(lines[1]) : [];
	const align = fit(sep).map((c): TableAlign => {
		const l = c.startsWith(':');
		const r = c.endsWith(':');
		return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
	});
	const body = lines.slice(sep.length ? 2 : 1);
	return { head: fit(head), align, rows: body.map((l) => fit(cellsOf(l))) };
}

/** 表を Markdown に戻す。 */
export function tableText(t: Table): string {
	const esc = (c: string) => c.replace(/\n/g, ' ').replace(/\|/g, '\\|');
	const row = (cs: string[]) => `| ${cs.map(esc).join(' | ')} |`;
	const sep = t.align.map((a) =>
		a === 'center' ? ':---:' : a === 'right' ? '---:' : a === 'left' ? ':---' : '---'
	);
	return [row(t.head), `| ${sep.join(' | ')} |`, ...t.rows.map(row)].join('\n');
}

export const plainOf = (t: string) =>
	t.replace(/[*_~`]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

export function hostOf(u: string) {
	const m = String(u || '').match(/^https?:\/\/([^/?#]+)/i);
	return m ? m[1].replace(/^www\./, '') : '';
}
export function extOf(u: string) {
	const m = String(u || '').match(/\.([a-z0-9]{1,5})(?:[?#].*)?$/i);
	return m ? m[1].toUpperCase() : 'FILE';
}

/** 見出しから目次を作る。h1・h2 が第1階層、h3 が第2階層（h4 は目次に入れない）。 */
export function tocOf(
	blocks: Block[],
	prefix = 'sec-'
): { toc: TocItem[]; anchorOf: Map<number, string> } {
	const anchorOf = new Map<number, string>();
	const toc: TocItem[] = [];
	for (const b of blocks) {
		if (!/^h[123]$/.test(b.type) || !b.text.trim()) continue;
		const anchor = `${prefix}${toc.length + 1}`;
		anchorOf.set(b.id, anchor);
		toc.push({ anchor, text: plainOf(b.text), level: b.type === 'h3' ? 2 : 1 });
	}
	// h3 しかなければ、それを第1階層として扱う。
	if (!toc.some((x) => x.level === 1)) for (const x of toc) x.level = 1;
	return { toc, anchorOf };
}

/**
 * 表示用に組み立てる。`prefix` は見出しの id の頭。
 * エディタのプレビューと記事ページで id が重ならないよう、呼ぶ側で変える。
 */
export function toView(
	blocks: Block[],
	prefix = 'sec-'
): { view: ViewBlock[]; toc: TocItem[]; src: number[] } {
	const { toc, anchorOf } = tocOf(blocks, prefix);
	const view: ViewBlock[] = [];
	/** view の各要素が、blocks の何番目から作られたか（まとめたリストは先頭の項目）。 */
	const src: number[] = [];
	for (const [bi, b] of blocks.entries()) {
		const before = view.length;
		const t = b.text || '';
		const last = view[view.length - 1];
		const url = isHttp(b.url || '') ? b.url : null;
		const media = isMediaUrl(b.url || '') ? b.url : null;
		switch (b.type) {
			case 'ul':
			case 'ol':
				if (!t.trim()) break;
				if (last && last.kind === b.type) last.items.push(inline(t));
				else view.push({ kind: b.type, items: [inline(t)] });
				break;
			case 'h1':
			case 'h2':
			case 'h3':
			case 'h4':
				view.push({ kind: b.type, segs: inline(t), anchor: anchorOf.get(b.id) ?? '' });
				break;
			case 'math':
				if (t.trim()) view.push({ kind: 'math', tex: t });
				break;
			case 'table': {
				const tb = parseTable(t);
				view.push({
					kind: 'table',
					head: tb.head.map(inline),
					align: tb.align,
					rows: tb.rows.map((r) => r.map(inline))
				});
				break;
			}
			case 'p':
				if (t.trim()) view.push({ kind: 'p', segs: inline(t), align: b.align || '' });
				break;
			case 'quote':
				view.push({ kind: 'quote', segs: inline(t), cite: b.cite || '' });
				break;
			case 'code':
				view.push({ kind: 'code', text: t, lang: b.lang || '' });
				break;
			case 'img':
				if (media && isVideoUrl(media)) view.push({ kind: 'video', url: media, caption: t });
				else view.push({ kind: 'img', url: media, caption: t });
				break;
			case 'embed': {
				const yt = url && youtubeOf(url);
				if (yt) {
					view.push({ kind: 'youtube', ...yt, href: url! });
					break;
				}
				view.push({
					kind: 'embed',
					href: url && /^\S+$/.test(url) ? url : null,
					host: hostOf(b.url)
				});
				break;
			}
			case 'file':
				view.push({
					kind: 'file',
					href: media,
					name: t || 'ファイル',
					ext: extOf(b.url),
					host: hostOf(b.url)
				});
				break;
			case 'toc':
				view.push({ kind: 'toc', items: toc });
				break;
			case 'hr':
				view.push({ kind: 'hr' });
				break;
		}
		if (view.length > before) src.push(bi);
	}
	return { view, toc, src };
}

/** 文字数（記法を除いたおおよその値）と読了目安（分）。 */
export function statsOf(md: string) {
	const chars = md
		.replace(/```[^\n]*/g, '')
		.replace(/<\/?p[^>]*>/g, '')
		.replace(/\[toc\]/gi, '')
		.replace(/[#>*`~\-[\]()!_|$]/g, '')
		.replace(/\s/g, '').length;
	return { chars, minutes: Math.max(1, Math.ceil(chars / 500)) };
}
