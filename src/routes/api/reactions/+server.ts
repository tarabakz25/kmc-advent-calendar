import { error, json } from '@sveltejs/kit';
import { DAYS, parseCal } from '#lib/calendar.ts';
import { resolveToday } from '#lib/server/entries.ts';
import { addReaction, removeReaction } from '#lib/server/reactions.ts';
import type { RequestHandler } from './$types';

async function readInput(request: Request) {
	const input = await request.json().catch(() => null);
	if (!input || typeof input !== 'object') error(400, '送信内容が正しくありません');
	const cal = parseCal(String(input.cal ?? ''));
	if (cal === null) error(400, 'カレンダーが正しくありません');
	const day = Number(input.day);
	if (!Number.isInteger(day) || day < 1 || day > DAYS) error(400, '日付が正しくありません');
	return { input: input as Record<string, unknown>, cal, day };
}

/** 本文にリアクションを付ける。JSON の `{ cal, day, block, offset, emoji }`。ログインしている人だけ。 */
export const POST: RequestHandler = async ({ request, url, locals }) => {
	if (!locals.user) error(401, 'ログインしてください');
	const { input, cal, day } = await readInput(request);
	const r = await addReaction(locals.user.id, cal, day, resolveToday(url), input);
	if ('message' in r) error(r.status, r.message);
	return json(r, { status: 201 });
};

/** 自分のリアクションを取り消す。JSON の `{ cal, day, id }`。 */
export const DELETE: RequestHandler = async ({ request, url, locals }) => {
	if (!locals.user) error(401, 'ログインしてください');
	const { input, cal, day } = await readInput(request);
	const r = await removeReaction(locals.user.id, cal, day, resolveToday(url), input.id);
	if (r) error(r.status, r.message);
	return new Response(null, { status: 204 });
};
