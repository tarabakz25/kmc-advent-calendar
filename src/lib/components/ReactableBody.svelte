<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { page } from '$app/state';
	import type { ViewBlock } from '#lib/markdown.ts';
	import {
		REACTION_COLOR,
		REACTIONS,
		type ReactionEmoji,
		type ReactionGroup
	} from '#lib/reactions.ts';
	import Avatar from './Avatar.svelte';
	import Markdown from './Markdown.svelte';

	/**
	 * 記事本文に、文字単位のリアクション（絵文字のラベル）を重ねる。
	 * ログインした人が本文を右クリックすると絵文字を選べ、その文字の上にラベルが立つ。
	 * 位置は「本文の何ブロック目（`.md` の子要素）の、何文字目か」で持つので、
	 * 画面幅が変わって折り返しが変わっても同じ文字に付いてくる。
	 * ラベルを押すと、付けた人のアイコンが出る（ログインしている人だけ）。
	 * ラベルは文字に重なるので、ふだんは小さなドットにしておく。ラベルが画面の中央を通ったら
	 * 1回だけ大きく出して、2秒見せてからドットに戻す。右下のボタンで、全部をラベルのまま出せる。
	 * `reactions` が null なら（下書き・公開日前）、ふつうの本文として出す。
	 */
	let {
		view,
		reactions,
		cal,
		day,
		loggedIn,
		loginHref
	}: {
		view: ViewBlock[];
		reactions: ReactionGroup[] | null;
		cal: number;
		day: number;
		loggedIn: boolean;
		loginHref: string;
	} = $props();

	let groups = $derived<ReactionGroup[]>(reactions ? [...reactions] : []);

	let root = $state<HTMLDivElement>();
	/**
	 * `x` は文字の中心、`y` は文字の上端、`h` は文字の高さ（本文の左上から）。
	 * `o` は同じ文字に付いた絵文字の並び（0 が真ん中。-0.5, 0.5 のように左右に振る）。
	 */
	type Placed = { key: string; x: number; y: number; h: number; o: number; g: ReactionGroup };
	let placed = $state<Placed[]>([]);

	type Picker = { block: number; offset: number; x: number; y: number };
	let picker = $state<Picker | null>(null);
	let pickerEl = $state<HTMLDivElement>();
	/** 付けた人を見ているラベル（`Placed.key`）。 */
	let whoKey = $state<string | null>(null);
	let whoEl = $state<HTMLDivElement>();
	const who = $derived(placed.find((p) => p.key === whoKey) ?? null);
	/** 右クリックの前から文字を選んでいたか（選んでいたら、コピーできるようブラウザのメニューを残す）。 */
	let selectedBefore = false;
	/** ドットにせず、全部をラベルのまま出す。選んだ人は次に来たときもそのまま。 */
	let always = $state(false);
	const ALWAYS_KEY = 'reactions-always';
	/** いま大きく出しているラベル（`Placed.key`）。 */
	const popping = new SvelteSet<string>();
	/** 一度大きく出したラベル。同じページを見ている間は、もう出さない。 */
	const seen = new Set<string>();
	const popTimers = new Map<string, ReturnType<typeof setTimeout>>();
	/** 大きくなるアニメーション（0.45 秒）と、そのあと見せておく 2 秒。 */
	const POP_MS = 450 + 2000;
	const viewer = $derived(
		(page.data as { viewer?: { name: string; image: string | null } | null }).viewer ?? null
	);
	let busy = $state(false);
	let err = $state('');
	let errTimer: ReturnType<typeof setTimeout> | undefined;

	/** ラベルを横に並べるときの間隔（px）。 */
	const STEP = 32;

	function md(): HTMLElement | null {
		return root?.querySelector(':scope > .md') ?? null;
	}

	function textNodes(el: Element): Text[] {
		const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		const out: Text[] = [];
		for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n as Text);
		return out;
	}

	/** 1文字分の矩形。改行や折りたたまれた空白など、幅のないものは null。 */
	function charRect(node: Text, i: number): DOMRect | null {
		if (i < 0 || i >= node.length) return null;
		const r = document.createRange();
		r.setStart(node, i);
		r.setEnd(node, Math.min(node.length, i + 1));
		for (const rect of r.getClientRects()) if (rect.width > 0 && rect.height > 0) return rect;
		return null;
	}

	/** ブロック番号・文字位置から、その文字の矩形を探す。本文が編集されて短くなっていたら最後の文字に付ける。 */
	function rectOf(block: number, offset: number): DOMRect | null {
		const el = md()?.children[block];
		if (!el) return null;
		const nodes = textNodes(el);
		let rest = offset;
		for (const n of nodes) {
			if (rest < n.length) return charRect(n, rest) ?? charRect(n, rest - 1);
			rest -= n.length;
		}
		for (let k = nodes.length - 1; k >= 0; k--) {
			const n = nodes[k];
			for (let i = n.length - 1; i >= 0; i--) {
				const r = charRect(n, i);
				if (r) return r;
			}
		}
		return null;
	}

	function caretAt(x: number, y: number): { node: Node; offset: number } | null {
		const d = document as Document & {
			caretPositionFromPoint?: (
				x: number,
				y: number
			) => { offsetNode: Node; offset: number } | null;
			caretRangeFromPoint?: (x: number, y: number) => Range | null;
		};
		if (d.caretPositionFromPoint) {
			const p = d.caretPositionFromPoint(x, y);
			return p ? { node: p.offsetNode, offset: p.offset } : null;
		}
		const r = d.caretRangeFromPoint?.(x, y);
		return r ? { node: r.startContainer, offset: r.startOffset } : null;
	}

	/** 右クリックした点の文字を、ブロック番号・文字位置にする。文字の上でなければ null。 */
	function posAt(x: number, y: number): { block: number; offset: number } | null {
		const host = md();
		const c = caretAt(x, y);
		if (!host || !c || c.node.nodeType !== Node.TEXT_NODE) return null;
		const node = c.node as Text;
		// キャレットは文字と文字の間を指すので、クリックした点を含む側の文字を選ぶ。
		let i = -1;
		for (const k of [c.offset, c.offset - 1]) {
			const r = charRect(node, k);
			if (r && x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 2 && y <= r.bottom + 2) {
				i = k;
				break;
			}
		}
		if (i < 0) return null;
		let block: Element | null = node.parentElement;
		while (block && block.parentElement !== host) block = block.parentElement;
		if (!block) return null;
		let offset = 0;
		for (const n of textNodes(block)) {
			if (n === node) break;
			offset += n.length;
		}
		return { block: [...host.children].indexOf(block), offset: offset + i };
	}

	function layout() {
		if (!root) return;
		const base = root.getBoundingClientRect();
		const at = new Map<string, ReactionGroup[]>();
		for (const g of groups) {
			const k = `${g.block}:${g.offset}`;
			at.set(k, [...(at.get(k) ?? []), g]);
		}
		const out: Placed[] = [];
		for (const [k, list] of at) {
			const [block, offset] = k.split(':').map(Number);
			const r = rectOf(block, offset);
			if (!r) continue;
			list.forEach((g, i) =>
				out.push({
					key: `${k}:${g.emoji}`,
					x: r.left + r.width / 2 - base.left,
					o: i - (list.length - 1) / 2,
					y: r.top - base.top,
					h: r.height,
					g
				})
			);
		}
		placed = out;
	}

	$effect(() => {
		// 本文・リアクションが変わったら置き直す（DOM の更新後に走る）。
		void view;
		void groups.length;
		for (const g of groups) void g.count;
		layout();
	});

	onMount(() => {
		const ro = new ResizeObserver(() => layout());
		if (root) ro.observe(root);
		document.fonts?.ready.then(() => layout());
		const loading = () => document.querySelector('.ld:not(.leaving)');
		const wait = setInterval(() => {
			if (loading()) return;
			clearInterval(wait);
			startWatching();
		}, 100);
		try {
			always = localStorage.getItem(ALWAYS_KEY) === '1';
		} catch {
			// ストレージが使えなければ、毎回ドットで出す。
		}
		return () => {
			ro.disconnect();
			clearInterval(wait);
			io?.disconnect();
			for (const t of popTimers.values()) clearTimeout(t);
		};
	});

	/** ラベルを1回大きく出して、2秒後にドットに戻す。 */
	function pop(key: string) {
		seen.add(key);
		popping.add(key);
		clearTimeout(popTimers.get(key));
		popTimers.set(
			key,
			setTimeout(() => {
				popping.delete(key);
				popTimers.delete(key);
			}, POP_MS)
		);
	}

	// 画面の上下 40% を除いた、真ん中の帯にラベルが入ったら大きく出す。
	// ページを開いたときの読み込み画面（`.ld`）の裏で終わらないよう、それが消え始めてから見はじめる。
	let io: IntersectionObserver | null = null;
	const keyOf = new WeakMap<Element, string>();
	const watched = new Set<HTMLElement>();
	function startWatching() {
		io = new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					const k = keyOf.get(e.target);
					if (e.isIntersecting && k && !seen.has(k)) pop(k);
				}
			},
			{ rootMargin: '-40% 0px -40% 0px' }
		);
		for (const el of watched) io.observe(el);
	}
	function watchCenter(el: HTMLElement, key: string) {
		keyOf.set(el, key);
		watched.add(el);
		io?.observe(el);
		return {
			update: (k: string) => keyOf.set(el, k),
			destroy: () => {
				watched.delete(el);
				io?.unobserve(el);
			}
		};
	}

	function onMenu(e: MouseEvent) {
		if (!reactions || !loggedIn) return;
		// リンク・画像・数式・選択中の文字などは、ブラウザのメニュー（コピーなど）を残す。
		const t = e.target as Element | null;
		if (!t?.closest('.md') || t.closest('a, img, video, iframe, button, .katex')) return;
		// Mac では右クリックした単語が自動で選ばれるので、その選択は無視する（前から選んでいたときだけ残す）。
		if (e.shiftKey || selectedBefore) return;
		const pos = posAt(e.clientX, e.clientY);
		if (!pos || pos.block < 0) return;
		const r = rectOf(pos.block, pos.offset);
		if (!r || !root) return;
		e.preventDefault();
		window.getSelection()?.removeAllRanges();
		whoKey = null;
		const base = root.getBoundingClientRect();
		picker = { ...pos, x: r.left + r.width / 2 - base.left, y: r.top - base.top };
	}

	function onDown(e: PointerEvent) {
		if (e.button === 2) selectedBefore = !(window.getSelection()?.isCollapsed ?? true);
	}

	$effect(() => {
		if (picker && pickerEl) pickerEl.querySelector('button')?.focus({ preventScroll: true });
	});

	// ピッカー・付けた人の一覧は、外を押すか Esc で閉じる。
	$effect(() => {
		if (!picker && !whoKey) return;
		const close = (e: Event) => {
			if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
			if (e.type === 'pointerdown') {
				const t = e.target as Element;
				if (pickerEl?.contains(t) || whoEl?.contains(t) || t.closest?.('.rx-label')) return;
			}
			picker = null;
			whoKey = null;
		};
		window.addEventListener('pointerdown', close, true);
		window.addEventListener('keydown', close);
		return () => {
			window.removeEventListener('pointerdown', close, true);
			window.removeEventListener('keydown', close);
		};
	});

	/** ピッカーをはみ出させないよう、左右の位置を本文の幅に収める。 */
	const pickerX = $derived.by(() => {
		if (!picker || !root) return 0;
		const half = (REACTIONS.length * 40 + 12) / 2;
		return Math.max(half, Math.min(root.clientWidth - half, picker.x));
	});

	/** 付けた人の一覧の左右の位置（本文の幅に収める）。 */
	const whoX = $derived.by(() => {
		if (!who || !root) return 0;
		const half = 130;
		return Math.max(half, Math.min(root.clientWidth - half, who.x + who.o * STEP));
	});

	function toggleAlways() {
		always = !always;
		try {
			localStorage.setItem(ALWAYS_KEY, always ? '1' : '0');
		} catch {
			// 覚えておけなくても、この画面では切り替わる。
		}
	}

	function showErr(msg: string) {
		clearTimeout(errTimer);
		err = msg;
		errTimer = setTimeout(() => (err = ''), 3000);
	}

	/** 開発中の `?today=` をサーバーにも渡す（本番では無視される）。 */
	function apiUrl() {
		const today = page.url.searchParams.get('today');
		return today ? `/api/reactions?today=${encodeURIComponent(today)}` : '/api/reactions';
	}

	async function send(method: 'POST' | 'DELETE', body: Record<string, unknown>) {
		const res = await fetch(apiUrl(), {
			method,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ cal, day, ...body })
		});
		if (!res.ok) {
			const msg = await res
				.json()
				.then((d: { message?: string }) => d.message)
				.catch(() => null);
			throw new Error(msg || 'うまくいきませんでした。もう一度お試しください。');
		}
		return res.status === 204 ? null : res.json();
	}

	async function add(block: number, offset: number, emoji: ReactionEmoji) {
		if (busy) return;
		busy = true;
		try {
			const r: { id: number } = await send('POST', { block, offset, emoji });
			const me = viewer ? [{ ...viewer, mine: true }] : [];
			const g = groups.find((x) => x.block === block && x.offset === offset && x.emoji === emoji);
			if (g) {
				if (g.mine === null) {
					g.count++;
					g.users = g.users ? [...g.users, ...me] : null;
				}
				g.mine = r.id;
				groups = [...groups];
			} else groups = [...groups, { block, offset, emoji, count: 1, mine: r.id, users: me }];
			// 付けたところを見せてから、ドットに戻す。
			pop(`${block}:${offset}:${emoji}`);
		} catch (e) {
			showErr((e as Error).message);
		} finally {
			busy = false;
		}
	}

	async function remove(g: ReactionGroup) {
		if (busy || g.mine === null) return;
		busy = true;
		try {
			await send('DELETE', { id: g.mine });
			groups = groups
				.map((x) =>
					x === g
						? {
								...x,
								count: x.count - 1,
								mine: null,
								users: x.users?.filter((u) => !u.mine) ?? null
							}
						: x
				)
				.filter((x) => x.count > 0);
		} catch (e) {
			showErr((e as Error).message);
		} finally {
			busy = false;
		}
	}

	function choose(emoji: ReactionEmoji) {
		if (!picker) return;
		const { block, offset } = picker;
		picker = null;
		add(block, offset, emoji);
	}
