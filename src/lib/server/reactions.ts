import { and, asc, count, eq } from 'drizzle-orm';
import { db } from '#lib/server/db/index.ts';
import { reaction, user } from '#lib/server/db/schema.ts';
import { openEntry } from '#lib/server/comments.ts';
import {
	isReaction,
	REACTION_MAX_PER_USER,
	REACTION_POS_MAX,
	type ReactionEmoji,
	type ReactionGroup
} from '#lib/reactions.ts';

/**
 * 記事本文のリアクション。コメントを受け付けていない記事なら null。
 * 絵文字と件数は誰にでも見せ、付けた人（アイコン・名前）はログインした人にだけ送る
 * （カレンダーで名前を伏せるのと同じ）。付けられるのもログインした人だけ。
 */
export async function loadReactions(
	cal: number,
	day: number,
	viewerId: string | undefined,
	today: string
): Promise<ReactionGroup[] | null> {
	const target = await openEntry(cal, day, today);
	if (!target) return null;
	const rows = await db
		.select({
			id: reaction.id,
			userId: reaction.userId,
			block: reaction.block,
			offset: reaction.offset,
			emoji: reaction.emoji,
			name: user.name,
			image: user.image
		})
		.from(reaction)
		.innerJoin(user, eq(reaction.userId, user.id))
		.where(eq(reaction.entryId, target.id))
		.orderBy(asc(reaction.createdAt), asc(reaction.id));

	const groups = new Map<string, ReactionGroup>();
	for (const r of rows) {
		if (!isReaction(r.emoji)) continue;
		const key = `${r.block}:${r.offset}:${r.emoji}`;
		let g = groups.get(key);
		if (!g) {
			g = {
				block: r.block,
				offset: r.offset,
				emoji: r.emoji,
				count: 0,
				mine: null,
				users: viewerId ? [] : null
			};
			groups.set(key, g);
		}
		g.count++;
		const mine = Boolean(viewerId) && r.userId === viewerId;
		if (mine) g.mine = r.id;
		g.users?.push({ name: r.name, image: r.image ?? null, mine });
	}
	return [...groups.values()];
}

function parsePos(raw: unknown): number | null {
	const n = Number(raw);
	return Number.isInteger(n) && n >= 0 && n <= REACTION_POS_MAX ? n : null;
}

/** リアクションを付ける。同じ位置に同じ絵文字を付けていたら、それをそのまま返す。 */
export async function addReaction(
	userId: string,
	cal: number,
	day: number,
	today: string,
	input: { block?: unknown; offset?: unknown; emoji?: unknown }
): Promise<{ status: number; message: string } | { id: number; emoji: ReactionEmoji }> {
	const block = parsePos(input.block);
	const offset = parsePos(input.offset);
	if (block === null || offset === null)
		return { status: 400, message: '位置が正しくありません。' };
	if (!isReaction(input.emoji)) return { status: 400, message: 'そのリアクションは使えません。' };
	const emoji = input.emoji;

	const target = await openEntry(cal, day, today);
	if (!target) return { status: 404, message: 'この記事にはリアクションできません。' };

	const same = and(
		eq(reaction.entryId, target.id),
		eq(reaction.userId, userId),
		eq(reaction.block, block),
		eq(reaction.offset, offset),
		eq(reaction.emoji, emoji)
	);
	const [had] = await db.select({ id: reaction.id }).from(reaction).where(same);
	if (had) return { id: had.id, emoji };

	const [{ n }] = await db
		.select({ n: count() })
		.from(reaction)
		.where(and(eq(reaction.entryId, target.id), eq(reaction.userId, userId)));
	if (n >= REACTION_MAX_PER_USER)
		return {
			status: 429,
			message: `1つの記事に付けられるリアクションは${REACTION_MAX_PER_USER}個までです。`
		};

	const [row] = await db
		.insert(reaction)
		.values({ entryId: target.id, userId, block, offset, emoji })
		.onConflictDoNothing()
		.returning({ id: reaction.id });
	if (row) return { id: row.id, emoji };
	// 同時に2回押されたときは、先に入ったほうを返す。
	const [again] = await db.select({ id: reaction.id }).from(reaction).where(same);
	return again ? { id: again.id, emoji } : { status: 409, message: 'もう一度お試しください。' };
}

/** 自分のリアクションを取り消す。 */
export async function removeReaction(
	userId: string,
	cal: number,
	day: number,
	today: string,
	rawId: unknown
): Promise<{ status: number; message: string } | null> {
	const id = Number(rawId);
	if (!Number.isInteger(id) || id < 1)
		return { status: 400, message: 'リアクションが見つかりません。' };
	const target = await openEntry(cal, day, today);
	if (!target) return { status: 404, message: 'この記事にはリアクションできません。' };
	const gone = await db
		.delete(reaction)
		.where(and(eq(reaction.id, id), eq(reaction.entryId, target.id), eq(reaction.userId, userId)))
		.returning({ id: reaction.id });
	if (!gone.length) return { status: 404, message: 'リアクションが見つかりません。' };
	return null;
}
