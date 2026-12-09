<script lang="ts">
	import { tick } from 'svelte';
	import {
		blk,
		extOf,
		hostOf,
		isMediaUrl,
		isVideoUrl,
		parse,
		parseTable,
		tableText,
		tocOf,
		type Align,
		type Block,
		type BlockType,
		type Table,
		youtubeOf
	} from '#lib/markdown.ts';
	import 'katex/dist/katex.min.css';
	import { texHtml } from '#lib/math.ts';
	import LinkCard from './LinkCard.svelte';
	import { filesOf, isMediaMime, isTextImport, mimeOf, uploadFile } from '#lib/upload.ts';

	/**
	 * Notion 風のブロックエディタ。1ブロック = 1つの入力欄。
	 * 「/」でブロックを挿入、「# 」「- 」「> 」などの Markdown 記法を打つとその場で変換する。
	 * 画像・動画・ファイルは、ドラッグ＆ドロップ・貼り付け・ファイル選択でアップロードできる（.md は本文として読み込む）。
	 */
	let {
		blocks,
		onchange,
		onerror = () => {}
	}: {
		blocks: Block[];
		onchange: (next: Block[]) => void;
		/** アップロードの失敗など、画面に知らせたいこと。 */
		onerror?: (msg: string) => void;
	} = $props();

	type Slash = { id: number; q: string; idx: number; up: boolean; max: number };
	type Menu = { id: number; up: boolean; max: number };

	let slash = $state<Slash | null>(null);
	let menu = $state<Menu | null>(null);
	let drag = $state<number | null>(null);
	let drop = $state<{ i: number; after: boolean } | null>(null);
	/** アップロード中のブロック（id → ファイル名）。 */
	let uploading = $state<Record<number, string>>({});
	/** URL を編集中の埋め込みブロック。それ以外は、入力欄を隠してリンクカードだけを見せる。 */
	let editingUrl = $state<number | null>(null);
	/** 外からファイルをドラッグしてきている最中か。 */
	let fileOver = $state(false);
	let picker = $state<HTMLInputElement>();
	/** ファイル選択で選んだものを入れる先のブロック。 */
	let pickFor: number | null = null;

	const els = new Map<number, HTMLTextAreaElement | HTMLInputElement>();

	// [種類, 名前, アイコン, 説明, 検索語]
	const DEFS: [BlockType, string, string, string, string][] = [
		['p', 'テキスト', 'Aa', 'ふつうの文章', 'p text tekisuto honbun'],
		['h2', '大見出し', 'H2', '「## 」でも変換', 'h2 h1 heading oomidashi midashi'],
		['h3', '小見出し', 'H3', '「### 」でも変換', 'h3 heading komidashi midashi'],
		['h4', '見出し4', 'H4', '「#### 」でも変換', 'h4 heading midashi'],
		['ul', '箇条書きリスト', '•', '「- 」でも変換', 'ul list bullet risuto kajougaki'],
		['ol', '番号付きリスト', '1.', '「1. 」でも変換', 'ol list number risuto bangou'],
		['quote', '引用', '“', '「> 」でも変換 · 出典つき', 'quote inyou'],
		['code', 'コード', '</>', '「```」でも変換', 'code kodo'],
		[
			'math',
			'数式',
			'∑',
			'TeX で書く · 「$$」でも変換（行内は $…$）',
			'math suushiki shiki tex katex'
		],
		['table', '表', '▦', 'Markdown の表を貼り付けても変換', 'table hyou teburu'],
		[
			'img',
			'画像・動画',
			'IMG',
			'アップロード・URLで画像や動画を表示',
			'img image gazou picture video douga movie mp4'
		],
		[
			'embed',
			'埋め込み',
			'URL',
			'リンクをカード・YouTube を再生できる形で表示',
			'embed link url umekomi card youtube video douga'
		],
		['file', 'ファイル', 'PDF', 'PDFなどのファイルを添付', 'file pdf fairu upload'],
		['toc', '目次', 'TOC', '見出しから目次を作る', 'toc mokuji contents'],
		['hr', '区切り線', '—', '「---」でも変換', 'hr divider line kugiri']
	];
	const TYPE_LABEL: Record<BlockType, string> = {
		h1: '見出し1',
		h2: '見出し2',
		h3: '見出し3',
		h4: '見出し4',
		p: '段落',
		ul: '箇条書き',
		ol: '番号リスト',
		quote: '引用',
		code: 'コード',
		math: '数式',
		table: '表',
		img: '画像・動画',
		embed: '埋め込み',
		file: 'ファイル',
		toc: '目次',
		hr: '区切り線'
	};
	const GT: Record<BlockType, string> = {
		p: '3px',
		ul: '3px',
		ol: '3px',
		quote: '3px',
		h1: '9px',
		h2: '7px',
		h3: '5px',
		h4: '4px',
		code: '8px',
		math: '8px',
		table: '12px',
		img: '8px',
		hr: '10px',
		embed: '10px',
		file: '10px',
		toc: '12px'
	};
	const PH: Partial<Record<BlockType, string>> = {
		p: '「/」でコマンドを入力',
		h1: '見出し',
		h2: '大見出し',
		h3: '小見出し',
		h4: '見出し4',
		ul: 'リスト',
		ol: 'リスト',
		quote: '引用'
	};

	const isTextType = (t: BlockType) =>
		['p', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'quote'].includes(t);
	/** 新しく作る表のひな形。 */
	const NEW_TABLE = tableText({
		head: ['見出し', '見出し'],
		align: ['', ''],
		rows: [
			['', ''],
			['', '']
		]
	});
	/** 入力欄が1つ（URL など）で、Enter で次の段落へ進むブロック。 */
	const isCardType = (t: BlockType) => t === 'img' || t === 'embed' || t === 'file';

	/** 目次ブロックに出す見出し。 */
	const heads = $derived(tocOf(blocks).toc);

	const ALIGNS: [Align, string, string][] = [
		['', '左寄せ', 'M4 6h16M4 10h10M4 14h16M4 18h10'],
		['center', '中央寄せ', 'M4 6h16M7 10h10M4 14h16M7 18h10'],
		['right', '右寄せ', 'M4 6h16M10 10h10M4 14h16M10 18h10']
	];

	function slashList(q: string) {
		q = q.toLowerCase();
		return DEFS.filter((t) => !q || t[1].toLowerCase().includes(q) || t[4].includes(q));
	}

	/** 番号付きリストの通し番号。 */
	const olNums = $derived.by(() => {
		let n = 0;
		return blocks.map(
			(b, i) => (n = b.type === 'ol' ? (blocks[i - 1]?.type === 'ol' ? n + 1 : 1) : 0)
		);
	});

	// ───── 要素の登録と高さ合わせ ─────

	function fit(el: HTMLElement) {
		if (el.tagName !== 'TEXTAREA') return;
		el.style.height = 'auto';
		el.style.height = `${el.scrollHeight}px`;
	}

	function reg(el: HTMLTextAreaElement | HTMLInputElement, id: number) {
		els.set(id, el);
		fit(el);
		return {
			destroy() {
				if (els.get(id) === el) els.delete(id);
			}
		};
	}

	$effect(() => {
		// 中身が変わるたびに、全ブロックの高さを合わせ直す（ドラッグ移動や貼り付けのあとも崩れないように）。
		void blocks;
		tick().then(() => els.forEach(fit));
	});

	async function focusLater(id: number, pos = -1) {
		await tick();
		const el = els.get(id);
		if (!el) return;
		el.focus();
		const p = pos < 0 ? el.value.length : Math.min(pos, el.value.length);
		try {
			el.setSelectionRange(p, p);
		} catch {
			// type=url の input は選択範囲を持てない
		}
		fit(el);
	}

	/** 画面の下に余裕がなければ、メニューを上向きに開く。 */
	function placeFor(el: Element, want: number) {
		const r = el.getBoundingClientRect();
		const box = el.closest('.scroll');
		const br = box ? box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
		const below = br.bottom - r.bottom - 12;
		const above = r.top - br.top - 12;
		if (below < want && above > below)
			return { up: true, max: Math.round(Math.min(want, Math.max(140, above))) };
		return { up: false, max: Math.round(Math.min(want, Math.max(140, below))) };
	}

	// ───── ブロックの操作 ─────

	function set(next: Block[], focus?: [number, number]) {
		onchange(next);
		if (focus) focusLater(...focus);
	}

	function patch(i: number, p: Partial<Block>, focus?: [number, number]) {
		const next = blocks.slice();
		next[i] = { ...next[i], ...p };
		set(next, focus);
	}

	function convert(
		i: number,
		type: BlockType,
		text: string,
		caret: number,
		more: Partial<Block> = {}
	) {
		slash = null;
		menu = null;
		const b = blocks[i];
		if (type === 'hr' || type === 'toc') {
			// 区切り線・目次は入力欄を持たないので、続きを書くための段落を下に足す。
			const next = blocks.slice();
			const nb = blk('p');
			next[i] = { ...blk(type), id: b.id };
			next.splice(i + 1, 0, nb);
			set(next, [nb.id, 0]);
			return;
		}
		patch(i, { type, text, ...more }, [b.id, caret]);
	}

	// ───── 表 ─────

	/** 表で最後にフォーカスしたセル（行の -1 は見出し）。行・列の追加や削除の基準にする。 */
	let cell = $state<{ id: number; r: number; c: number } | null>(null);

	/** 表の最初のセルだけを、ブロックの入力欄として登録する（キーボードでの移動先）。 */
	function regCell(el: HTMLInputElement, p: { id: number; first: boolean }) {
		return p.first ? reg(el, p.id) : undefined;
	}

	async function focusCell(id: number, r: number, c: number) {
		await tick();
		document.querySelector<HTMLInputElement>(`[data-cell="${id}:${r}:${c}"]`)?.focus();
	}

	function setTable(i: number, t: Table, focus?: [number, number]) {
		const id = blocks[i].id;
		patch(i, { text: tableText(t) });
		if (focus) focusCell(id, ...focus);
	}

	function editCell(i: number, t: Table, r: number, c: number, v: string) {
		const v1 = v.replace(/\n/g, ' ');
		if (r < 0) t.head[c] = v1;
		else t.rows[r][c] = v1;
		setTable(i, t);
	}

	function tableOp(i: number, t: Table, op: 'row+' | 'col+' | 'row-' | 'col-') {
		const id = blocks[i].id;
		const at = cell?.id === id ? cell : { r: t.rows.length - 1, c: t.head.length - 1 };
		const n = t.head.length;
		if (op === 'row+') {
			const r = at.r + 1;
			t.rows.splice(r, 0, Array(n).fill(''));
			setTable(i, t, [r, Math.max(0, at.c)]);
		} else if (op === 'col+') {
			const c = at.c + 1;
			t.head.splice(c, 0, '');
			t.align.splice(c, 0, '');
			for (const row of t.rows) row.splice(c, 0, '');
			setTable(i, t, [at.r, c]);
		} else if (op === 'row-') {
			// 見出しの行は消さない。
			if (at.r < 0 || !t.rows.length) return;
			t.rows.splice(at.r, 1);
			setTable(i, t, [Math.min(at.r, t.rows.length - 1), at.c]);
		} else {
			if (n <= 1) return;
			t.head.splice(at.c, 1);
			t.align.splice(at.c, 1);
			for (const row of t.rows) row.splice(at.c, 1);
			setTable(i, t, [at.r, Math.min(at.c, n - 2)]);
		}
	}

	function cellKey(i: number, t: Table, r: number, c: number, e: KeyboardEvent) {
		if (e.isComposing || e.keyCode === 229) return;
		const id = blocks[i].id;
		if (e.key === 'Enter') {
			// Enter で下のセルへ。最後の行なら行を足す。
			e.preventDefault();
			if (r + 1 < t.rows.length) focusCell(id, r + 1, c);
			else {
				t.rows.push(Array(t.head.length).fill(''));
				setTable(i, t, [r + 1, c]);
			}
		} else if (e.key === 'ArrowDown' && r + 1 < t.rows.length) {
			e.preventDefault();
			focusCell(id, r + 1, c);
		} else if (e.key === 'ArrowUp' && r >= 0) {
			e.preventDefault();
			focusCell(id, r - 1, c);
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			// 表の外（前後のブロック）へ。
			e.preventDefault();
			focusNear(i, e.key === 'ArrowDown' ? 1 : -1, 0);
		}
	}

	function pick(i: number, type: BlockType) {
		if (!blocks[i]) return;
		if (type === 'code') convert(i, 'code', '', 0, { lang: '' });
		else if (type === 'table') convert(i, 'table', NEW_TABLE, 0);
		else if (type === 'img' || type === 'embed' || type === 'file')
			convert(i, type, '', 0, { url: '' });
		else convert(i, type, '', 0);
	}

	function onText(i: number, e: Event) {
		const el = e.currentTarget as HTMLTextAreaElement;
		const b = blocks[i];
		const v = el.value;
		const caret = el.selectionStart ?? v.length;
		fit(el);
		if (b.type !== 'code' && b.type !== 'math') {
			let m: RegExpMatchArray | null;
			if (b.type === 'p') {
				// 表や $$ の数式を含む Markdown を貼ったら、ブロックに分けて入れる。
				if (v.includes('\n') && /^\s*(?:\||\$\$)/m.test(v)) {
					const parsed = parse(v);
					if (parsed.some((x) => x.type === 'table' || x.type === 'math')) {
						const next = blocks.slice();
						next.splice(i, 1, ...parsed);
						const last = parsed[parsed.length - 1];
						set(next, els.has(last.id) || isTextType(last.type) ? [last.id, -1] : undefined);
						return;
					}
				}
				if (/^\$\$$/.test(v)) return convert(i, 'math', '', 0);
				if ((m = v.match(/^(#{1,4}) ([\s\S]*)$/)))
					return convert(i, `h${m[1].length}` as BlockType, m[2], caret - m[1].length - 1);
				if ((m = v.match(/^[-*+] ([\s\S]*)$/))) return convert(i, 'ul', m[1], caret - 2);
				if ((m = v.match(/^1[.)] ([\s\S]*)$/))) return convert(i, 'ol', m[1], caret - 3);
				if ((m = v.match(/^> ([\s\S]*)$/))) return convert(i, 'quote', m[1], caret - 2);
				if ((m = v.match(/^```(\S*)$/))) return convert(i, 'code', '', 0, { lang: m[1] });
				if (/^---$/.test(v)) return convert(i, 'hr', '', 0);
				// 空の段落に URL だけを貼ったら、埋め込みカードにする。
				if (b.text === '' && /^https?:\/\/\S+$/.test(v))
					return convert(i, 'embed', '', -1, { url: v });
			}
			if (/^\/\S*$/.test(v)) {
				const q = v.slice(1);
				const same = slash && slash.id === b.id;
				const pl = same ? { up: slash!.up, max: slash!.max } : placeFor(el, 300);
				slash = { id: b.id, q, idx: same && slash!.q === q ? slash!.idx : 0, ...pl };
				patch(i, { text: v });
				return;
			}
			if (slash?.id === b.id) slash = null;
		}
		patch(i, { text: v });
	}

	/** 前後の、入力欄を持つブロックへ移る。 */
	function focusNear(i: number, dir: 1 | -1, pos: number) {
		for (let j = i + dir; j >= 0 && j < blocks.length; j += dir) {
			if (els.has(blocks[j].id)) {
				focusLater(blocks[j].id, pos);
				return true;
			}
		}
		return false;
	}

	function onKey(i: number, e: KeyboardEvent) {
		const b = blocks[i];
		const el = e.currentTarget as HTMLTextAreaElement | HTMLInputElement;
		if (e.isComposing || e.keyCode === 229) return;

		const sl = slash && slash.id === b.id ? slash : null;
		if (sl) {
			const items = slashList(sl.q);
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				if (!items.length) return;
				const d = e.key === 'ArrowDown' ? 1 : -1;
				slash = { ...sl, idx: (sl.idx + d + items.length) % items.length };
				return;
			}
			if (e.key === 'Enter') {
				e.preventDefault();
				if (items.length) pick(i, items[Math.min(sl.idx, items.length - 1)][0]);
				else slash = null;
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				slash = null;
				return;
			}
		}
		if (e.key === 'Escape') {
			menu = null;
			return;
		}

		const a = el.selectionStart ?? 0;
		const z = el.selectionEnd ?? 0;

		// ⌘/Ctrl + B・I・E・K、⌘/Ctrl + Shift + X で選んだ文字を囲む（もう囲んであれば外す）。
		if ((e.metaKey || e.ctrlKey) && isTextType(b.type)) {
			const k = e.key.toLowerCase();
			const f: FmtKey | null =
				k === 'b'
					? 'b'
					: k === 'i'
						? 'i'
						: k === 'e'
							? 'c'
							: k === 'k'
								? 'link'
								: k === 'x' && e.shiftKey
									? 's'
									: null;
			if (f) {
				e.preventDefault();
				format(i, f);
				return;
			}
		}

		if (b.type === 'code' || b.type === 'math') {
			if (e.key === 'Tab') {
				e.preventDefault();
				patch(i, { text: b.text.slice(0, a) + '  ' + b.text.slice(z) }, [b.id, a + 2]);
			} else if (e.key === 'Backspace' && a === 0 && z === 0 && b.text === '') {
				e.preventDefault();
				convert(i, 'p', '', 0, { lang: '' });
			}
			return;
		}

		if (isCardType(b.type)) {
			if (e.key === 'Enter') {
				e.preventDefault();
				const next = blocks.slice();
				const nb = blk('p');
				next.splice(i + 1, 0, nb);
				set(next, [nb.id, 0]);
			} else if (e.key === 'Backspace' && el.value === '' && !b.url && !b.text) {
				e.preventDefault();
				const next = blocks.slice();
				next.splice(i, 1);
				const prev = i > 0 ? next[i - 1] : null;
				set(next.length ? next : [blk('p')], prev ? [prev.id, -1] : undefined);
			}
			return;
		}

		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			const txt = b.text || '';
			// 空のリスト項目で Enter を押したらリストを抜ける。
			if ((b.type === 'ul' || b.type === 'ol' || b.type === 'quote') && txt === '') {
				convert(i, 'p', '', 0);
				return;
			}
			const next = blocks.slice();
			next[i] = { ...b, text: txt.slice(0, a) };
			const nb = blk(b.type === 'ul' || b.type === 'ol' ? b.type : 'p', txt.slice(z));
			next.splice(i + 1, 0, nb);
			slash = null;
			set(next, [nb.id, 0]);
			return;
		}

		if (e.key === 'Backspace' && a === 0 && z === 0) {
			if (b.type !== 'p') {
				e.preventDefault();
				convert(i, 'p', b.text, 0);
				return;
			}
			if (i > 0) {
				e.preventDefault();
				const prev = blocks[i - 1];
				const next = blocks.slice();
				if (prev.type === 'hr' || prev.type === 'toc' || (isCardType(prev.type) && !prev.url)) {
					next.splice(i - 1, 1);
					set(next, [b.id, 0]);
				} else if (isTextType(prev.type)) {
					// 前のブロックにつなげる。
					const pos = (prev.text || '').length;
					next[i - 1] = { ...prev, text: (prev.text || '') + (b.text || '') };
					next.splice(i, 1);
					set(next, [prev.id, pos]);
				} else if (b.text === '') {
					next.splice(i, 1);
					set(next, [prev.id, -1]);
				} else {
					focusNear(i, -1, -1);
				}
				return;
			}
		}

		if (e.key === 'ArrowUp' && a === z && b.text.lastIndexOf('\n', a - 1) < 0) {
			if (focusNear(i, -1, -1)) e.preventDefault();
			return;
		}
		if (e.key === 'ArrowDown' && a === z && b.text.indexOf('\n', a) < 0) {
			if (focusNear(i, 1, 0)) e.preventDefault();
		}
	}

	// ───── 文字の書式（選んだ文字の上に出すメニュー） ─────

	type FmtKey = 'b' | 'i' | 's' | 'c' | 'link';
	// [前, 後, 何も選んでいないときに入れる文字, 名前, ショートカット]
	const FMT: Record<FmtKey, [string, string, string, string, string]> = {
		b: ['**', '**', '太字', '太字', '⌘B'],
		i: ['*', '*', '斜体', '斜体', '⌘I'],
		s: ['~~', '~~', '取り消し線', '取り消し線', '⌘⇧X'],
		c: ['`', '`', 'コード', 'コード', '⌘E'],
		link: ['[', '](https://)', 'リンク', 'リンク', '⌘K']
	};
	const FMT_KEYS: FmtKey[] = ['b', 'i', 's', 'c', 'link'];

	/**
	 * 選んだ範囲がその書式で囲まれているか。外側に記号があれば 'out'、記号ごと選んでいれば 'in'。
	 * 太字と斜体は、選択の両側に並ぶ `*` の数で見る（`***太字の斜体***` は 3 つ）。
	 * 2 つ以上なら太字、奇数なら斜体。外すときは選択のすぐ隣の記号を消す。
	 */
	function wrappedBy(t: string, a: number, z: number, k: FmtKey): 'out' | 'in' | null {
		if (k === 'link' || a === z) return null;
		if (k === 'b' || k === 'i') {
			const has = (n: number) => (k === 'b' ? n >= 2 : n % 2 === 1);
			let l = 0;
			let r = 0;
			while (t[a - 1 - l] === '*') l++;
			while (t[z + r] === '*') r++;
			if (has(Math.min(l, r))) return 'out';
			l = r = 0;
			while (a + l < z && t[a + l] === '*') l++;
			while (z - 1 - r >= a + l && t[z - 1 - r] === '*') r++;
			// 中身が残るときだけ（`****` だけを選んだときは囲みとみなさない）
			if (a + l < z - r && has(Math.min(l, r))) return 'in';
			return null;
		}
		const [o, c] = FMT[k];
		if (t.slice(a - o.length, a) === o && t.slice(z, z + c.length) === c) return 'out';
		if (
			z - a > o.length + c.length &&
			t.slice(a, a + o.length) === o &&
			t.slice(z - c.length, z) === c
		)
			return 'in';
		return null;
	}

	/** 選んだ文字に書式を付ける（付いていれば外す）。リンクは URL の部分を選んだ状態にする。 */
	function format(i: number, k: FmtKey) {
		const b = blocks[i];
		const el = els.get(b.id);
		if (!b || !el || !isTextType(b.type)) return;
		const t = b.text;
		const a = el.selectionStart ?? t.length;
		const z = el.selectionEnd ?? a;
		const [o, c, ph] = FMT[k];
		const w = wrappedBy(t, a, z, k);
		let text: string;
		let sel: [number, number];
		if (w === 'out') {
			text = t.slice(0, a - o.length) + t.slice(a, z) + t.slice(z + c.length);
			sel = [a - o.length, z - o.length];
		} else if (w === 'in') {
			text = t.slice(0, a) + t.slice(a + o.length, z - c.length) + t.slice(z);
			sel = [a, z - o.length - c.length];
		} else {
			const picked = t.slice(a, z) || ph;
			text = t.slice(0, a) + o + picked + c + t.slice(z);
			const p0 = a + o.length;
			sel =
				k === 'link' ? [p0 + picked.length + 2, p0 + picked.length + 10] : [p0, p0 + picked.length];
		}
		patch(i, { text });
		tick().then(() => {
			const e2 = els.get(b.id) as HTMLTextAreaElement | undefined;
			if (!e2) return;
			e2.focus();
			e2.setSelectionRange(...sel);
			fit(e2);
			showFmt(b.id);
		});
	}

	/** 書式メニュー。x・y は画面上の位置（選択範囲の上の中央）。 */
	let fmt = $state<{ id: number; x: number; y: number; below: boolean; on: FmtKey[] } | null>(null);

	/** テキストエリアの中の、pos 文字目の画面上の位置（同じ組み方の見えない div で測る）。 */
	function caretAt(el: HTMLTextAreaElement, pos: number) {
		const cs = getComputedStyle(el);
		const div = document.createElement('div');
		const keys = [
			'boxSizing',
			'width',
			'paddingTop',
			'paddingRight',
			'paddingBottom',
			'paddingLeft',
			'borderTopWidth',
			'borderRightWidth',
			'borderBottomWidth',
			'borderLeftWidth',
			'fontFamily',
			'fontSize',
			'fontWeight',
			'fontStyle',
			'letterSpacing',
			'lineHeight',
			'textTransform',
			'wordSpacing',
			'textIndent',
			'tabSize',
			'textAlign',
			'wordBreak',
			'overflowWrap',
			'fontFeatureSettings'
		] as const;
		for (const k of keys) div.style[k] = cs[k];
		Object.assign(div.style, {
			position: 'absolute',
			visibility: 'hidden',
			whiteSpace: 'pre-wrap',
			top: '0',
			left: '-9999px'
		});
		div.textContent = el.value.slice(0, pos);
		const span = document.createElement('span');
		span.textContent = el.value.slice(pos) || '.';
		div.appendChild(span);
		document.body.appendChild(div);
		const r = el.getBoundingClientRect();
		const at = { x: r.left + span.offsetLeft, y: r.top + span.offsetTop - el.scrollTop };
		div.remove();
		return { ...at, lh: parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6 };
	}

	/** 文字を選んでいれば、そのブロックの書式メニューを出す（選んでいなければ閉じる）。 */
	function showFmt(id: number) {
		const b = blocks.find((x) => x.id === id);
		const el = els.get(id);
		if (
			!b ||
			!el ||
			el.tagName !== 'TEXTAREA' ||
			!isTextType(b.type) ||
			document.activeElement !== el
		) {
			if (fmt?.id === id) fmt = null;
			return;
		}
		const a = el.selectionStart ?? 0;
		const z = el.selectionEnd ?? 0;
		if (a === z || (slash && slash.id === id)) {
			fmt = null;
			return;
		}
		const ta = el as HTMLTextAreaElement;
		const s0 = caretAt(ta, a);
		const s1 = caretAt(ta, z);
		const one = Math.abs(s0.y - s1.y) < 2;
		const x = one ? (s0.x + s1.x) / 2 : ta.getBoundingClientRect().left + ta.clientWidth / 2;
		const below = s0.y < 120;
		fmt = {
			id,
			x: Math.max(130, Math.min(window.innerWidth - 130, x)),
			y: below ? s1.y + s1.lh + 8 : s0.y - 8,
			below,
			on: FMT_KEYS.filter((k) => wrappedBy(b.text, a, z, k))
		};
	}

	$effect(() => {
		if (!fmt) return;
		const id = fmt.id;
		// スクロール・リサイズで位置を合わせ直す。
		const re = () => showFmt(id);
		window.addEventListener('scroll', re, true);
		window.addEventListener('resize', re);
		return () => {
			window.removeEventListener('scroll', re, true);
			window.removeEventListener('resize', re);
		};
	});

	function onFocus(id: number) {
		if (slash && slash.id !== id) slash = null;
		if (menu && menu.id !== id) menu = null;
	}

	function move(from: number, to: number) {
		if (to < 0 || to >= blocks.length) return;
		const next = blocks.slice();
		const [x] = next.splice(from, 1);
		next.splice(to, 0, x);
		menu = null;
		drag = null;
		drop = null;
		set(next);
	}

	function plus(i: number, e: MouseEvent) {
		const next = blocks.slice();
		const nb = blk('p', '/');
		next.splice(i + 1, 0, nb);
		const pl = placeFor(e.currentTarget as Element, 300);
		slash = { id: nb.id, q: '', idx: 0, ...pl };
		menu = null;
		set(next, [nb.id, 1]);
	}

	function toggleMenu(id: number, e: MouseEvent) {
		const pl = placeFor(e.currentTarget as Element, 340);
		menu = menu?.id === id ? null : { id, ...pl };
		slash = null;
	}

	function dup(i: number) {
		const next = blocks.slice();
		next.splice(i + 1, 0, { ...blocks[i], id: blk('p').id });
		menu = null;
		set(next);
	}

	function del(i: number) {
		const next = blocks.slice();
		next.splice(i, 1);
		menu = null;
		set(next.length ? next : [blk('p')]);
	}

	function convertTo(i: number, type: BlockType) {
		const b = blocks[i];
		const keep =
			isTextType(type) && isTextType(b.type)
				? b.text
				: type === 'img' || type === 'embed' || type === 'hr' || type === 'toc'
					? ''
					: type === 'table'
						? NEW_TABLE
						: b.text;
		convert(
			i,
			type,
			keep,
			-1,
			type === 'code' ? { lang: b.lang || '' } : isCardType(type) ? { url: b.url || '' } : {}
		);
	}

	/** 外（Finder など）からファイルをドラッグしているか。ブロックの並べ替えとは区別する。 */
	const isFileDrag = (e: DragEvent) => drag == null && !!e.dataTransfer?.types.includes('Files');

	function onDragOver(i: number, e: DragEvent) {
		const files = isFileDrag(e);
		if (drag == null && !files) return;
		e.preventDefault();
		if (files) {
			e.stopPropagation();
			e.dataTransfer!.dropEffect = 'copy';
			fileOver = true;
		}
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const after = e.clientY > r.top + r.height / 2;
		if (!drop || drop.i !== i || drop.after !== after) drop = { i, after };
	}

	function onDrop(i: number, e: DragEvent) {
		if (isFileDrag(e)) {
			e.preventDefault();
			e.stopPropagation();
			const after = drop?.i === i ? drop.after : true;
			drop = null;
			fileOver = false;
			const b = blocks[i];
			// URL 未入力の画像・ファイルや空の段落に落としたら、そこを置き換える。
			const empty = (isCardType(b.type) && !b.url) || (b.type === 'p' && !b.text.trim());
			addFiles(filesOf(e.dataTransfer), after ? i + 1 : i, empty ? b.id : undefined);
			return;
		}
		if (drag == null) return;
		e.preventDefault();
		const from = blocks.findIndex((x) => x.id === drag);
		if (from < 0) {
			drag = drop = null;
			return;
		}
		let to = drop?.after ? i + 1 : i;
		if (from < to) to--;
		if (to === from) {
			drag = drop = null;
			return;
		}
		move(from, to);
	}

	// ───── 画像・ファイルの取り込み ─────

	function patchById(id: number, p: Partial<Block>) {
		const i = blocks.findIndex((x) => x.id === id);
		if (i >= 0) patch(i, p);
	}

	function removeById(id: number) {
		const next = blocks.filter((x) => x.id !== id);
		set(next.length ? next : [blk('p')]);
	}

	/**
	 * ファイルをブロックにして `at` 番目に入れる。`replace` を渡すと、そのブロック（空の段落や
	 * URL 未入力の画像など）と置き換える。画像・ファイルは先にブロックを置き、上がったら URL を入れる。
	 */
	async function addFiles(files: File[], at: number, replace?: number) {
		if (!files.length) return;
		const made: Block[] = [];
		const jobs: [Block, File][] = [];
		for (const f of files) {
			if (isTextImport(f)) {
				made.push(...parse(await f.text()));
				continue;
			}
			const mime = mimeOf(f.name, f.type);
			if (!mime) {
				onerror(`「${f.name}」はアップロードできない種類のファイルです`);
				continue;
			}
			const b = isMediaMime(mime) ? blk('img', '', { url: '' }) : blk('file', f.name, { url: '' });
			made.push(b);
			jobs.push([b, f]);
		}
		if (!made.length) return;
		const next = blocks.slice();
		const ri = replace == null ? -1 : next.findIndex((x) => x.id === replace);
		if (ri >= 0) next.splice(ri, 1, ...made);
		else next.splice(Math.max(0, Math.min(at, next.length)), 0, ...made);
		for (const [b, f] of jobs) uploading[b.id] = f.name;
		slash = null;
		menu = null;
		set(next);
		await Promise.all(
			jobs.map(async ([b, f]) => {
				try {
					const up = await uploadFile(f);
					patchById(b.id, { url: up.url });
				} catch (err) {
					onerror(err instanceof Error ? err.message : 'アップロードできませんでした');
					removeById(b.id);
				} finally {
					delete uploading[b.id];
				}
			})
		);
	}

	/** 貼り付け・ドロップしたブロックの位置。中身が空の段落なら、そこを置き換える。 */
	function targetOf(el: EventTarget | null): { at: number; replace?: number } {
		const id = Number(
			(el as HTMLElement | null)?.closest?.('[data-bid]')?.getAttribute('data-bid')
		);
		const i = blocks.findIndex((x) => x.id === id);
		if (i < 0) return { at: blocks.length };
		const b = blocks[i];
		if ((b.type === 'p' && !b.text.trim()) || (isCardType(b.type) && !b.url))
			return { at: i, replace: b.id };
		return { at: i + 1 };
	}

	function onPaste(e: ClipboardEvent) {
		const files = filesOf(e.clipboardData);
		if (!files.length) return;
		// Excel のセルなどは、文字と一緒に画像も入っている。文字があればふつうに貼る
		// （Finder でコピーしたファイルはファイル名が文字として入るので、それは除く）。
		const txt = e.clipboardData?.getData('text/plain').trim() ?? '';
		if (txt && !files.some((f) => f.name === txt)) return;
		e.preventDefault();
		const t = targetOf(e.target);
		addFiles(files, t.at, t.replace);
	}

	function openPicker(id: number, accept: string) {
		if (!picker) return;
		pickFor = id;
		picker.accept = accept;
		picker.value = '';
		picker.click();
	}

	function onPicked() {
		const files = Array.from(picker?.files ?? []);
		const id = pickFor;
		pickFor = null;
		const i = blocks.findIndex((x) => x.id === id);
		if (i < 0) return addFiles(files, blocks.length);
		addFiles(files, i + 1, blocks[i].url ? undefined : blocks[i].id);
	}

	function addEnd() {
		const last = blocks[blocks.length - 1];
		if (last && last.type === 'p' && !last.text) {
			focusLater(last.id, 0);
			return;
		}
		const nb = blk('p');
		set([...blocks, nb], [nb.id, 0]);
	}
</script>

<div
	class="nd scroll"
	class:nd-fileover={fileOver}
	role="region"
	aria-label="本文エディタ"
	onpaste={onPaste}
	ondragover={(e) => {
		if (!isFileDrag(e)) return;
		// ブロックの外（下の余白など）に落とすと末尾に入れる。
		e.preventDefault();
		e.dataTransfer!.dropEffect = 'copy';
		fileOver = true;
		const last = blocks.length - 1;
		if (!drop || drop.i !== last || !drop.after) drop = { i: last, after: true };
	}}
	ondragleave={(e) => {
		const to = e.relatedTarget as Node | null;
		if (!to || !(e.currentTarget as HTMLElement).contains(to)) {
			fileOver = false;
			if (drag == null) drop = null;
		}
	}}
	ondrop={(e) => {
		if (!isFileDrag(e)) return;
		e.preventDefault();
		drop = null;
		fileOver = false;
		addFiles(filesOf(e.dataTransfer), blocks.length);
	}}
>
	<input
		class="nd-picker"
		type="file"
		multiple
		tabindex="-1"
		aria-hidden="true"
		bind:this={picker}
		onchange={onPicked}
	/>
	<div class="nd-in">
		{#each blocks as b, i (b.id)}
			{@const sl = slash && slash.id === b.id ? slash : null}
			{@const items = sl ? slashList(sl.q) : []}
			{@const head = b.type === 'h1' || b.type === 'h2' || b.type === 'h3' || b.type === 'h4'}
			{@const tb = b.type === 'table' ? parseTable(b.text) : null}
			{@const okImg = b.type === 'img' && isMediaUrl(b.url || '')}
			{@const upName = uploading[b.id]}
			{@const yt = b.type === 'embed' ? youtubeOf(b.url) : null}
			{@const showCard =
				b.type === 'embed' && !yt && /^https?:\/\/\S+$/.test(b.url) && editingUrl !== b.id}
			<div
				class="nb nb-t-{b.type}"
				class:nb-first={i === 0}
				class:nb-dt={drop?.i === i && !drop.after}
				class:nb-db={drop?.i === i && drop.after}
				class:nb-dragging={drag === b.id}
				class:nb-active={menu?.id === b.id || !!sl}
				style="--gt: {GT[b.type]}"
				role="group"
				data-bid={b.id}
				ondragover={(e) => onDragOver(i, e)}
				ondrop={(e) => onDrop(i, e)}
			>
				<div class="nb-gut">
					<button class="nb-g" aria-label="下にブロックを追加" onclick={(e) => plus(i, e)}>
						<svg
							width="16"
							height="16"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg
						>
					</button>
					<button
						class="nb-g nb-drag"
						aria-label="ブロックメニュー（ドラッグで移動）"
						aria-haspopup="menu"
						aria-expanded={menu?.id === b.id}
						draggable="true"
						ondragstart={(e) => {
							try {
								e.dataTransfer!.effectAllowed = 'move';
								e.dataTransfer!.setData('text/plain', '');
							} catch {
								// 古いブラウザ
							}
							drag = b.id;
							drop = null;
							menu = null;
							slash = null;
						}}
						ondragend={() => ((drag = null), (drop = null))}
						onclick={(e) => toggleMenu(b.id, e)}
					>
						<svg width="14" height="18" viewBox="0 0 14 18" fill="currentColor" aria-hidden="true"
							><circle cx="4" cy="4" r="1.5"></circle><circle cx="10" cy="4" r="1.5"
							></circle><circle cx="4" cy="9" r="1.5"></circle><circle cx="10" cy="9" r="1.5"
							></circle><circle cx="4" cy="14" r="1.5"></circle><circle cx="10" cy="14" r="1.5"
							></circle></svg
						>
					</button>
				</div>

				<div class="nb-body">
					{#if isTextType(b.type)}
						<div class="nb-line" class:nb-q={b.type === 'quote'}>
							{#if b.type === 'ul' || b.type === 'ol'}<span class="nb-mk" aria-hidden="true"
									>{b.type === 'ul' ? '•' : `${olNums[i]}.`}</span
								>{/if}
							<textarea
								class="nb-in {head ? `nb-${b.type}` : 'nb-p'}"
								class:nb-al-center={b.type === 'p' && b.align === 'center'}
								class:nb-al-right={b.type === 'p' && b.align === 'right'}
								rows="1"
								aria-label={TYPE_LABEL[b.type]}
								placeholder={PH[b.type] ?? ''}
								value={b.text}
								oninput={(e) => onText(i, e)}
								onkeydown={(e) => onKey(i, e)}
								onfocus={() => onFocus(b.id)}
								onselect={() => showFmt(b.id)}
								onmouseup={() => setTimeout(() => showFmt(b.id))}
								onkeyup={() => showFmt(b.id)}
								onblur={() => fmt?.id === b.id && (fmt = null)}
								use:reg={b.id}></textarea>
							{#if b.type === 'quote'}
								<input
									class="nb-cite"
									type="text"
									aria-label="出典"
									placeholder="出典（任意）"
									value={b.cite}
									oninput={(e) => patch(i, { cite: e.currentTarget.value })}
								/>
							{/if}
						</div>
					{:else if b.type === 'code'}
						<div class="nb-code">
							<input
								class="nb-lang"
								type="text"
								aria-label="言語"
								placeholder="言語を入力"
								value={b.lang}
								oninput={(e) => patch(i, { lang: e.currentTarget.value.replace(/\s/g, '') })}
							/>
							<textarea
								class="nb-in nb-ct"
								rows="1"
								aria-label="コード"
								placeholder="コードを入力"
								spellcheck="false"
								value={b.text}
								oninput={(e) => onText(i, e)}
								onkeydown={(e) => onKey(i, e)}
								onfocus={() => onFocus(b.id)}
								use:reg={b.id}></textarea>
						</div>
					{:else if b.type === 'math'}
						<div class="nb-math">
							<span class="nb-math-l" aria-hidden="true">TeX</span>
							<textarea
								class="nb-in nb-ct"
								rows="1"
								aria-label="数式（TeX）"
								placeholder="例：\int_0^1 x^2\,dx = \frac{1}{3}"
								spellcheck="false"
								value={b.text}
								oninput={(e) => onText(i, e)}
								onkeydown={(e) => onKey(i, e)}
								onfocus={() => onFocus(b.id)}
								use:reg={b.id}></textarea>
							{#if b.text.trim()}
								<!-- KaTeX の出力（trust: false なので安全） -->
								<div class="nb-math-pv">{@html texHtml(b.text, true)}</div>
							{/if}
						</div>
					{:else if b.type === 'table' && tb}
						<div class="nb-table">
							<div class="nb-tscroll">
								<table>
									<thead>
										<tr>
											{#each tb.head as c, k (k)}
												<th
													><input
														class="nb-cell"
														data-cell="{b.id}:-1:{k}"
														aria-label="見出し {k + 1}列目"
														placeholder="見出し"
														value={c}
														style:text-align={tb.align[k] || null}
														oninput={(e) => editCell(i, tb, -1, k, e.currentTarget.value)}
														onkeydown={(e) => cellKey(i, tb, -1, k, e)}
														onfocus={() => (onFocus(b.id), (cell = { id: b.id, r: -1, c: k }))}
														use:regCell={{ id: b.id, first: k === 0 }}
													/></th
												>
											{/each}
										</tr>
									</thead>
									<tbody>
										{#each tb.rows as row, r (r)}
											<tr>
												{#each row as c, k (k)}
													<td
														><input
															class="nb-cell"
															data-cell="{b.id}:{r}:{k}"
															aria-label="{r + 1}行目 {k + 1}列目"
															value={c}
															style:text-align={tb.align[k] || null}
															oninput={(e) => editCell(i, tb, r, k, e.currentTarget.value)}
															onkeydown={(e) => cellKey(i, tb, r, k, e)}
															onfocus={() => (onFocus(b.id), (cell = { id: b.id, r, c: k }))}
														/></td
													>
												{/each}
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
							<div class="nb-tbar" role="toolbar" aria-label="表の操作">
								<!-- mousedown で入力欄のフォーカスを奪わない（どのセルが基準かを保つ） -->
								<button
									type="button"
									onmousedown={(e) => e.preventDefault()}
									onclick={() => tableOp(i, tb, 'row+')}>＋ 行</button
								>
								<button
									type="button"
									onmousedown={(e) => e.preventDefault()}
									onclick={() => tableOp(i, tb, 'col+')}>＋ 列</button
								>
								<button
									type="button"
									onmousedown={(e) => e.preventDefault()}
									onclick={() => tableOp(i, tb, 'row-')}
									disabled={!tb.rows.length}>− 行</button
								>
								<button
									type="button"
									onmousedown={(e) => e.preventDefault()}
									onclick={() => tableOp(i, tb, 'col-')}
									disabled={tb.head.length <= 1}>− 列</button
								>
								<span class="nb-tbar-h">選んでいるセルの下・右に追加 / そのセルの行・列を削除</span>
							</div>
						</div>
					{:else if b.type === 'img'}
						<figure class="nb-img">
							{#if okImg}
								{#if isVideoUrl(b.url)}
									<!-- svelte-ignore a11y_media_has_caption -->
									<video class="nb-video" src={b.url} controls playsinline preload="metadata"
									></video>
								{:else}
									<img src={b.url} alt={b.text} />
								{/if}
								<input
									class="nb-cap"
									type="text"
									aria-label="キャプション"
									placeholder="キャプションを追加"
									value={b.text}
									oninput={(e) => patch(i, { text: e.currentTarget.value })}
									onkeydown={(e) => onKey(i, e)}
									onfocus={() => onFocus(b.id)}
									use:reg={b.id}
								/>
								<input
									class="nb-url nb-url2"
									type="url"
									aria-label="画像・動画のURL"
									value={b.url}
									onchange={(e) => patch(i, { url: e.currentTarget.value.trim() })}
								/>
							{:else}
								<div class="nb-imgph" class:nb-up={!!upName}>
									<svg
										width="20"
										height="20"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="1.8"
										aria-hidden="true"
										><rect x="3" y="4.5" width="18" height="15" rx="2"></rect><circle
											cx="8.5"
											cy="9.5"
											r="1.6"
										></circle><path d="M21 16l-5-5-9 8.5"></path></svg
									>
									{#if upName}
										<span class="nb-uptext" role="status">「{upName}」をアップロード中…</span>
									{:else}
										<input
											class="nb-url"
											type="url"
											aria-label="画像・動画のURL"
											placeholder="画像・動画のURLを貼り付け・ドロップ（https://…）"
											value={b.url}
											onchange={(e) => patch(i, { url: e.currentTarget.value.trim() })}
											onkeydown={(e) => onKey(i, e)}
											onfocus={() => onFocus(b.id)}
											use:reg={b.id}
										/>
										<button
											class="nb-pick"
											type="button"
											onclick={() => openPicker(b.id, 'image/*,video/*')}>画像・動画を選ぶ</button
										>
									{/if}
								</div>
							{/if}
						</figure>
					{:else if b.type === 'embed'}
						{#if showCard}
							<button
								class="nb-lc"
								type="button"
								tabindex="-1"
								title="クリックして URL を編集"
								onclick={() => els.get(b.id)?.focus()}
							>
								<LinkCard href={b.url} link={false} />
							</button>
						{/if}
						<!-- カードを見せている間も、入力欄はキーボード移動のために残しておく（見えないだけ） -->
						<div class="nb-card" class:nb-sr={showCard}>
							<span class="nb-card-ic" aria-hidden="true"
								><svg
									width="18"
									height="18"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="1.8"
									><circle cx="12" cy="12" r="9"></circle><path
										d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z"
									></path></svg
								></span
							>
							<span class="nb-card-b">
								<input
									class="nb-url"
									type="url"
									aria-label="埋め込むURL"
									placeholder="URLを貼り付けるとカードで表示（https://…）"
									value={b.url}
									onchange={(e) => patch(i, { url: e.currentTarget.value.trim() })}
									onkeydown={(e) => onKey(i, e)}
									onfocus={() => {
										onFocus(b.id);
										editingUrl = b.id;
									}}
									onblur={() => {
										if (editingUrl === b.id) editingUrl = null;
									}}
									use:reg={b.id}
								/>
								{#if /^https?:\/\/\S+$/.test(b.url)}<span class="nb-card-h"
										>{yt ? 'YouTube（記事では再生できる形で表示）' : hostOf(b.url)}</span
									>{/if}
							</span>
						</div>
						{#if yt}
							<div class="nb-yt">
								<iframe
									src="https://www.youtube-nocookie.com/embed/{yt.id}{yt.start
										? `?start=${yt.start}`
										: ''}"
									title="YouTube 動画"
									allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
									referrerpolicy="strict-origin-when-cross-origin"
									allowfullscreen
								></iframe>
							</div>
						{/if}
					{:else if b.type === 'file'}
						<div class="nb-card" class:nb-up={!!upName}>
							<span class="nb-card-ext" aria-hidden="true">{extOf(b.url || b.text)}</span>
							<span class="nb-card-b">
								<input
									class="nb-url nb-fname"
									type="text"
									aria-label="ファイル名"
									placeholder="ファイル名（例：資料.pdf）"
									value={b.text}
									oninput={(e) => patch(i, { text: e.currentTarget.value })}
									onkeydown={(e) => onKey(i, e)}
									onfocus={() => onFocus(b.id)}
									use:reg={b.id}
								/>
								{#if upName}
									<span class="nb-uptext nb-furl" role="status">アップロード中…</span>
								{:else}
									<input
										class="nb-url nb-furl"
										type="url"
										aria-label="ファイルのURL"
										placeholder="ファイルのURL（https://…/資料.pdf）"
										value={b.url}
										onchange={(e) => patch(i, { url: e.currentTarget.value.trim() })}
										onkeydown={(e) => onKey(i, e)}
									/>
								{/if}
							</span>
							{#if !upName && !b.url}
								<button class="nb-pick" type="button" onclick={() => openPicker(b.id, '')}
									>ファイルを選ぶ</button
								>
							{/if}
						</div>
					{:else if b.type === 'toc'}
						<div class="nb-toc">
							<span class="nb-toc-t">目次</span>
							{#if !heads.length}<span class="nb-toc-e"
									>見出しを追加すると、ここに目次が表示されます</span
								>{/if}
							<ol>
								{#each heads as t (t.anchor)}<li class:toc-2={t.level === 2}>{t.text}</li>{/each}
							</ol>
						</div>
					{:else if b.type === 'hr'}
						<div class="nb-hr" aria-hidden="true"><span></span></div>
					{/if}

					{#if sl}
						<div
							class="nmenu"
							class:nmenu-up={sl.up}
							role="listbox"
							aria-label="ブロックを挿入"
							style="--mh: {sl.max}px"
						>
							<div class="nm-h">ブロック</div>
							{#each items as it, k (it[0])}
								{@const on = k === Math.min(sl.idx, items.length - 1)}
								<button
									class="nm-i"
									class:nm-on={on}
									role="option"
									aria-selected={on}
									tabindex="-1"
									onmousedown={(e) => {
										e.preventDefault();
										pick(i, it[0]);
									}}
									><span class="nm-ic" aria-hidden="true">{it[2]}</span><span class="nm-t"
										><span class="nm-l">{it[1]}</span><span class="nm-d">{it[3]}</span></span
									></button
								>
							{/each}
							{#if !items.length}<div class="nm-none">該当するブロックがありません</div>{/if}
						</div>
					{/if}

					{#if menu?.id === b.id}
						<button class="nback" aria-label="メニューを閉じる" onclick={() => (menu = null)}
						></button>
						<div
							class="nmenu nmenu-act"
							class:nmenu-up={menu.up}
							role="menu"
							aria-label="ブロックの操作"
							style="--mh: {menu.max}px"
						>
							<button
								class="nm-a"
								role="menuitem"
								disabled={i === 0}
								onclick={() => move(i, i - 1)}
							>
								<svg
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="1.8"
									aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"></path></svg
								>上へ移動
							</button>
							<button
								class="nm-a"
								role="menuitem"
								disabled={i === blocks.length - 1}
								onclick={() => move(i, i + 1)}
							>
								<svg
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="1.8"
									aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"></path></svg
								>下へ移動
							</button>
							<button class="nm-a" role="menuitem" onclick={() => dup(i)}>
								<svg
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="1.8"
									aria-hidden="true"
									><rect x="8" y="8" width="12" height="12" rx="2"></rect><path
										d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"
									></path></svg
								>複製
							</button>
							<button class="nm-a nm-del" role="menuitem" onclick={() => del(i)}>
								<svg
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="1.8"
									aria-hidden="true"><path d="M4 7h16M10 7V4.5h4V7M6.5 7l1 13h9l1-13"></path></svg
								>削除
							</button>
							<div class="nm-sep" aria-hidden="true"></div>
							{#if b.type === 'p'}
								<div class="nm-h">配置</div>
								<div class="nm-al">
									{#each ALIGNS as [al, label, d] (label)}
										{@const on = (b.align || '') === al}
										<button
											class="nm-alb"
											class:nm-alb-on={on}
											role="menuitemradio"
											aria-checked={on}
											aria-label={label}
											onclick={() => {
												menu = null;
												patch(i, { align: al });
											}}
											><svg
												width="16"
												height="16"
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												stroke-width="2"
												stroke-linecap="round"
												aria-hidden="true"><path {d}></path></svg
											></button
										>
									{/each}
								</div>
								<div class="nm-sep" aria-hidden="true"></div>
							{/if}
							<div class="nm-h">ブロックの種類を変更</div>
							<div class="nm-conv">
								{#each DEFS as t (t[0])}
									<button class="nm-a" role="menuitem" onclick={() => convertTo(i, t[0])}
										><span class="nm-ic nm-ic-s" aria-hidden="true">{t[2]}</span>{t[1]}</button
									>
								{/each}
							</div>
						</div>
					{/if}
				</div>
			</div>
		{/each}
		<button class="nd-add" onclick={addEnd}>
			<svg
				width="16"
				height="16"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg
			>クリックしてブロックを追加
		</button>
	</div>
	{#if fmt}
		{@const fi = blocks.findIndex((x) => x.id === fmt!.id)}
		<!-- mousedown を止めて、テキストエリアの選択を保ったまま押せるようにする -->
		<div
			class="fmt"
			class:fmt-below={fmt.below}
			style="left: {fmt.x}px; top: {fmt.y}px"
			role="toolbar"
			aria-label="文字の書式"
			tabindex="-1"
			onmousedown={(e) => e.preventDefault()}
		>
			{#each FMT_KEYS as k (k)}
				<button
					type="button"
					class="fmt-b fmt-{k}"
					class:fmt-on={fmt.on.includes(k)}
					aria-pressed={fmt.on.includes(k)}
					title="{FMT[k][3]}（{FMT[k][4]}）"
					aria-label={FMT[k][3]}
					onclick={() => fi >= 0 && format(fi, k)}
				>
					{#if k === 'b'}B{:else if k === 'i'}<i>I</i>{:else if k === 's'}<s>S</s
						>{:else if k === 'c'}<svg
							width="16"
							height="16"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							aria-hidden="true"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5"></path></svg
						>{:else}<svg
							width="16"
							height="16"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							aria-hidden="true"
							><path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"></path><path
								d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"
							></path></svg
						>{/if}
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}
	@media (max-width: 900px) {
		.scroll {
			overflow: visible;
		}
	}
	.nd {
		padding: 32px 28px 48px 4px;
	}
	.fmt {
		position: fixed;
		z-index: 60;
		display: flex;
		gap: 2px;
		padding: 4px;
		border-radius: 8px;
		background: #1e1b17;
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22);
		transform: translate(-50%, -100%);
		animation: fmt-in 0.12s ease-out;
	}
	.fmt-below {
		transform: translate(-50%, 0);
	}
	@keyframes fmt-in {
		from {
			opacity: 0;
		}
	}
	.fmt-b {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 32px;
		height: 30px;
		padding: 0 6px;
		border-radius: 5px;
		color: #efe9df;
		font-size: 15px;
		font-weight: 700;
		line-height: 1;
		font-family: Georgia, 'Times New Roman', serif;
	}
	.fmt-b:hover {
		background: rgba(255, 255, 255, 0.12);
	}
	.fmt-on {
		color: #f5c542;
		background: rgba(255, 255, 255, 0.08);
	}
	.fmt-b i {
		font-style: italic;
		font-weight: 600;
	}
	.nd-in {
		max-width: 720px;
		margin: 0 auto;
	}
	.nb {
		position: relative;
		display: flex;
		align-items: flex-start;
		margin: 2px 0;
		border-radius: 4px;
	}
	.nb-first {
		margin-top: 0;
	}
	.nb-t-h1 {
		margin-top: 26px;
	}
	.nb-t-h2 {
		margin-top: 20px;
	}
	.nb-t-h3 {
		margin-top: 14px;
	}
	.nb-t-h4 {
		margin-top: 10px;
	}
	.nb-t-math,
	.nb-t-table {
		margin-top: 8px;
		margin-bottom: 8px;
	}
	.nb-t-code,
	.nb-t-img,
	.nb-t-quote {
		margin-top: 8px;
		margin-bottom: 8px;
	}
	.nb-gut {
		flex: none;
		width: 54px;
		display: flex;
		justify-content: flex-end;
		padding: var(--gt, 3px) 4px 0 0;
		opacity: 0;
		transition: opacity 0.12s;
	}
	.nb:hover .nb-gut,
	.nb-active .nb-gut,
	.nb-gut:focus-within {
		opacity: 1;
	}
	@media (hover: none) {
		.nb-gut {
			opacity: 1;
		}
	}
	.nb-g {
		width: 24px;
		height: 28px;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: #9b9384;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
	}
	.nb-g:hover {
		background: #efebe4;
		color: #3d372e;
	}
	.nb-drag {
		cursor: grab;
	}
	.nb-drag:active {
		cursor: grabbing;
	}
	.nb-body {
		flex: 1;
		min-width: 0;
		position: relative;
	}
	.nb-line {
		display: flex;
		align-items: flex-start;
		gap: 2px;
	}
	.nb-q {
		border-left: 3px solid #1e1b17;
		padding-left: 14px;
	}
	.nb-mk {
		flex: none;
		min-width: 24px;
		text-align: center;
		font-size: 16px;
		line-height: 1.7;
		padding: 3px 0;
		color: #1e1b17;
	}
	.nb-in {
		display: block;
		width: 100%;
		font: inherit;
		color: #1e1b17;
		background: transparent;
		border: 0;
		outline: none;
		resize: none;
		overflow: hidden;
		padding: 3px 2px;
		margin: 0;
		min-height: 0;
	}
	.nb-in::placeholder {
		color: #a39a8b;
	}
	.nb-in:not(:focus)::placeholder {
		color: transparent;
	}
	.nb-p {
		font-size: 16px;
		line-height: 1.7;
	}
	.nb-h1 {
		font-size: 30px;
		font-weight: 900;
		line-height: 1.3;
		color: var(--color-pine);
	}
	.nb-h2 {
		font-size: 23px;
		font-weight: 900;
		line-height: 1.35;
		color: var(--color-pine);
	}
	.nb-h3 {
		font-size: 19px;
		font-weight: 700;
		line-height: 1.4;
		color: var(--color-pine);
	}
	.nb-h4 {
		font-size: 16.5px;
		font-weight: 700;
		line-height: 1.5;
		color: #3d372e;
	}
	.nb-math {
		position: relative;
		background: #f4f1eb;
		border-radius: 6px;
		padding: 30px 16px 14px;
	}
	.nb-math-l {
		position: absolute;
		top: 8px;
		left: 16px;
		font-family: var(--font-display);
		font-size: 12px;
		font-weight: 700;
		color: #6b6458;
	}
	.nb-math-pv {
		margin-top: 10px;
		padding: 12px;
		border-radius: 6px;
		background: #fff;
		overflow-x: auto;
	}
	.nb-math-pv :global(.katex-display) {
		margin: 0;
	}
	.nb-tscroll {
		overflow-x: auto;
		border-radius: 8px;
		/* セルの背景で隠れないよう、影ではなく枠線で囲む */
		border: 1px solid #e2dbcf;
	}
	.nb-table table {
		width: 100%;
		border-collapse: collapse;
	}
	.nb-table th,
	.nb-table td {
		padding: 0;
		border-bottom: 1px solid #e2dbcf;
		min-width: 110px;
	}
	.nb-table th + th,
	.nb-table td + td {
		border-left: 1px solid #e2dbcf;
	}
	.nb-table tbody tr:last-child td {
		border-bottom: 0;
	}
	.nb-table th {
		background: #f7f3ec;
	}
	.nb-cell {
		display: block;
		width: 100%;
		padding: 9px 12px;
		border: 0;
		background: transparent;
		font: inherit;
		font-size: 15px;
		color: inherit;
		outline: none;
	}
	.nb-table th .nb-cell {
		font-weight: 700;
		color: var(--color-pine);
	}
	.nb-cell:focus {
		background: #fff;
		box-shadow: inset 0 0 0 1.5px var(--color-pine);
	}
	.nb-tbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-top: 6px;
	}
	.nb-tbar button {
		padding: 3px 10px;
		border-radius: 999px;
		border: 1px solid #e2dbcf;
		background: #fff;
		font-size: 12px;
		font-weight: 700;
		color: #3d372e;
		cursor: pointer;
	}
	.nb-tbar button:hover:not(:disabled) {
		border-color: var(--color-pine);
	}
	.nb-tbar button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.nb-tbar-h {
		font-size: 11.5px;
		color: #6b6458;
	}
	.nb-code {
		position: relative;
		background: #f4f1eb;
		border-radius: 6px;
		padding: 30px 16px 14px;
	}
	.nb-lang {
		position: absolute;
		top: 6px;
		left: 10px;
		width: 140px;
		font-family: var(--font-display);
		font-size: 12px;
		font-weight: 700;
		color: #6b6458;
		background: transparent;
		border: 0;
		border-radius: 4px;
		padding: 3px 6px;
		outline: none;
	}
	.nb-lang:hover,
	.nb-lang:focus {
		background: #eae4da;
	}
	.nb-ct {
		font-family: 'JetBrains Mono', ui-monospace, monospace;
		font-size: 14px;
		line-height: 1.7;
		white-space: pre;
		overflow-x: auto;
		tab-size: 2;
	}
	.nb-img {
		margin: 0;
	}
	.nb-img img {
		display: block;
		max-width: 100%;
		border-radius: 4px;
	}
	.nb-video {
		display: block;
		width: 100%;
		max-height: 60vh;
		border-radius: 4px;
		background: #000;
	}
	.nb-lc {
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		background: none;
		text-align: left;
		font: inherit;
		cursor: text;
	}
	.nb-lc :global(.lc) {
		margin: 0;
	}
	/* 見えないが、フォーカスはできる */
	.nb-sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.nb-yt {
		position: relative;
		margin-top: 8px;
		aspect-ratio: 16 / 9;
		border-radius: 6px;
		overflow: hidden;
		background: #000;
	}
	.nb-yt iframe {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		border: 0;
	}
	.nb-imgph {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 14px 16px;
		border-radius: 6px;
		background: #f4f1eb;
		color: #6b6458;
	}
	.nb-url {
		flex: 1;
		min-width: 0;
		font: inherit;
		font-size: 14px;
		color: #1e1b17;
		background: transparent;
		border: 0;
		outline: none;
		min-height: 28px;
	}
	.nb-url::placeholder {
		color: #8a8274;
	}
	.nd-picker {
		display: none;
	}
	.nd-fileover {
		background: rgba(30, 77, 60, 0.04);
	}
	.nb-pick {
		flex: none;
		font: inherit;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--color-pine);
		background: #fff;
		border: 1px solid #d9d2c5;
		border-radius: 6px;
		padding: 4px 10px;
		cursor: pointer;
	}
	.nb-pick:hover {
		background: var(--color-cream);
	}
	.nb-uptext {
		flex: 1;
		min-width: 0;
		font-size: 14px;
		color: #6b6458;
		min-height: 28px;
		display: flex;
		align-items: center;
	}
	.nb-up {
		animation: nb-pulse 1.2s ease-in-out infinite;
	}
	@keyframes nb-pulse {
		50% {
			opacity: 0.55;
		}
	}
	.nb-url2 {
		display: block;
		width: 100%;
		margin-top: 4px;
		font-size: 12px;
		color: #6b6458;
		opacity: 0;
		transition: opacity 0.12s;
	}
	.nb-img:hover .nb-url2,
	.nb-url2:focus {
		opacity: 1;
	}
	.nb-cap {
		display: block;
		width: 100%;
		margin-top: 6px;
		font: inherit;
		font-size: 13px;
		color: #6b6458;
		background: transparent;
		border: 0;
		outline: none;
		text-align: center;
		padding: 2px;
	}
	.nb-cap::placeholder {
		color: #b5ad9f;
	}
	.nb-al-center {
		text-align: center;
	}
	.nb-al-right {
		text-align: right;
	}
	.nb-q {
		flex-direction: column;
		align-items: stretch;
		gap: 0;
	}
	.nb-cite {
		display: block;
		width: 100%;
		font: inherit;
		font-size: 13px;
		color: #6b6458;
		background: transparent;
		border: 0;
		outline: none;
		padding: 2px 2px 4px;
	}
	.nb-cite::placeholder {
		color: #b5ad9f;
	}
	/* 出典が空のときは、そのブロックを編集している間だけ欄を見せる */
	.nb-cite:placeholder-shown {
		opacity: 0;
		height: 0;
		padding: 0;
		transition: opacity 0.15s;
	}
	.nb:focus-within .nb-cite:placeholder-shown {
		opacity: 1;
		height: auto;
		padding: 2px 2px 4px;
	}
	.nb-card {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 14px;
		border-radius: 8px;
		background: #fff;
		box-shadow: inset 0 0 0 1px #e2dbcf;
	}
	.nb-card:focus-within {
		box-shadow: inset 0 0 0 1.5px var(--color-pine);
	}
	.nb-card-ic,
	.nb-card-ext {
		flex: none;
		width: 40px;
		height: 40px;
		border-radius: 8px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}
	.nb-card-ic {
		background: var(--color-cream);
		color: var(--color-pine);
	}
	.nb-card-ext {
		background: var(--color-pine);
		color: var(--color-cream);
		font-family: var(--font-display);
		font-size: 10.5px;
		font-weight: 700;
	}
	.nb-card-b {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.nb-card-h {
		font-size: 12px;
		color: #6b6458;
	}
	.nb-fname {
		font-weight: 700;
	}
	.nb-furl {
		font-size: 12px;
		color: #6b6458;
	}
	.nb-toc {
		padding: 14px 18px;
		border-radius: 8px;
		background: #f7f3ec;
		font-size: 14px;
	}
	.nb-toc-t {
		display: block;
		font-weight: 900;
		color: var(--color-pine);
		margin-bottom: 4px;
	}
	.nb-toc-e {
		font-size: 13px;
		color: #8a8274;
	}
	.nb-toc ol {
		list-style: none;
		margin: 0;
		padding: 0;
		color: #3d372e;
	}
	.nb-toc li {
		line-height: 1.7;
	}
	.nb-toc .toc-2 {
		padding-left: 1.2em;
		font-size: 13px;
	}
	.nm-al {
		display: flex;
		gap: 4px;
		padding: 2px 6px 4px;
	}
	.nm-alb {
		width: 36px;
		height: 30px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: #3d372e;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}
	.nm-alb:hover {
		background: #f1ede6;
	}
	.nm-alb-on,
	.nm-alb-on:hover {
		background: var(--color-pine);
		color: var(--color-cream);
	}
	.nb-hr {
		padding: 12px 2px;
	}
	.nb-hr span {
		display: block;
		height: 1px;
		background: var(--color-line);
	}
	.nb-dt::before,
	.nb-db::after {
		content: '';
		position: absolute;
		left: 54px;
		right: 0;
		height: 3px;
		border-radius: 2px;
		background: #7fa7e0;
	}
	.nb-dt::before {
		top: -3px;
	}
	.nb-db::after {
		bottom: -3px;
	}
	.nb-dragging {
		opacity: 0.4;
	}
	.nmenu {
		position: absolute;
		left: 0;
		top: 100%;
		margin-top: 4px;
		z-index: 30;
		width: 260px;
		max-height: min(300px, var(--mh, 300px));
		overflow-y: auto;
		overscroll-behavior: contain;
		background: #fff;
		border-radius: 8px;
		box-shadow:
			0 0 0 1px rgb(15 15 15 / 0.07),
			0 10px 28px -8px rgb(15 15 15 / 0.28);
		padding: 4px;
	}
	.nmenu-up {
		top: auto;
		bottom: 100%;
		margin-top: 0;
		margin-bottom: 4px;
	}
	.nmenu-act {
		top: 30px;
		left: -6px;
		width: 224px;
		max-height: min(340px, var(--mh, 340px));
	}
	.nmenu-act.nmenu-up {
		top: auto;
		bottom: calc(100% - 2px);
	}
	.nm-h {
		font-size: 10.5px;
		font-weight: 700;
		letter-spacing: 0.04em;
		color: #6b6458;
		padding: 6px 8px 3px;
	}
	.nm-i {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		border: 0;
		background: transparent;
		border-radius: 6px;
		padding: 3px 6px;
		min-height: 36px;
		text-align: left;
		cursor: pointer;
		font: inherit;
		color: var(--color-ink);
	}
	.nm-i:hover,
	.nm-on {
		background: #f1ede6;
	}
	.nm-ic {
		flex: none;
		width: 28px;
		height: 28px;
		border-radius: 5px;
		background: #fff;
		box-shadow: inset 0 0 0 1px #e2dbcf;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-family: var(--font-display);
		font-size: 11.5px;
		font-weight: 700;
		color: #3d372e;
	}
	.nm-ic-s {
		width: 20px;
		height: 20px;
		font-size: 9.5px;
		border-radius: 4px;
	}
	.nm-t {
		display: flex;
		flex-direction: column;
		line-height: 1.35;
	}
	.nm-l {
		font-size: 13px;
		font-weight: 500;
	}
	.nm-d {
		font-size: 11px;
		color: #6b6458;
	}
	.nm-none {
		padding: 10px 8px;
		font-size: 13px;
		color: #6b6458;
	}
	.nm-a {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		border: 0;
		background: transparent;
		border-radius: 6px;
		padding: 0 8px;
		min-height: 32px;
		text-align: left;
		cursor: pointer;
		font: inherit;
		font-size: 13px;
		color: var(--color-ink);
	}
	.nm-a svg {
		width: 14px;
		height: 14px;
		flex: none;
	}
	.nm-conv {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0 2px;
	}
	.nm-conv .nm-a {
		font-size: 12px;
		padding: 0 6px;
		gap: 6px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.nm-a:hover {
		background: #f1ede6;
	}
	.nm-a:disabled {
		opacity: 0.35;
		cursor: default;
		background: transparent;
	}
	.nm-del {
		color: var(--color-warn);
	}
	.nm-sep {
		height: 1px;
		background: #eee9e1;
		margin: 4px;
	}
	.nback {
		position: fixed;
		inset: 0;
		z-index: 25;
		background: transparent;
		border: 0;
		padding: 0;
		cursor: default;
	}
	.nd-add {
		display: flex;
		align-items: center;
		gap: 8px;
		width: calc(100% - 54px);
		margin: 10px 0 0 54px;
		min-height: 44px;
		padding: 0 4px;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: #a39a8b;
		font: inherit;
		font-size: 14px;
		cursor: text;
		text-align: left;
	}
	.nd-add:hover {
		color: var(--color-muted);
		background: #faf8f4;
	}
</style>
