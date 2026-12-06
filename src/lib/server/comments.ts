import { fail } from '@sveltejs/kit';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import { CALENDAR_YEAR, dayOffset } from '#lib/calendar.ts';
import { db } from '#lib/server/db/index.ts';
import { comment, commentHeart, entry, user } from '#lib/server/db/schema.ts';
import { COMMENT_MAX, type PublicComment } from '#lib/comments.ts';

export { COMMENT_MAX, type PublicComment };

/**
 * コメントを受け付けている記事の枠を取る。記事 URL が登録済み（サイト内なら投稿済み）で、公開日を過ぎたもの。
 * Qiita・Zenn など外部の記事にも、カレンダーからコメントできる。下書きや公開日前の記事には、本人でもコメントできない。
 */
export async function openEntry(cal: number, day: number, today: string) {
	if (dayOffset(day, today) > 0) return null;
	const [row] = await db
		.select({ id: entry.id, userId: entry.userId, url: entry.url })
		.from(entry)
		.where(and(eq(entry.year, CALENDAR_YEAR), eq(entry.cal, cal), eq(entry.day, day)));
	if (!row?.url) return null;
	return row;
}

/**
 * 記事ページ用のコメント一覧（返信も同じ一覧に、書いた順で入れる）。コメントを受け付けていない記事なら null。
 * ログインしていない人には件数だけ返し、名前・本文・ハートは送らない（カレンダーで名前を伏せるのと同じ）。
 */
export async function loadComments(
	cal: number,
	day: number,
	viewerId: string | undefined,
	today: string
): Promise<{ count: number; items: PublicComment[] | null } | null> {
	const target = await openEntry(cal, day, today);
	if (!target) return null;
	const rows = await db
		.select({
			id: comment.id,
			body: comment.body,
			userId: comment.userId,
			parentId: comment.parentId,
			createdAt: comment.createdAt,
			author: user.name,
			image: user.image
		})
		.from(comment)
		.innerJoin(user, eq(comment.userId, user.id))
		.where(eq(comment.entryId, target.id))
		.orderBy(asc(comment.createdAt), asc(comment.id));
	if (!viewerId) return { count: rows.length, items: null };

	const hearts = await db
		.select({
			commentId: commentHeart.commentId,
			n: count(),
			mine: sql<boolean>`bool_or(${commentHeart.userId} = ${viewerId})`
		})
		.from(commentHeart)
		.innerJoin(comment, eq(commentHeart.commentId, comment.id))
		.where(eq(comment.entryId, target.id))
		.groupBy(commentHeart.commentId);
	const heartOf = new Map(hearts.map((h) => [h.commentId, h]));

	return {
		count: rows.length,
		items: rows.map((r) => ({
			id: r.id,
			body: r.body,
			author: r.author,
			image: r.image ?? null,
			createdAt: r.createdAt.toISOString(),
			deletable: r.userId === viewerId || target.userId === viewerId,
			parentId: r.parentId,
			hearts: heartOf.get(r.id)?.n ?? 0,
			hearted: Boolean(heartOf.get(r.id)?.mine)
		}))
	};
}

/**
 * コメントを書く（フォームと API の共通部分）。`rawParent` があれば、そのコメントへの返信にする。
 * 失敗したときは `{ status, message }`、書けたら作ったコメントを返す。
 */
