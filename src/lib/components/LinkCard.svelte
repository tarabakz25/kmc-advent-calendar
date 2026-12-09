<script lang="ts">
	import { hostOf } from '#lib/markdown.ts';
	import { loadOgp, type Ogp } from '#lib/ogp.ts';

	let {
		href,
		link = true
	}: {
		href: string;
		/** false のときはリンクにしない（エディタの中で、クリックを URL の編集に使うため）。 */
		link?: boolean;
	} = $props();

	/** undefined は読み込み中、null は取れなかった。 */
	let og = $state<Ogp | null | undefined>(undefined);
	let imgOk = $state(true);
	const host = $derived(hostOf(href));

	$effect(() => {
		const u = href;
		og = undefined;
		imgOk = true;
		let live = true;
		loadOgp(u).then((r) => {
			if (live) og = r;
		});
		return () => {
			live = false;
		};
	});
</script>

<svelte:element
	this={link ? 'a' : 'span'}
	class="lc"
	class:lc-loading={og === undefined}
	href={link ? href : undefined}
	target={link ? '_blank' : undefined}
	rel={link ? 'noopener noreferrer' : undefined}
>
	<span class="lc-b">
		{#if og === undefined}
			<span class="lc-sk lc-sk-t"></span>
			<span class="lc-sk lc-sk-d"></span>
			<span class="lc-host">{host}</span>
		{:else if og}
			<span class="lc-t">{og.title}</span>
			{#if og.description}<span class="lc-d">{og.description}</span>{/if}
			<span class="lc-host">{host}</span>
		{:else}
			<span class="lc-t">{host}</span>
			<span class="lc-d">{href}</span>
		{/if}
	</span>
	{#if og?.image && imgOk}
		<span class="lc-img">
			<img
				src={og.image}
				alt=""
				loading="lazy"
				referrerpolicy="no-referrer"
				onerror={() => (imgOk = false)}
			/>
		</span>
	{/if}
</svelte:element>

<style>
	.lc {
		display: flex;
		align-items: stretch;
		min-height: 120px;
		margin: 0 0 18px;
		border-radius: 10px;
		overflow: hidden;
		background: #fff;
		box-shadow: inset 0 0 0 1px var(--color-line);
		text-decoration: none;
		color: var(--color-ink);
		transition:
			box-shadow 0.2s,
			transform 0.2s;
	}
	.lc:hover {
		box-shadow: inset 0 0 0 1.5px var(--color-pine);
		transform: translateY(-1px);
		color: var(--color-ink);
	}
	.lc-b {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 6px;
		padding: 16px 20px;
		line-height: 1.5;
	}
	.lc-t {
		font-size: 15.5px;
		font-weight: 700;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	.lc-d {
		font-size: 12.5px;
		color: #6b6458;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.lc-host {
		font-size: 12.5px;
		color: var(--color-ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* 画像は正方形などでもカードの高さに合わせて切り抜く（文字の側が高さを決める） */
	.lc-img {
		position: relative;
		flex: none;
		width: 230px;
		max-width: 38%;
		background: #f3efe8;
		/* 枠線（inset の影）を画像で隠さないよう、内側に寄せる */
		margin: 1px 1px 1px 0;
		border-radius: 0 9px 9px 0;
		overflow: hidden;
	}
	.lc-img img {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.lc-sk {
		display: block;
		border-radius: 4px;
		background: linear-gradient(90deg, #eee8de 25%, #f6f2ea 50%, #eee8de 75%);
		background-size: 200% 100%;
		animation: lc-shine 1.2s linear infinite;
	}
	.lc-sk-t {
		width: 70%;
		height: 18px;
	}
	.lc-sk-d {
		width: 90%;
		height: 12px;
	}
	@keyframes lc-shine {
		to {
			background-position: -200% 0;
		}
	}
	@media (max-width: 560px) {
		.lc {
			min-height: 96px;
		}
		.lc-b {
			padding: 12px 14px;
		}
		.lc-t {
			font-size: 14px;
		}
		.lc-img {
			width: 120px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.lc-sk {
			animation: none;
		}
	}
</style>
