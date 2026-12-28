import { DAYS, GENRES, phaseOf, type PublicEntry } from './calendar.ts';
import { statusOf } from './design.ts';

/** 最終レポートは開催が終わった翌日（12月26日 0 時 JST）から見られる。 */
export function isReportOpen(today: string): boolean {
	return phaseOf(today).kind === 'after';
}

export type ReportWriter = { name: string; image: string | null };
/** まとめの「最初と最後」に出す記事。 */
export type ReportArticle = { day: number; title: string };
/** その日の枠の状態。公開された記事があれば done、枠が埋まっただけなら res。 */
export type ReportDayState = 'done' | 'res' | 'open';

export type ReportStats = {
	/** 公開された記事の数（URL が登録されて公開日を過ぎたもの）。 */
	published: number;
	/** 予約も含めて埋まった枠の数。 */
	filled: number;
	/** 埋まった枠の割合（%）。 */
	coverage: number;
	writers: ReportWriter[];
	genres: { key: string; label: string; color: string; n: number }[];
	/** いちばん多かったジャンル。ジャンルが1つも付いていなければ null。 */
	topGenre: { key: string; label: string } | null;
	/** 枠が埋まった日。ツリーの飾りとモザイクに使う。 */
	filledDays: number[];
	/** 1〜25 日それぞれの状態（添字 0 が 1 日）。まとめのモザイクとタイムラインに使う。 */
	dayStates: ReportDayState[];
	/** いちばん早い日・遅い日に公開された記事。公開された記事がなければ null。 */
	first: ReportArticle | null;
	last: ReportArticle | null;
};

export function reportStats(entries: PublicEntry[], today: string): ReportStats {
	const done = entries.filter((e) => statusOf(e, today) === 'done');
	const published = done.length;

	// PublicEntry には利用者 ID を載せていないので、表示名とアイコンの組で同じ人をまとめる。
	const writers = new Map<string, ReportWriter>();
	for (const e of entries)
		writers.set(`${e.author}\n${e.image ?? ''}`, { name: e.author, image: e.image });

	const genres = GENRES.map((g) => ({
		key: g.key,
		label: g.label,
		color: g.color,
		n: entries.filter((e) => e.genre === g.key).length
	}));
	// 同数なら GENRES の並び順で先のものを選ぶ（sort は安定）。
	const top = [...genres].sort((a, b) => b.n - a.n)[0];

	// カレンダーが複数あるときは、同じ日のどれかが公開されていれば「公開」とする。
	const dayStates = Array.from({ length: DAYS }, (_, i): ReportDayState => {
		const day = entries.filter((e) => e.day === i + 1);
		if (day.some((e) => statusOf(e, today) === 'done')) return 'done';
		return day.length ? 'res' : 'open';
	});
	// 同じ日ならカレンダー 1 の記事を先にする。
	const ordered = [...done].sort((a, b) => a.day - b.day || a.cal - b.cal);
	const toArticle = (e: PublicEntry | undefined): ReportArticle | null =>
		e ? { day: e.day, title: e.title } : null;

	return {
		published,
		filled: entries.length,
		coverage: Math.round((entries.length / DAYS) * 100),
		writers: [...writers.values()],
		genres,
		topGenre: top && top.n > 0 ? { key: top.key, label: top.label } : null,
		filledDays: entries.map((e) => e.day),
		dayStates,
		first: toArticle(ordered[0]),
		last: toArticle(ordered.find((e) => e.day === ordered.at(-1)?.day))
	};
}
