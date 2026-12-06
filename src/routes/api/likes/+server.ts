import { error, json } from '@sveltejs/kit';
import { DAYS, parseCal } from '#lib/calendar.ts';
import { resolveToday } from '#lib/server/entries.ts';
import { addLikes, clearLikes } from '#lib/server/likes.ts';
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

/**
 * いいねを足す。JSON の `{ cal, day, add }`（add は 1〜10）。ログインしている人だけ。
 * 返すのは自分の回数 `{ mine }` だけで、合計は返さない。
 */
export const POST: RequestHandler = async ({ request, url, locals }) => {
	if (!locals.user) error(401, 'ログインしてください');
	const { input, cal, day } = await readInput(request);
	const r = await addLikes(locals.user.id, cal, day, resolveToday(url), input.add);
	if ('message' in r) error(r.status, r.message);
	return json(r);
};

/** 自分のいいねを取り消す。JSON の `{ cal, day }`。 */
export const DELETE: RequestHandler = async ({ request, url, locals }) => {
	if (!locals.user) error(401, 'ログインしてください');
	const { cal, day } = await readInput(request);
	const r = await clearLikes(locals.user.id, cal, day, resolveToday(url));
	if (r) error(r.status, r.message);
	return new Response(null, { status: 204 });
};
