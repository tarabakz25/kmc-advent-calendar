<script lang="ts">
	import { page } from '$app/state';
	import { LIKE_MAX, type LikeState } from '#lib/likes.ts';

	let {
		likes,
		cal,
		day,
		loggedIn,
		loginHref
	}: {
		likes: LikeState;
		cal: number;
		day: number;
		loggedIn: boolean;
		loginHref: string;
	} = $props();

	/** 画面に出している自分の回数（まだ送っていないぶんも含む）。 */
	// svelte-ignore state_referenced_locally
	let mine = $state(likes.mine);
	/** 押したけれど、まだ送っていない回数。続けて押されたぶんをまとめて送る。 */
	let pending = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let inflight = $state(false);
	let err = $state('');
	/** 押すたびに増やして、「+1」の飛び出しを作り直す。 */
	let bump = $state(0);

	const full = $derived(mine >= LIKE_MAX);

	/** 開発中の `?today=` をサーバーにも渡す（本番では無視される）。 */
	function apiUrl() {
		const today = page.url.searchParams.get('today');
		return today ? `/api/likes?today=${encodeURIComponent(today)}` : '/api/likes';
	}

	async function send(method: 'POST' | 'DELETE', body: Record<string, unknown>, keepalive = false) {
		const res = await fetch(apiUrl(), {
			method,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ cal, day, ...body }),
			keepalive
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

	function like() {
		if (full) return;
		err = '';
		mine++;
		pending++;
		bump++;
		clearTimeout(timer);
		timer = setTimeout(flush, 400);
	}

	async function flush() {
		clearTimeout(timer);
		if (!pending || inflight) return;
		const add = pending;
		pending = 0;
		inflight = true;
		try {
			const r: { mine: number } = await send('POST', { add });
			// 送っている間に押されたぶんは、まだ pending に残っている。
			mine = Math.min(r.mine + pending, LIKE_MAX);
		} catch (e) {
			mine = Math.max(0, mine - add);
			err = (e as Error).message;
		} finally {
			inflight = false;
			if (pending) timer = setTimeout(flush, 400);
		}
	}

	async function clear() {
		if (inflight) return;
		clearTimeout(timer);
		pending = 0;
		const before = mine;
		mine = 0;
		err = '';
		inflight = true;
		try {
			await send('DELETE', {});
		} catch (e) {
			mine = before;
			err = (e as Error).message;
		} finally {
			inflight = false;
		}
	}

	// ページを離れるときに、まだ送っていないぶんを送る。
	$effect(() => {
		const leave = () => {
			if (!pending) return;
			const add = pending;
			pending = 0;
			send('POST', { add }, true).catch(() => {});
		};
		addEventListener('pagehide', leave);
		return () => {
			removeEventListener('pagehide', leave);
			clearTimeout(timer);
			leave();
		};
	});
</script>

<div class="box">
	<h2 class="box-t">LIKE</h2>
	{#if likes.own}
		<p class="total">
			<span class="heart on" aria-hidden="true">♥</span>
			<span class="num">{likes.total ?? 0}</span>
		</p>
		<p class="note">いいねの合計は、あなたにだけ見えています。</p>
	{:else if !loggedIn}
		<a class="btn" href={loginHref}>
			<span class="heart" aria-hidden="true">♥</span>
			ログインしていいね
		</a>
	{:else}
		<div class="row">
			<button
				class="btn"
				class:on={mine > 0}
				disabled={full}
				onclick={like}
				aria-label="いいね（{mine} / {LIKE_MAX}）"
			>
				<span class="heart" aria-hidden="true">♥</span>
				{full ? 'ありがとう！' : 'いいね'}
				{#key bump}{#if bump > 0}<span class="plus" aria-hidden="true">+1</span>{/if}{/key}
			</button>
			<span class="mine" aria-live="polite">{mine} / {LIKE_MAX}</span>
		</div>
		<div class="meter" aria-hidden="true">
			{#each { length: LIKE_MAX }, i (i)}
				<span class="dot" class:fill={i < mine}></span>
			{/each}
		</div>
		<div class="foot">
			<p class="note">1つの記事に{LIKE_MAX}回まで押せます。合計は書いた人にだけ届きます。</p>
			{#if mine > 0}
				<button class="undo" onclick={clear} disabled={inflight}>取り消す</button>
			{/if}
		</div>
		{#if err}<p role="alert" class="err">{err}</p>{/if}
	{/if}
</div>

<style>
	.box {
		background: #fff;
		border-radius: 12px;
		box-shadow: inset 0 0 0 1px var(--color-line);
		padding: 20px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.box-t {
		margin: 0;
		font-family: var(--font-display);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.14em;
		color: var(--color-muted);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.btn {
		position: relative;
		font: inherit;
		font-weight: 700;
		font-size: 14px;
		min-height: 44px;
		padding: 0 18px;
		border-radius: 99px;
		border: 0;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		text-decoration: none;
		background: #fff;
		color: var(--color-coral);
		box-shadow: inset 0 0 0 1.5px var(--color-coral);
		transition:
			transform 0.15s,
			background 0.15s;
	}
	.btn:hover {
		color: var(--color-coral);
		transform: translateY(-1px);
	}
	.btn:active {
		transform: scale(0.95);
	}
	.btn.on {
		background: var(--color-coral);
		color: #fff;
	}
	.btn:disabled {
		cursor: default;
		transform: none;
	}
	.heart {
		font-size: 18px;
		line-height: 1;
	}
	.heart.on {
		color: var(--color-coral);
	}
	.plus {
		position: absolute;
		top: -6px;
		right: 8px;
		font-family: var(--font-display);
		font-size: 13px;
		color: var(--color-coral);
		pointer-events: none;
		animation: up 0.7s ease-out forwards;
	}
	@keyframes up {
		from {
			opacity: 1;
			transform: translateY(0);
		}
		to {
			opacity: 0;
			transform: translateY(-22px);
		}
	}
	.mine {
		font-family: var(--font-display);
		font-size: 14px;
		font-weight: 700;
		color: var(--color-muted);
	}
	.meter {
		display: flex;
		gap: 4px;
	}
	.dot {
		flex: 1;
		height: 6px;
		border-radius: 99px;
		background: var(--color-cream-dark);
		transition: background 0.15s;
	}
	.dot.fill {
		background: var(--color-coral);
	}
	.foot {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px;
	}
	.note {
		margin: 0;
		font-size: 12px;
		line-height: 1.6;
		color: var(--color-muted);
	}
	.undo {
		flex: none;
		font: inherit;
		font-size: 12px;
		background: none;
		border: 0;
		padding: 0 2px;
		color: var(--color-muted);
		text-decoration: underline;
		cursor: pointer;
	}
	.undo:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.total {
		margin: 0;
		display: flex;
		align-items: baseline;
		gap: 8px;
	}
	.num {
		font-family: var(--font-display);
		font-size: 36px;
		font-weight: 700;
		line-height: 1;
		color: var(--color-ink);
	}
	.err {
		margin: 0;
		font-size: 12px;
		font-weight: 700;
		color: var(--color-warn);
	}
	@media (prefers-reduced-motion: reduce) {
		.plus {
			animation: none;
			opacity: 0;
		}
	}
</style>
