import { and, eq, sql, sum } from 'drizzle-orm';
import { db } from '#lib/server/db/index.ts';
import { entryLike } from '#lib/server/db/schema.ts';
import { openEntry } from '#lib/server/comments.ts';
import { LIKE_MAX, type LikeState } from '#lib/likes.ts';

/**
 * 記事ページ用のいいねの状態。いいねを受け付けていない記事なら null（コメントと同じ条件）。
 * 合計は記事を書いた人にだけ返す。
 */
export async function loadLikes(
	cal: number,
	day: number,
	viewerId: string | undefined,
	today: string
): Promise<LikeState | null> {
	const target = await openEntry(cal, day, today);
	if (!target) return null;
	const own = Boolean(viewerId) && target.userId === viewerId;
	if (own) return { mine: 0, own, total: await totalOf(target.id) };
	if (!viewerId) return { mine: 0, own, total: null };
	return { mine: await mineOf(target.id, viewerId), own, total: null };
}

async function totalOf(entryId: number): Promise<number> {
	const [row] = await db
		.select({ total: sum(entryLike.count) })
		.from(entryLike)
		.where(eq(entryLike.entryId, entryId));
	return Number(row?.total ?? 0);
}

async function mineOf(entryId: number, userId: string): Promise<number> {
	const [row] = await db
		.select({ count: entryLike.count })
		.from(entryLike)
		.where(and(eq(entryLike.entryId, entryId), eq(entryLike.userId, userId)));
	return row?.count ?? 0;
}

/**
 * いいねを `add` 回足す（続けて押されたぶんをまとめて送れる）。LIKE_MAX を超えたぶんは捨てる。
 * 返すのは足したあとの自分の回数だけ（合計は返さない）。
 */
export async function addLikes(
	userId: string,
	cal: number,
	day: number,
	today: string,
	rawAdd: unknown
): Promise<{ status: number; message: string } | { mine: number }> {
	const add = Number(rawAdd);
	if (!Number.isInteger(add) || add < 1 || add > LIKE_MAX)
		return { status: 400, message: 'いいねの数が正しくありません。' };

	const target = await openEntry(cal, day, today);
	if (!target) return { status: 404, message: 'この記事にはいいねできません。' };
	if (target.userId === userId) return { status: 403, message: '自分の記事にはいいねできません。' };

	// 同時に押されても上限を超えないよう、足し算と上限の切り詰めを DB の中で1回で済ませる。
	const [row] = await db
		.insert(entryLike)
		.values({ entryId: target.id, userId, count: add })
		.onConflictDoUpdate({
			target: [entryLike.entryId, entryLike.userId],
			set: {
				count: sql`least(${entryLike.count} + ${add}, ${LIKE_MAX})`,
				updatedAt: new Date()
			}
		})
		.returning({ count: entryLike.count });
	return { mine: row.count };
}

/** 自分のいいねを取り消して 0 回に戻す。 */
export async function clearLikes(
	userId: string,
	cal: number,
	day: number,
	today: string
): Promise<{ status: number; message: string } | null> {
	const target = await openEntry(cal, day, today);
	if (!target) return { status: 404, message: 'この記事にはいいねできません。' };
	await db
		.delete(entryLike)
		.where(and(eq(entryLike.entryId, target.id), eq(entryLike.userId, userId)));
	return null;
}
