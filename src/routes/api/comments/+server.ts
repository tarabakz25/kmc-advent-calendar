import { error, json } from '@sveltejs/kit';
import { DAYS, parseCal } from '#lib/calendar.ts';
import { loadComments, postComment } from '#lib/server/comments.ts';
import { resolveToday } from '#lib/server/entries.ts';
import type { RequestHandler } from './$types';

function parseDay(raw: unknown): number {
	const day = Number(raw);
	if (!Number.isInteger(day) || day < 1 || day > DAYS) error(400, '日付が正しくありません');
	return day;
}

/**
 * カレンダーのモーダルに流すコメント。`?cal=1&day=3`。
 * コメントを受け付けていない記事なら null。ログインしていなければ件数だけ（記事ページと同じ）。
 */
export const GET: RequestHandler = async ({ url, locals }) => {
	const cal = parseCal(url.searchParams.get('cal'));
	if (cal === null) error(400, 'カレンダーが正しくありません');
	const day = parseDay(url.searchParams.get('day'));
	return json(await loadComments(cal, day, locals.user?.id, resolveToday(url)));
};

/** モーダルからコメントを書く。本文は JSON の `{ cal, day, body }`。ログインしている人だけ。 */
export const POST: RequestHandler = async ({ request, url, locals }) => {
	if (!locals.user) error(401, 'ログインしてください');
	const input = await request.json().catch(() => null);
	if (!input || typeof input !== 'object') error(400, '送信内容が正しくありません');
	const cal = parseCal(String(input.cal ?? ''));
	if (cal === null) error(400, 'カレンダーが正しくありません');
	const day = parseDay(input.day);
	const r = await postComment(locals.user.id, cal, day, resolveToday(url), input.body);
	if ('message' in r) error(r.status, r.message);
	return json(r.comment, { status: 201 });
};