export async function postComment(
	userId: string,
	cal: number,
	day: number,
	today: string,
	raw: unknown,
	rawParent: unknown = null
): Promise<{ status: number; message: string } | { comment: PublicComment }> {
	const body = String(raw ?? '')
		.replace(/\r\n?/g, '\n')
		.trim();
	if (!body) return { status: 400, message: 'コメントを入力してください。' };
	if (body.length > COMMENT_MAX)
		return { status: 400, message: `コメントは${COMMENT_MAX}文字以内にしてください。` };

	const target = await openEntry(cal, day, today);
	if (!target) return { status: 404, message: 'この記事にはコメントできません。' };

	let parentId: number | null = null;
	if (rawParent !== null && rawParent !== undefined && rawParent !== '') {
		const id = Number(rawParent);
		if (!Number.isInteger(id) || id < 1)
			return { status: 400, message: '返信先のコメントが見つかりません。' };
		const [parent] = await db
			.select({ id: comment.id, parentId: comment.parentId })
			.from(comment)
			.where(and(eq(comment.id, id), eq(comment.entryId, target.id)));
		if (!parent) return { status: 404, message: '返信先のコメントが見つかりません。' };
		// 返信への返信は、いちばん上のコメントにぶら下げる（1段だけにする）。
		parentId = parent.parentId ?? parent.id;
	}

	const [row] = await db
		.insert(comment)
		.values({ entryId: target.id, userId, body, parentId })
		.returning({ id: comment.id, createdAt: comment.createdAt });
	const [me] = await db
		.select({ name: user.name, image: user.image })
		.from(user)
		.where(eq(user.id, userId));
	return {
		comment: {
			id: row.id,
			body,
			author: me?.name ?? '',
			image: me?.image ?? null,
			createdAt: row.createdAt.toISOString(),
			deletable: true,
			parentId,
			hearts: 0,
			hearted: false
		}
	};
}

/** 記事ページのフォームからコメントを書く。 */
export async function addComment(
	userId: string,
	cal: number,
	day: number,
	today: string,
	form: FormData
) {
	const body = form.get('body');
	const parent = form.get('parentId');
	const r = await postComment(userId, cal, day, today, body, parent);
	if ('message' in r)
		return fail(r.status, {
			commentError: r.message,
			body: String(body ?? ''),
			// 返信の失敗なら、どの返信欄のエラーかを返す。
			replyTo: parent ? Number(parent) : null
		});
	return { commented: true as const };
}

/** コメントを消す。書いた本人か、記事を書いた人だけ。 */
export async function deleteComment(
	userId: string,
	cal: number,
	day: number,
	today: string,
	form: FormData
) {
	const id = Number(form.get('id'));
	if (!Number.isInteger(id) || id < 1)
		return fail(400, { commentError: 'コメントが見つかりません。' });

	const target = await openEntry(cal, day, today);
	if (!target) return fail(404, { commentError: 'この記事にはコメントできません。' });

	const [row] = await db
		.select({ userId: comment.userId })
		.from(comment)
		.where(and(eq(comment.id, id), eq(comment.entryId, target.id)));
	if (!row) return fail(404, { commentError: 'コメントが見つかりません。' });
	if (row.userId !== userId && target.userId !== userId)
		return fail(403, { commentError: 'このコメントは消せません。' });

	await db.delete(comment).where(eq(comment.id, id));
	return { deleted: true as const };
}

/** コメントのハートを付ける／外す。付けていなければ付け、付けていれば外す。 */
export async function toggleHeart(
	userId: string,
	cal: number,
	day: number,
	today: string,
	form: FormData
) {
	const id = Number(form.get('id'));
	if (!Number.isInteger(id) || id < 1)
		return fail(400, { commentError: 'コメントが見つかりません。' });

	const target = await openEntry(cal, day, today);
	if (!target) return fail(404, { commentError: 'この記事にはコメントできません。' });

	const [row] = await db
		.select({ id: comment.id })
		.from(comment)
		.where(and(eq(comment.id, id), eq(comment.entryId, target.id)));
	if (!row) return fail(404, { commentError: 'コメントが見つかりません。' });

	const mine = and(eq(commentHeart.commentId, id), eq(commentHeart.userId, userId));
	const gone = await db.delete(commentHeart).where(mine).returning({ id: commentHeart.id });
	if (!gone.length)
		await db.insert(commentHeart).values({ commentId: id, userId }).onConflictDoNothing();
	return { hearted: !gone.length };
}
