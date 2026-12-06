import { CALENDAR_YEAR, DAYS, withCal } from '#lib/calendar.ts';
import {
	addComment,
	COMMENT_MAX,
	deleteComment,
	loadComments,
	toggleHeart
} from '#lib/server/comments.ts';
import { calOf, resolveToday } from '#lib/server/entries.ts';
import { loadLikes } from '#lib/server/likes.ts';
import { loadPost } from '#lib/server/posts.ts';
import { loadReactions } from '#lib/server/reactions.ts';
import { error, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

function parseDay(raw: string): number {
	const day = /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
	if (!Number.isInteger(day) || day < 1 || day > DAYS) error(404, 'そんな日はありません');
	return day;
}

/** フォームの送信先（`?/comment` など）ではなく、記事ページに戻す。 */
function loginRedirect(url: URL, cal: number) {
	return redirect(303, `/login?redirectTo=${encodeURIComponent(withCal(url.pathname, cal))}`);
}

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const day = parseDay(params.day);
	const cal = calOf(url);
	const today = resolveToday(url);
	const post = await loadPost(cal, day, locals.user?.id, today);
	// 公開日前・下書き・存在しない、を見分けられないよう、すべて同じ 404 にする。
	if (!post) error(404, 'この記事はまだ公開されていません');
	return {
		year: CALENDAR_YEAR,
		post,
		// 下書きのプレビューや公開日前には、コメント欄もリアクションもいいねも出さない。
		...(post.status === 'submitted' && !post.locked
			? {
					comments: await loadComments(cal, day, locals.user?.id, today),
					reactions: await loadReactions(cal, day, locals.user?.id, today),
					likes: await loadLikes(cal, day, locals.user?.id, today)
				}
			: { comments: null, reactions: null, likes: null }),
		commentMax: COMMENT_MAX,
		loggedIn: Boolean(locals.user)
	};
};

export const actions: Actions = {
	comment: async ({ request, params, locals, url }) => {
		const day = parseDay(params.day);
		const cal = calOf(url);
		if (!locals.user) return loginRedirect(url, cal);
		return addComment(locals.user.id, cal, day, resolveToday(url), await request.formData());
	},

	deleteComment: async ({ request, params, locals, url }) => {
		const day = parseDay(params.day);
		const cal = calOf(url);
		if (!locals.user) return loginRedirect(url, cal);
		return deleteComment(locals.user.id, cal, day, resolveToday(url), await request.formData());
	},

	heart: async ({ request, params, locals, url }) => {
		const day = parseDay(params.day);
		const cal = calOf(url);
		if (!locals.user) return loginRedirect(url, cal);
		return toggleHeart(locals.user.id, cal, day, resolveToday(url), await request.formData());
	}
};