</script>

<div
	class="rx"
	class:always
	bind:this={root}
	oncontextmenu={onMenu}
	onpointerdown={onDown}
	role="presentation"
>
	<Markdown {view} />

	{#each placed as p (p.key)}
		<button
			type="button"
			class="rx-label"
			class:mine={p.g.mine !== null}
			class:open={whoKey === p.key}
			class:pop={popping.has(p.key)}
			style="left: {p.x}px; top: {p.y}px; --o: {p.o}; --c: {REACTION_COLOR[p.g.emoji]}"
			use:watchCenter={p.key}
			aria-label="{p.g.emoji} {p.g.count}件{p.g.mine !== null
				? '（自分も付けています）'
				: ''}。押すと付けた人を表示"
			aria-expanded={whoKey === p.key}
			onclick={() => {
				picker = null;
				whoKey = whoKey === p.key ? null : p.key;
			}}
		>
			<span aria-hidden="true">{p.g.emoji}</span>{#if p.g.count > 1}<span class="rx-n"
					>{p.g.count}</span
				>{/if}
		</button>
	{/each}

	{#if who}
		{@const g = who.g}
		<div
			class="rx-who"
			bind:this={whoEl}
			style="left: {whoX}px; top: {who.y + who.h + 8}px"
			role="dialog"
			aria-label="{g.emoji} を付けた人"
		>
			{#if g.users}
				<ul class="rx-users">
					{#each g.users as u, i (i)}
						<li title={u.name}>
							<Avatar name={u.name} image={u.image} class="size-8 text-[13px]" /><span
								class="sr-only">{u.name}</span
							>
						</li>
					{/each}
				</ul>
				<button
					type="button"
					class="rx-act"
					style="--c: {REACTION_COLOR[g.emoji]}"
					disabled={busy}
					onclick={() => (g.mine !== null ? remove(g) : add(g.block, g.offset, g.emoji))}
				>
					{g.mine !== null ? '取り消す' : `${g.emoji} を付ける`}
				</button>
			{:else}
				<p class="rx-guest">
					<a href={loginHref}>ログイン</a>すると、誰が付けたか見られます。
				</p>
			{/if}
		</div>
	{/if}

	{#if picker}
		<div
			class="rx-pick"
			bind:this={pickerEl}
			style="left: {pickerX}px; top: {picker.y}px"
			role="menu"
			aria-label="リアクションを選ぶ"
		>
			{#each REACTIONS as emoji (emoji)}
				<button
					type="button"
					role="menuitem"
					style="--c: {REACTION_COLOR[emoji]}"
					onclick={() => choose(emoji)}>{emoji}</button
				>
			{/each}
		</div>
		<span class="rx-target" style="left: {picker.x}px; top: {picker.y}px" aria-hidden="true"></span>
	{/if}

	{#if reactions}
		<p class="rx-hint">
			{#if loggedIn}
				本文の文字を右クリックすると、その文字にリアクションを付けられます。色の付いた点を押すと、付けた人が見られます。
			{:else}
				<a href={loginHref}>ログイン</a
				>すると、本文の文字を右クリックしてリアクションを付けられます。
			{/if}
		</p>
		{#if err}<p class="rx-err" role="alert">{err}</p>{/if}
	{/if}
</div>

{#if reactions && groups.length > 0}
	<button type="button" class="rx-fade" aria-pressed={always} onclick={toggleAlways}>
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.8"
			aria-hidden="true"
			>{#if always}<circle cx="12" cy="12" r="3"></circle><circle cx="5" cy="12" r="1.5"
				></circle><circle cx="19" cy="12" r="1.5"></circle>{:else}<path
					d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"
				></path><circle cx="12" cy="12" r="3"></circle>{/if}</svg
		>
		{always ? 'ドットにする' : 'リアクションを全部表示'}
	</button>
{/if}

<style>
	.rx {
		position: relative;
	}
	/*
	 * 文字のすぐ上に、絵文字の色の丸い吹き出しで立てる。ふだんは縮めてドットにしておき、
	 * ホバー・押したとき・画面の中央に来たとき（.pop）・全部表示（.always）でラベルに戻す。
	 * 縮めるときは吹き出しのしっぽの先（文字の上）に向かって縮む。
	 */
	.rx-label {
		--c: #e83e64;
		--s: 1;
		--step: 32px;
		--lift: 6px;
		position: absolute;
		z-index: 3;
		translate: calc(-50% + var(--o, 0) * var(--step)) calc(-100% - var(--lift));
		scale: var(--s);
		transform-origin: 50% 100%;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 3px;
		min-width: 26px;
		height: 26px;
		padding: 0 6px;
		border: 0;
		border-radius: 99px;
		background: var(--c);
		color: #fff;
		font: inherit;
		font-size: 13.5px;
		line-height: 1;
		box-shadow:
			inset 0 0 0 2px rgb(255 255 255 / 0.35),
			0 2px 6px rgb(0 0 0 / 0.18);
		animation: rx-in 0.25s ease-out;
		user-select: none;
		cursor: pointer;
		transition:
			scale 0.35s cubic-bezier(0.3, 1.4, 0.5, 1),
			translate 0.35s cubic-bezier(0.3, 1.4, 0.5, 1);
	}
	.rx-label::after {
		content: '';
		position: absolute;
		left: 50%;
		bottom: -5px;
		transform: translateX(-50%);
		border: 5px solid transparent;
		border-bottom: 0;
		border-top-color: var(--c);
		transition: opacity 0.2s;
	}
	.rx-label > * {
		transition: opacity 0.2s;
	}
	.rx-label:not(:hover, :focus-visible, .open, .pop) {
		--s: 0.3;
		--step: 10px;
		--lift: 2px;
		z-index: 2;
	}
	.rx.always .rx-label {
		--s: 1;
		--step: 32px;
		--lift: 6px;
		z-index: 3;
	}
	.rx:not(.always) .rx-label:not(:hover, :focus-visible, .open, .pop) > *,
	.rx:not(.always) .rx-label:not(:hover, :focus-visible, .open, .pop)::after {
		opacity: 0;
	}
	.rx-label:hover {
		--lift: 8px;
	}
	.rx-label.open {
		z-index: 5;
	}
	.rx-label.pop {
		z-index: 4;
		animation: rx-big 0.45s cubic-bezier(0.3, 1.2, 0.5, 1);
	}
	@keyframes rx-big {
		0% {
			scale: 0.3;
		}
		45% {
			scale: 1.5;
		}
		75% {
			scale: 0.92;
		}
		100% {
			scale: 1;
		}
	}
	@keyframes rx-in {
		from {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.rx-label,
		.rx-label.pop {
			animation: none;
			transition: none;
		}
	}
	/* 自分が付けたものは、白と絵文字の色の二重の輪で囲む。 */
	.rx-label.mine {
		box-shadow:
			0 0 0 2px #fff,
			0 0 0 3.5px var(--c),
			0 2px 6px rgb(0 0 0 / 0.18);
	}
	.rx-n {
		font-family: var(--font-display);
		font-size: 12px;
		font-weight: 700;
	}
	@keyframes rx-pop {
		from {
			opacity: 0;
			scale: 0.6;
		}
	}

	.rx-pick {
		position: absolute;
		z-index: 3;
		transform: translate(-50%, calc(-100% - 10px));
		display: flex;
		gap: 2px;
		padding: 6px;
		border-radius: 99px;
		background: #fff;
		box-shadow:
			0 0 0 1px var(--color-line),
			0 8px 24px rgb(0 0 0 / 0.16);
		animation: rx-pop 0.2s ease-out;
	}
	.rx-pick button {
		width: 38px;
		height: 38px;
		border: 0;
		border-radius: 99px;
		background: none;
		font-size: 20px;
		line-height: 1;
		cursor: pointer;
		transition:
			transform 0.12s,
			background 0.12s;
	}
	.rx-pick button:hover,
	.rx-pick button:focus-visible {
		background: color-mix(in srgb, var(--c) 22%, #fff);
		transform: scale(1.15);
		outline: none;
	}
	.rx-target {
		position: absolute;
		z-index: 1;
		width: 8px;
		height: 8px;
		border-radius: 99px;
		background: #f0506e;
		transform: translate(-50%, -50%);
		pointer-events: none;
	}

	.rx-who {
		position: absolute;
		z-index: 4;
		transform: translateX(-50%);
		max-width: 260px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		padding: 12px;
		border-radius: 14px;
		background: #fff;
		box-shadow:
			0 0 0 1px var(--color-line),
			0 8px 24px rgb(0 0 0 / 0.16);
		animation: rx-pop 0.2s ease-out;
	}
	.rx-users {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 6px;
		max-height: 160px;
		overflow-y: auto;
	}
	.rx-users li {
		display: flex;
	}
	.rx-act {
		font: inherit;
		font-size: 13px;
		font-weight: 700;
		min-height: 32px;
		padding: 0 14px;
		border: 0;
		border-radius: 99px;
		background: color-mix(in srgb, var(--c) 16%, #fff);
		color: var(--color-ink);
		cursor: pointer;
	}
	.rx-act:hover {
		background: color-mix(in srgb, var(--c) 28%, #fff);
	}
	.rx-act:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.rx-guest {
		margin: 0;
		font-size: 13px;
		line-height: 1.6;
		color: var(--color-muted);
		white-space: nowrap;
	}

	.rx-fade {
		position: fixed;
		right: 20px;
		bottom: 20px;
		z-index: 15;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		padding: 0 18px;
		border: 0;
		border-radius: 99px;
		background: #fff;
		color: var(--color-pine);
		font: inherit;
		font-size: 13px;
		font-weight: 700;
		box-shadow:
			inset 0 0 0 1.5px var(--color-pine),
			0 6px 18px rgb(0 0 0 / 0.12);
		cursor: pointer;
		transition: transform 0.15s;
	}
	.rx-fade:hover {
		transform: translateY(-1px);
	}
	.rx-fade[aria-pressed='true'] {
		background: var(--color-pine);
		color: var(--color-cream);
	}
	@media (max-width: 600px) {
		.rx-fade {
			right: 12px;
			bottom: 12px;
		}
	}

	.rx-hint {
		margin: 28px 0 0;
		font-size: 12.5px;
		color: var(--color-muted);
	}
	.rx-err {
		margin: 6px 0 0;
		font-size: 13px;
		font-weight: 700;
		color: var(--color-warn);
	}
</style>
