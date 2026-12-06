<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { CALENDARS, calName, genreOf, withCal } from '#lib/calendar.ts';
	import { pad, weekdayEn } from '#lib/design.ts';
	import { parse, toView } from '#lib/markdown.ts';
	import Avatar from '#lib/components/Avatar.svelte';
	import BgDeco from '#lib/components/BgDeco.svelte';
	import LikeButton from '#lib/components/LikeButton.svelte';
	import ReactableBody from '#lib/components/ReactableBody.svelte';
	import type { PublicComment } from '#lib/comments.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const post = $derived(data.post);
	const g = $derived(genreOf(post.genre));
	const pv = $derived(toView(parse(post.body)));
	const q = $derived(page.url.search);

	/** フォームの送信先（`?/comment`）でも `?cal=` などを残す。送信後の URL に残る `/comment` は外す。 */
	const keep = $derived(
		[...page.url.searchParams]
			.filter(([k]) => !k.startsWith('/'))
			.map(([k, v]) => `&${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
			.join('')
	);
	const action = (name: string) => `?/${name}${keep}`;
	const loginHref = $derived(
		`/login?redirectTo=${encodeURIComponent(withCal(`/posts/${post.day}`, post.cal))}`
	);

	const comments = $derived(data.comments);
	/** いちばん上のコメントと、そこにぶら下がる返信（書いた順）。 */
	const threads = $derived(
		(comments?.items ?? [])
			.filter((c) => c.parentId === null)
			.map((c) => ({ c, replies: comments!.items!.filter((r) => r.parentId === c.id) }))
	);
	let draft = $state('');
	let sending = $state(false);
	/** 返信欄を開いているスレッド（いちばん上のコメントの ID）。 */
	let replyTo = $state<number | null>(null);
	let replyDraft = $state('');
	let replying = $state(false);
	/** ハートを送っている途中のコメント。連打で二重に送らない。 */
	let hearting = $state(new Set<number>());

	/** 返信欄を開いたら、すぐ書けるようにカーソルを置く。 */
	function focusOnOpen(node: HTMLTextAreaElement) {
		node.focus();
	}

	function openReply(threadId: number) {
		if (replyTo !== threadId) replyDraft = '';
		replyTo = threadId;
	}
	const fmt = new Intl.DateTimeFormat('ja-JP', {
		timeZone: 'Asia/Tokyo',
		month: 'numeric',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});

	let toast = $state('');
	let toastTimer: ReturnType<typeof setTimeout> | undefined;

	async function copyLink() {
		let msg = 'リンクをコピーしました';
		try {
			await navigator.clipboard.writeText(page.url.origin + page.url.pathname);
		} catch {
			msg = 'コピーできませんでした';
		}
		clearTimeout(toastTimer);
		toast = msg;
		toastTimer = setTimeout(() => (toast = ''), 2200);
	}
</script>

<svelte:head>
	<title>{post.title} | KMC Advent Calendar {data.year}</title>
</svelte:head>

<div class="pagein">
	<section class="hero" aria-label="記事の情報">
		<svg
			class="hero-deco"
			viewBox="0 0 1440 320"
			preserveAspectRatio="xMidYMid slice"
			aria-hidden="true"
		>
			<defs>
				<pattern id="pdots" width="26" height="26" patternUnits="userSpaceOnUse"
					><circle cx="3" cy="3" r="1.3" fill="#CFE3D3" opacity=".12"></circle></pattern
				>
			</defs>
			<rect width="1440" height="320" fill="url(#pdots)"></rect>
			<path d="M1440 0H1180A260 260 0 0 0 1440 260Z" fill="var(--accent)" opacity=".22"></path>
			<circle
				cx="1260"
				cy="250"
				r="120"
				fill="none"
				stroke="#CFE3D3"
				stroke-width="1.5"
				opacity=".18"
			></circle>
			<path
				d="M0 300Q180 260 360 300T720 300T1080 300T1440 300"
				fill="none"
				stroke="#CFE3D3"
				stroke-width="1.5"
				opacity=".15"
			></path>
		</svg>
		<div class="hero-in">
			<div class="hero-day">
				<span class="hero-num">{pad(post.day)}</span>
				<span class="hero-date"
					>{CALENDARS > 1 ? `CAL ${post.cal} · ` : ''}DEC {pad(post.day)} · {weekdayEn(post.day)} · {data.year}</span
				>
			</div>
			<div class="hero-main">
				<h1 class="hero-title">{post.title}</h1>
				<div class="hero-meta">
					<span class="who"
						><Avatar
							name={post.author}
							image={post.image}
							class="size-9 text-[15px]"
							plain
						/>{post.author}</span
					>
					{#if g}<span class="gchip" style="--g: {g.color}">{g.label}</span>{/if}
				</div>
			</div>
		</div>
	</section>

	<div class="content">
		<BgDeco />
		<div class="wrap">
			{#if post.mine && (post.status !== 'submitted' || post.locked)}
				<p class="notice" role="note">
					{#if post.status !== 'submitted'}
						これは下書きのプレビューです。あなたにだけ表示されています。エディタで「投稿する」を押すと公開されます。
					{:else}
						公開日（12月{post.day}日）までは、あなたにだけ表示されています。
					{/if}
				</p>
			{/if}

			<!-- サイドバーはこの行の中だけで付いてくる（下のコメント欄に押し上げられる）。 -->
			<div class="row">
				<div class="main">
					<article class="paper" aria-label="記事本文">
						<div class="body">
							<ReactableBody
								view={pv.view}
								reactions={data.reactions}
								cal={post.cal}
								day={post.day}
								loggedIn={data.loggedIn}
								{loginHref}
							/>
						</div>
						<div class="foot">
							<span class="tags"
								>KMC Advent Calendar {data.year} · {CALENDARS > 1
									? `${calName(post.cal)} の `
									: ''}{pad(post.day)} 日目の記事</span
							>
							<span class="flex flex-wrap gap-2">
								<button class="pill pill-ghost" onclick={copyLink}>リンクをコピー</button>
								{#if post.mine}<a class="pill pill-pine" href="/write/{post.day}{q}">記事を編集</a
									>{/if}
							</span>
						</div>
					</article>
				</div>

				<aside class="side" aria-label="記事のナビゲーション">
					<div class="box">
						<h2 class="box-t">AUTHOR</h2>
						<span class="who who-dark"
							><Avatar
								name={post.author}
								image={post.image}
								class="size-9 text-[15px]"
							/>{post.author}</span
						>
					</div>
					{#if data.likes}
						<LikeButton
							likes={data.likes}
							cal={post.cal}
							day={post.day}
							loggedIn={data.loggedIn}
							{loginHref}
						/>
					{/if}
					<a class="back" href="/calendar{q}">← カレンダーに戻る</a>
				</aside>
			</div>

			{#if comments}
				<section id="comments" class="comments" aria-labelledby="comments-t">
					<h2 id="comments-t" class="comments-t">
						コメント <span class="count">{comments.count}</span>
					</h2>
					{#if comments.items}
						{#if comments.items.length > 0}
							<ul class="clist">
								{#each threads as t (t.c.id)}
									<li class="citem">
										{@render one(t.c, t.c.id, t.replies.length)}
										{#if t.replies.length > 0 || replyTo === t.c.id}
											<div class="thread">
												{#if t.replies.length > 0}
													<ul class="rlist">
														{#each t.replies as r (r.id)}
															<li class="ritem">{@render one(r, t.c.id, 0)}</li>
														{/each}
													</ul>
												{/if}
												{#if replyTo === t.c.id}
													{@render replyForm(t.c.id)}
												{/if}
											</div>
										{/if}
									</li>
								{/each}
							</ul>
						{:else}
							<p class="cempty">まだコメントはありません。最初のコメントを送ってみましょう。</p>
						{/if}

						<form
							method="POST"
							action={action('comment')}
							class="cform"
							use:enhance={() => {
								sending = true;
								return async ({ result, update }) => {
									await update({ reset: false });
									if (result.type === 'success') draft = '';
									sending = false;
								};
							}}
						>
							<label for="c-body" class="sr-only">コメント</label>
							<textarea
								id="c-body"
								name="body"
								rows="3"
								maxlength={data.commentMax}
								placeholder="感想や質問を書いてみましょう"
								bind:value={draft}
								onkeydown={(e) => {
									if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && draft.trim()) {
										e.preventDefault();
										e.currentTarget.form?.requestSubmit();
									}
								}}></textarea>
							<div class="cfoot">
								{#if form && 'commentError' in form && form.commentError && !('replyTo' in form && form.replyTo)}
									<p role="alert" class="cerr">{form.commentError}</p>
								{:else}
									<span class="climit">{draft.length} / {data.commentMax}</span>
								{/if}
								<button class="pill pill-pine" disabled={sending || !draft.trim()}
									>コメントを送る</button
								>
							</div>
						</form>
					{:else}
						<div class="cpad cguest">
							<p class="cempty">
								学校の Google アカウントでログインすると、コメントを読んだり書いたりできます。
							</p>
							<a class="pill pill-pine self-start" href={loginHref}>ログインしてコメントする</a>
						</div>
					{/if}
				</section>
			{/if}
		</div>
	</div>
</div>

<!-- コメント1件（いちばん上のコメントにも返信にも使う）。返信ボタンは、そのスレッドの返信欄を開く。 -->
{#snippet one(c: PublicComment, threadId: number, replies: number)}
	<Avatar
		name={c.author}
		image={c.image}
		class={c.parentId === null ? 'size-8 text-[13px]' : 'size-7 text-[12px]'}
	/>
	<div class="cmain">
		<div class="chead">
			<span class="cname">{c.author}</span>
			<time datetime={c.createdAt}>{fmt.format(new Date(c.createdAt))}</time>
			{#if c.deletable}
				<form
					method="POST"
					action={action('deleteComment')}
					use:enhance={({ cancel }) => {
						const msg =
							replies > 0
								? `このコメントを削除しますか？（返信 ${replies} 件も一緒に消えます）`
								: 'このコメントを削除しますか？';
						if (!confirm(msg)) cancel();
					}}
					class="ml-auto"
				>
					<input type="hidden" name="id" value={c.id} />
					<button class="cdel">削除</button>
				</form>
			{/if}
		</div>
		<p class="cbody">{c.body}</p>
		<div class="cact">
			<form
				method="POST"
				action={action('heart')}
				use:enhance={({ cancel }) => {
					if (hearting.has(c.id)) return cancel();
					hearting = new Set(hearting).add(c.id);
					return async ({ update }) => {
						await update({ reset: false });
						const next = new Set(hearting);
						next.delete(c.id);
						hearting = next;
					};
				}}
			>
				<input type="hidden" name="id" value={c.id} />
				<button
					class="heart"
					class:on={c.hearted}
					aria-pressed={c.hearted}
					aria-label={c.hearted ? 'ハートを外す' : 'ハートを付ける'}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true"
						><path
							d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z"
							fill={c.hearted ? 'currentColor' : 'none'}
							stroke="currentColor"
							stroke-width="2"
							stroke-linejoin="round"
						></path></svg
					>{#if c.hearts > 0}<span>{c.hearts}</span>{/if}
				</button>
			</form>
			<button class="creply" onclick={() => openReply(threadId)}>返信</button>
		</div>
	</div>
{/snippet}

<!-- スレッドの下に出す返信欄。 -->
{#snippet replyForm(threadId: number)}
	<form
		method="POST"
		action={action('comment')}
		class="cform rform"
		use:enhance={() => {
			replying = true;
			return async ({ result, update }) => {
				await update({ reset: false });
				if (result.type === 'success') {
					replyDraft = '';
					replyTo = null;
				}
				replying = false;
			};
		}}
	>
		<input type="hidden" name="parentId" value={threadId} />
		<label for="r-body-{threadId}" class="sr-only">返信</label>
		<textarea
			id="r-body-{threadId}"
			name="body"
			rows="2"
			maxlength={data.commentMax}
			placeholder="返信を書く"
			use:focusOnOpen
			bind:value={replyDraft}
			onkeydown={(e) => {
				if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && replyDraft.trim()) {
					e.preventDefault();
					e.currentTarget.form?.requestSubmit();
				}
				if (e.key === 'Escape') replyTo = null;
			}}></textarea>
		<div class="cfoot">
			{#if form && 'replyTo' in form && form.replyTo === threadId && form.commentError}
				<p role="alert" class="cerr">{form.commentError}</p>
			{:else}
				<span class="climit">{replyDraft.length} / {data.commentMax}</span>
			{/if}
			<span class="flex gap-2">
				<button type="button" class="pill pill-ghost pill-sm" onclick={() => (replyTo = null)}
					>やめる</button
				>
				<button class="pill pill-pine pill-sm" disabled={replying || !replyDraft.trim()}
					>返信する</button
				>
			</span>
		</div>
	</form>
{/snippet}

{#if toast}<div class="toast" role="status">{toast}</div>{/if}

<style>
	.hero {
		position: relative;
		background: var(--color-pine);
		color: var(--color-cream);
		overflow: hidden;
	}
	.hero-deco {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	.hero-in {
		position: relative;
		max-width: 1080px;
		margin: 0 auto;
		padding: 48px 24px 44px;
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 20px 40px;
	}
	.hero-day {
		display: flex;
		flex-direction: column;
		gap: 6px;
		flex: none;
	}
	.hero-num {
		font-family: var(--font-display);
		font-size: 112px;
		font-weight: 700;
		line-height: 0.85;
		letter-spacing: -0.04em;
		color: var(--accent);
	}
	.hero-date {
		font-family: var(--font-display);
		font-size: 13px;
		font-weight: 700;
		letter-spacing: 0.16em;
		color: var(--color-mint);
	}
	.hero-main {
		flex: 1 1 420px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.hero-title {
		margin: 0;
		font-size: 36px;
		line-height: 1.35;
		font-weight: 900;
		color: #fff;
		overflow-wrap: anywhere;
	}
	.hero-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 16px;
		font-size: 14px;
		color: var(--color-mint);
	}
	.who {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		font-weight: 700;
		color: #fff;
	}
	.who-dark {
		color: var(--color-ink);
	}
	.wrap {
		max-width: 1080px;
		margin: 0 auto;
		padding: 40px 24px 72px;
		display: flex;
		flex-wrap: wrap;
		gap: 32px;
		align-items: flex-start;
	}
	.notice {
		flex: 1 1 100%;
		margin: 0;
		padding: 12px 18px;
		border-radius: 10px;
		background: #fbecd0;
		color: #5a4310;
		font-size: 14px;
		line-height: 1.6;
	}
	.row {
		flex: 1 1 100%;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 32px;
		align-items: flex-start;
	}
	.main {
		flex: 999 1 560px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 24px;
	}
	.paper {
		background: #fff;
		border-radius: 12px;
		box-shadow: inset 0 0 0 1px var(--color-line);
	}
	.body {
		padding: 40px 48px 48px;
	}
	.side {
		flex: 1 1 240px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 16px;
		position: sticky;
		top: 16px;
	}
	.box {
		background: #fff;
		border-radius: 12px;
		box-shadow: inset 0 0 0 1px var(--color-line);
		padding: 20px;
	}
	.box-t {
		margin: 0 0 10px;
		font-family: var(--font-display);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.14em;
		color: var(--color-muted);
	}
	.back {
		font-size: 14px;
		font-weight: 700;
		padding: 8px 4px;
	}
	.foot {
		border-top: 1px solid #e7e0d4;
		padding: 24px 48px 32px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.tags {
		font-size: 13px;
		color: var(--color-muted);
	}
	.pill {
		font: inherit;
		font-weight: 700;
		font-size: 14px;
		min-height: 44px;
		padding: 0 20px;
		border-radius: 99px;
		border: 0;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		text-decoration: none;
		transition:
			transform 0.15s,
			background 0.15s;
	}
	.pill:hover {
		transform: translateY(-1px);
	}
	.pill-pine {
		background: var(--color-pine);
		color: var(--color-cream);
	}
	.pill-pine:hover {
		background: var(--color-pine-dark);
		color: var(--color-cream);
	}
	.pill-ghost {
		background: #fff;
		color: var(--color-pine);
		box-shadow: inset 0 0 0 1.5px var(--color-pine);
	}
	.pill-ghost:hover {
		color: var(--color-pine);
	}
	/* 記事とサイドバーの下に、横幅いっぱいで置く。 */
	.comments {
		flex: 1 1 100%;
		min-width: 0;
		background: #fff;
		border-radius: 12px;
		box-shadow: inset 0 0 0 1px var(--color-line);
		padding: 28px 48px 32px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.cguest {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.comments-t {
		margin: 0;
		font-size: 18px;
		font-weight: 900;
		color: var(--color-pine);
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.count {
		font-family: var(--font-display);
		font-size: 13px;
		min-width: 24px;
		padding: 2px 8px;
		border-radius: 99px;
		background: var(--color-cream-dark);
		color: var(--color-pine);
		text-align: center;
	}
	.clist {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}
	.citem {
		display: flex;
		gap: 12px;
		padding: 14px 0;
		border-top: 1px solid #e7e0d4;
	}
	.citem:first-child {
		border-top: 0;
		padding-top: 0;
	}
	.cmain {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.chead {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 13px;
		color: var(--color-muted);
	}
	.cname {
		font-weight: 700;
		color: var(--color-ink);
	}
	.cdel {
		font: inherit;
		font-size: 12px;
		background: none;
		border: 0;
		padding: 4px;
		color: var(--color-warn);
		cursor: pointer;
	}
	.cdel:hover {
		text-decoration: underline;
	}
	.cbody {
		margin: 0;
		font-size: 15px;
		line-height: 1.7;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.cempty {
		margin: 0;
		font-size: 14px;
		line-height: 1.6;
		color: var(--color-muted);
	}
	.cform {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.cform textarea {
		font: inherit;
		font-size: 16px;
		line-height: 1.6;
		padding: 12px 14px;
		border-radius: 8px;
		border: 1.5px solid var(--color-line);
		background: #fff;
		resize: vertical;
		min-height: 88px;
	}
	.cform textarea:focus {
		outline: none;
		border-color: var(--color-pine);
	}
	.cfoot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.climit {
		font-size: 12px;
		color: var(--color-muted);
	}
	.cerr {
		margin: 0;
		font-size: 13px;
		font-weight: 700;
		color: var(--color-warn);
	}
	.cact {
		display: flex;
		align-items: center;
		gap: 4px;
		margin-top: 2px;
		margin-left: -6px;
	}
	.heart,
	.creply {
		font: inherit;
		font-size: 12px;
		font-weight: 700;
		min-height: 32px;
		padding: 0 8px;
		border: 0;
		border-radius: 99px;
		background: none;
		color: var(--color-muted);
		display: inline-flex;
		align-items: center;
		gap: 4px;
		cursor: pointer;
	}
	.heart:hover,
	.creply:hover {
		background: var(--color-cream);
	}
	.heart svg {
		width: 16px;
		height: 16px;
	}
	.heart.on {
		color: var(--color-coral);
	}
	/* 返信は、いちばん上のコメントの本文の位置にそろえて下げる。 */
	.thread {
		margin: 10px 0 0 44px;
		padding-left: 14px;
		border-left: 2px solid var(--color-cream-dark);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.citem {
		flex-wrap: wrap;
	}
	.citem > .thread {
		flex: 1 1 100%;
	}
	.rlist {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.ritem {
		display: flex;
		gap: 10px;
	}
	.rform textarea {
		min-height: 64px;
	}
	.pill-sm {
		min-height: 36px;
		padding: 0 14px;
		font-size: 13px;
	}
	.pill:disabled {
		opacity: 0.35;
		cursor: default;
		transform: none;
	}
	.toast {
		position: fixed;
		left: 50%;
		bottom: 28px;
		transform: translateX(-50%);
		padding: 12px 20px;
		border-radius: 99px;
		background: var(--color-night);
		color: var(--color-cream);
		font-size: 14px;
		font-weight: 700;
		z-index: 20;
	}
	@media (max-width: 600px) {
		.body {
			padding: 28px 20px 36px;
		}
		.foot {
			padding: 20px;
		}
		.comments {
			padding: 24px 20px;
		}
		.hero-num {
			font-size: 80px;
		}
		.hero-title {
			font-size: 28px;
		}
	}
	@media (max-width: 860px) {
		.side {
			position: static;
		}
	}
</style>
