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

	async function send(body: Record<string, unknown>, keepalive = false) {
		const res = await fetch(apiUrl(), {
			method: 'POST',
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
		return res.json();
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
			const r: { mine: number } = await send({ add });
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

	// ページを離れるときに、まだ送っていないぶんを送る。
	$effect(() => {
		const leave = () => {
			if (!pending) return;
			const add = pending;
			pending = 0;
			send({ add }, true).catch(() => {});
		};
		addEventListener('pagehide', leave);
		return () => {
			removeEventListener('pagehide', leave);
			clearTimeout(timer);
			leave();
		};
	});
</script>

<!-- ハートを丸い枠で囲んだボタンと、その下の数字だけ。 -->
{#snippet heart(fill: boolean)}
	<svg viewBox="0 0 24 24" aria-hidden="true"
		><path
			d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z"
			fill={fill ? 'currentColor' : 'none'}
			stroke="currentColor"
			stroke-width="1.8"
			stroke-linejoin="round"
		></path></svg
	>
{/snippet}

<div class="like">
	{#if likes.own}
		<span class="ring" role="img" aria-label="いいねの合計 {likes.total ?? 0}"
			>{@render heart(true)}</span
		>
		<span class="count" title="合計はあなたにだけ見えています">{likes.total ?? 0}</span>
	{:else if !loggedIn}
		<a class="ring" href={loginHref} aria-label="ログインしていいね">{@render heart(false)}</a>
		<span class="count">0/{LIKE_MAX}</span>
	{:else}
		<button class="ring" disabled={full} onclick={like} aria-label="いいね（{mine}/{LIKE_MAX}）">
			{@render heart(mine > 0)}
			{#key bump}{#if bump > 0}<span class="plus" aria-hidden="true">+1</span>{/if}{/key}
		</button>
		<span class="count" aria-live="polite">{mine}/{LIKE_MAX}</span>
		{#if err}<p role="alert" class="err">{err}</p>{/if}
	{/if}
</div>

<style>
	.like {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
	}
	.ring {
		position: relative;
		width: 56px;
		height: 56px;
		padding: 0;
		border-radius: 50%;
		border: 1.5px solid var(--color-coral);
		background: #fff;
		color: var(--color-coral);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		transition: transform 0.15s;
	}
	.ring svg {
		width: 26px;
		height: 26px;
	}
	button.ring:hover,
	a.ring:hover {
		color: var(--color-coral);
		transform: translateY(-1px);
	}
	button.ring:active {
		transform: scale(0.92);
	}
	button.ring:disabled,
	span.ring {
		cursor: default;
		transform: none;
	}
	.plus {
		position: absolute;
		top: -4px;
		right: -6px;
		font-family: var(--font-display);
		font-size: 13px;
		font-weight: 700;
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
	.count {
		font-family: var(--font-display);
		font-size: 14px;
		font-weight: 700;
		color: var(--color-muted);
	}
	.err {
		margin: 0;
		font-size: 12px;
		font-weight: 700;
		color: var(--color-warn);
		text-align: center;
	}
	@media (prefers-reduced-motion: reduce) {
		.plus {
			animation: none;
			opacity: 0;
		}
	}
</style>
