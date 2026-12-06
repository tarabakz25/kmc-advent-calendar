<script lang="ts">
	import { onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { COMMENT_MAX, type CommentList, type PublicComment } from '#lib/comments.ts';
	import Avatar from './Avatar.svelte';

	/**
	 * カレンダーのモーダルの下に、コメントを右から左へ流す。下の入力欄から書いたコメントもすぐ流れる。
	 * サイト内の記事なら、全文・削除は記事ページ（`href#comments`）で。外部の記事は `href` が null。
	 */
	let { cal, day, href }: { cal: number; day: number; href: string | null } = $props();

	/** 流れる速さ（px/秒）。全部同じ速さなので、追い越して重なることはない。 */
	const SPEED = 140;
	/** 前のコメントとの間隔（px）。 */
	const GAP = 56;
	/** 流れる1件に出す最大文字数（全文は記事ページで読む）。 */
	const SHOW_MAX = 60;

	let list = $state<CommentList | null>(null);
	/** 流すのは、いちばん上のコメントだけ（返信は記事ページで読む）。 */
	const tops = $derived(list?.items?.filter((c) => c.parentId === null) ?? null);
	let loaded = $state(false);
	let draft = $state('');
	let sending = $state(false);
	let err = $state('');

	type Flying = { key: number; c: PublicComment; mine: boolean };
	let flying = $state<Flying[]>([]);
	let seq = 0;
	let next = 0;
	/** 一周したあと、次の周を始めてよい時刻。 */
	let freeAt = 0;
	/** 最後に出した1件。これの後ろ端が右端から GAP 離れたら次を出す（止めている間は出さない）。 */
	let lastEl: HTMLElement | null = null;
	/** 出した1件の幅をまだ測っていない。 */
	let waiting = false;
	/** 一周し終えた。次を出す前に少し間をあける。 */
	let loopGap = false;
	/** 自分が書いたコメント。順番を待たずに次に流す。 */
	const mineQueue: PublicComment[] = [];
	const skipOnce = new Set<number>();
	let timer: ReturnType<typeof setInterval> | undefined;

	const loginHref = $derived(
		`/login?redirectTo=${encodeURIComponent(page.url.pathname + page.url.search)}`
	);

	/** 開発中の `?today=` をサーバーにも渡す（本番では無視される）。 */
	function query() {
		const p = new URLSearchParams({ cal: String(cal), day: String(day) });
		const today = page.url.searchParams.get('today');
		if (today) p.set('today', today);
		return p;
	}

	$effect(() => {
		const p = query();
		let alive = true;
		fetch(`/api/comments?${p}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((d: CommentList | null) => {
				if (!alive) return;
				list = d;
				loaded = true;
			})
			.catch(() => alive && (loaded = true));
		return () => {
			alive = false;
		};
	});

	/** 1件を右端に出す。幅を測るまで次は出さない（`flyIn`）。 */
	function launch(c: PublicComment, mine = false) {
		waiting = true;
		flying.push({ key: seq++, c, mine });
	}

	/** 出したコメントの幅から流れる時間を決めて、動かし始める（全部同じ速さにする）。 */
	function flyIn(node: HTMLElement) {
		const w = node.offsetWidth;
		node.style.animationDuration = `${((window.innerWidth + w) / SPEED) * 1000}ms`;
		node.classList.add('go');
		lastEl = node;
		waiting = false;
	}

	/** 前の1件の後ろに、間隔があいたか。 */
	function roomForNext() {
		if (!lastEl?.isConnected) return true;
		const lane = lastEl.parentElement!.getBoundingClientRect();
		return lastEl.getBoundingClientRect().right <= lane.right - GAP;
	}

	$effect(() => {
		if (!list?.items) return;
		timer = setInterval(() => {
			if (waiting || Date.now() < freeAt || !roomForNext()) return;
			const mine = mineQueue.shift();
			if (mine) return launch(mine, true);
			if (loopGap) {
				// 一周したら、少し間をあけてからまた最初から流す。
				loopGap = false;
				freeAt = Date.now() + 2000;
				return;
			}
			const items = tops;
			if (!items?.length) return;
			let c = items[next % items.length];
			next++;
			// 自分が書いて先に流したばかりのものは、この周では飛ばす。
			if (skipOnce.delete(c.id)) {
				if (items.length === 1) return;
				c = items[next % items.length];
				next++;
			}
			launch(c);
			if (next % items.length === 0) loopGap = true;
		}, 200);
		return () => clearInterval(timer);
	});
	onDestroy(() => clearInterval(timer));

	function done(key: number) {
		flying = flying.filter((f) => f.key !== key);
	}

	const short = (s: string) => {
		const one = s.replace(/\s+/g, ' ').trim();
		return [...one].length > SHOW_MAX ? [...one].slice(0, SHOW_MAX).join('') + '…' : one;
	};

	async function send(e: SubmitEvent) {
		e.preventDefault();
		const body = draft.trim();
		if (!body || sending) return;
		sending = true;
		err = '';
		try {
			const r = await fetch('/api/comments', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ...Object.fromEntries(query()), body })
			});
			if (!r.ok) {
				err =
					r.status === 401
						? 'ログインしてください。'
						: ((await r.json().catch(() => null))?.message ?? '送れませんでした。');
				return;
			}
			const c: PublicComment = await r.json();
			draft = '';
			if (list?.items) {
				list.items.push(c);
				list.count++;
			}
			// 自分のコメントは、ほかのコメントより先に流す。
			mineQueue.push(c);
			skipOnce.add(c.id);
		} catch {
			err = '送れませんでした。時間をおいてもう一度お試しください。';
		} finally {
			sending = false;
		}
	}
</script>

{#if loaded && list}
	<div class="cflow fadein">
		<div class="lane" aria-hidden="true">
			{#each flying as f (f.key)}
				<span class="chip" class:mine={f.mine} use:flyIn onanimationend={() => done(f.key)}
					><Avatar name={f.c.author} image={f.c.image} class="size-7 text-[12px]" /><span
						class="ctext"><b>{f.c.author}</b><span>{short(f.c.body)}</span></span
					></span
				>
			{/each}
			{#if tops && tops.length === 0 && flying.length === 0}
				<p class="empty">まだコメントはありません。最初のひとことを流してみましょう。</p>
			{/if}
		</div>

		<div class="bar">
			{#if list.items}
				<form class="cin" onsubmit={send}>
					<label for="flow-in" class="sr-only">コメント</label>
					<input
						id="flow-in"
						bind:value={draft}
						maxlength={COMMENT_MAX}
						placeholder="コメントを流す"
						autocomplete="off"
						enterkeyhint="send"
					/>
					<button class="send" disabled={sending || !draft.trim()}>送る</button>
				</form>
				{#if err}<p role="alert" class="ferr">{err}</p>{/if}
				{#if href}
					<a class="all" href="{href}#comments">コメント {list.count} 件をすべて見る →</a>
				{:else}
					<span class="all">コメント {list.count} 件</span>
				{/if}
			{:else}
				<p class="guest">
					{list.count > 0
						? `コメントが ${list.count} 件あります。`
						: ''}ログインすると、コメントを見たり流したりできます。
				</p>
				<a class="send login" href={loginHref}>ログイン</a>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* カードの位置を動かさないよう、カードの下に重ねて置く（カードは画面の中央のまま）。 */
	.cflow {
		position: absolute;
		top: calc(100% + 14px);
		left: 0;
		right: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	/* モーダルより広く、画面の横幅いっぱいに1列で流す。 */
	.lane {
		position: relative;
		width: 100vw;
		margin-left: calc(50% - 50vw);
		height: 60px;
		overflow: hidden;
	}
	.chip {
		position: absolute;
		top: 6px;
		left: 100%;
		display: inline-flex;
		align-items: center;
		gap: 10px;
		padding: 6px 18px 6px 6px;
		border-radius: 99px;
		background: rgb(255 255 255 / 0.95);
		color: var(--color-ink);
		white-space: nowrap;
		box-shadow: 0 6px 16px -8px rgb(0 0 0 / 0.5);
		animation-name: fly;
		/* 幅を測って flyIn で流れる時間を決めてから動かす。 */
		animation-duration: 10s;
		animation-play-state: paused;
		animation-timing-function: linear;
		animation-fill-mode: forwards;
	}
	.ctext {
		display: flex;
		flex-direction: column;
		line-height: 1.3;
		font-size: 14px;
	}
	.ctext b {
		font-size: 11px;
		color: var(--color-pine);
	}
	.chip.mine {
		box-shadow:
			inset 0 0 0 2px var(--accent),
			0 6px 16px -8px rgb(0 0 0 / 0.5);
	}
	.chip:global(.go) {
		animation-play-state: running;
	}
	.lane:hover .chip:global(.go) {
		animation-play-state: paused;
	}
	@keyframes fly {
		to {
			transform: translateX(calc(-100vw - 100%));
		}
	}
	.empty {
		position: absolute;
		inset: 0;
		margin: 0;
		display: grid;
		place-items: center;
		font-size: 14px;
		font-weight: 700;
		color: rgb(255 255 255 / 0.85);
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	.cin {
		flex: 1 1 100%;
		display: flex;
		gap: 8px;
		padding: 6px;
		border-radius: 99px;
		background: var(--color-cream);
		box-shadow: 0 20px 40px -24px rgb(0 0 0 / 0.6);
	}
	.cin input {
		flex: 1;
		min-width: 0;
		font: inherit;
		font-size: 16px;
		border: 0;
		background: transparent;
		padding: 0 14px;
		color: var(--color-ink);
	}
	.cin input:focus {
		outline: none;
	}
	.cin:focus-within {
		box-shadow:
			inset 0 0 0 2px var(--color-pine),
			0 20px 40px -24px rgb(0 0 0 / 0.6);
	}
	.send {
		font: inherit;
		font-size: 14px;
		font-weight: 700;
		min-height: 40px;
		padding: 0 20px;
		border: 0;
		border-radius: 99px;
		background: var(--color-pine);
		color: var(--color-cream);
		cursor: pointer;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
	}
	.send:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.send:not(:disabled):hover {
		background: var(--color-pine-dark);
		color: var(--color-cream);
	}
	.ferr {
		margin: 0;
		font-size: 13px;
		font-weight: 700;
		color: #ffd2c9;
	}
	.all {
		margin-left: auto;
		font-size: 13px;
		font-weight: 700;
		color: var(--color-cream);
		text-decoration: none;
		opacity: 0.85;
	}
	a.all:hover {
		color: var(--color-cream);
		opacity: 1;
		text-decoration: underline;
	}
	.guest {
		flex: 1;
		margin: 0;
		font-size: 14px;
		font-weight: 700;
		color: var(--color-cream);
	}
</style>
