import { redirect } from '@sveltejs/kit';
import { CALENDAR_YEAR, HIDDEN_AUTHOR, HIDDEN_TITLE } from '#lib/calendar.ts';
import { isReportOpen, reportStats } from '#lib/report.ts';
import { demoEntries, loadEntries, resolveToday } from '#lib/server/entries.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const today = resolveToday(url);
	// 12月26日になるまでは公開しない。直接開かれたらトップへ戻す。
	if (!isReportOpen(today)) redirect(303, `/${url.search}`);

	// 書いた人の数を正しく数えるため、集計は名前を伏せる前のデータで行う。
	const viewerId = locals.user?.id;
	const entries =
		demoEntries(url, today, viewerId, { reveal: true }) ??
		(await loadEntries(viewerId, today, { reveal: true }));
	const stats = reportStats(entries, today);
	// ログインしていなければ、人数は見せても名前・アイコンと記事のタイトルは送らない。
	if (!viewerId) {
		stats.writers = stats.writers.map(() => ({ name: HIDDEN_AUTHOR, image: null }));
		for (const a of [stats.first, stats.last]) if (a) a.title = HIDDEN_TITLE;
	}
	return { year: CALENDAR_YEAR, stats };
};
