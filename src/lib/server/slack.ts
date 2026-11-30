/**
 * Slack に投稿する処理。
 *
 * - notifyDaily: 毎日 SLACK_POST_HOUR 時にチャンネルに投稿する。開始前は「開始まであと N 日」と空き枠の募集、
 *   期間中は「今日公開された記事」と「明日の予告」を1つのメッセージにまとめる（先頭に @here）。
 * - notifyPublished: 日次メッセージの後や公開日より後に URL が登録された記事を、遅れてチャンネルに投稿する。
 * - notifyReminders: 担当日の3日前・前日に URL が未登録なら本人に DM する。
 * - notifyFull: カレンダーの全枠が予約で埋まったらチャンネルに投稿する（ラインナップはスレッドへ）。
 * - notifyComplete: 最終日の翌日以降、カレンダーの全日程の記事が出揃ったらチャンネルに投稿する。
 *   どちらもカレンダー（cal）ごとに「N枚目のカレンダー」として1回ずつ。
 *
 * - Vercel: Cron（/api/cron/slack）が notifyAll を、URL が登録されたとき（saveEntry）に notifyPublished を呼ぶ。
 * - Docker: scripts/slack-bot.ts が常駐して 5 分ごとに notifyAll を呼ぶ。
 *
 * $app/* に依存させないこと（scripts/slack-bot.ts から Bun で直接読み込むため）。
 */
import { and, asc, eq, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import {
	absoluteUrl,
	CALENDAR_YEAR,
	CAL_LIST,
	CALENDARS,
	DAYS,
	dayOffset,
	genreOf,
	phaseOf,
	platformOf,
	todayInJst,
	weekdayOf,
	withCal
} from '../calendar.ts';
import { entry, slackLog, user } from './db/schema.ts';
import { SLACK_TEMPLATES } from './slack-templates.ts';

export type SlackConfig = {
	token: string;
	channel: string;
	/** カレンダーへのリンク用（末尾の / なし）。 */
	origin?: string;
	/** この時刻(JST)より前は投稿しない。 */
	postHour: number;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PostgresJsDatabase<any>;

/** 環境変数から設定を作る。トークンかチャンネルがなければ null（Slack 連携は無効）。 */
export function slackConfigFrom(env: Record<string, string | undefined>): SlackConfig | null {
	const get = (name: string) => env[name]?.trim() || undefined;
	const token = get('SLACK_BOT_TOKEN');
	const channel = get('SLACK_CHANNEL_ID');
	if (!token || !channel) return null;
	return {
		token,
		channel,
		origin: get('ORIGIN')?.replace(/\/$/, ''),
		postHour: Number(get('SLACK_POST_HOUR') ?? 13)
	};
}

class SlackApiError extends Error {
	constructor(
		readonly method: string,
		readonly code: string
	) {
		super(`Slack API error (${method}): ${code}`);
	}
}

/**
 * Slack Web API を呼ぶ。`form` を true にすると x-www-form-urlencoded で送る
 * （users.lookupByEmail など JSON を受け付けないメソッド用）。
 */
async function slackApi<T = Record<string, unknown>>(
	config: SlackConfig,
	method: string,
	body: Record<string, unknown>,
	{ form = false } = {}
): Promise<T> {
	const res = await fetch(`https://slack.com/api/${method}`, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${config.token}`,
			'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json; charset=utf-8'
		},
		body: form
			? new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)]))
			: JSON.stringify(body)
	});
	const json = (await res.json()) as { ok: boolean; error?: string } & T;
	if (!json.ok) throw new SlackApiError(method, json.error ?? String(res.status));
	return json;
}

/** チャンネルに投稿する。body に channel を入れればそちらに投稿する。 */
export async function postMessage(config: SlackConfig, body: Record<string, unknown>) {
	const res = await slackApi<{ ts: string; channel: string }>(config, 'chat.postMessage', {
		channel: config.channel,
		...body
	});
	return { ts: res.ts, channel: res.channel };
}

/** スレッドに続けて投稿するメッセージを持てるメッセージ。 */
export type ThreadedMessage = Record<string, unknown> & { thread?: Record<string, unknown>[] };

/**
 * メッセージを投稿し、`thread` があればそのスレッドに続けて投稿する。
 * 親の投稿に失敗したら例外を投げる。スレッドへの投稿の失敗はログに出すだけ
 * （親はもう投稿済みなので、やり直すと親が二重になる）。
 */
export async function postWithThread(config: SlackConfig, message: ThreadedMessage) {
	const { thread = [], ...body } = message;
	const parent = await postMessage(config, body);
	for (const reply of thread) {
		try {
			await postMessage(config, { ...reply, channel: parent.channel, thread_ts: parent.ts });
		} catch (err) {
			console.error('[slack] スレッドへの投稿に失敗しました', err);
		}
	}
	return parent;
}

/** メールアドレスから Slack のユーザーID を探す。見つからなければ null。 */
export async function lookupSlackUser(config: SlackConfig, email: string) {
	try {
		const res = await slackApi<{ user: { id: string } }>(
			config,
			'users.lookupByEmail',
			{ email },
			{ form: true }
		);
		return res.user.id;
	} catch (err) {
		if (err instanceof SlackApiError && err.code === 'users_not_found') return null;
		throw err;
	}
}

/** ユーザーに DM を送る。 */
export async function sendDirectMessage(
	config: SlackConfig,
	userId: string,
	body: Record<string, unknown>
) {
	const res = await slackApi<{ channel: { id: string } }>(config, 'conversations.open', {
		users: userId
	});
	await postMessage(config, { ...body, channel: res.channel.id });
}

/** Slack の mrkdwn で意味を持つ文字をエスケープする。 */
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** テンプレートの `{名前}` を vars の値で置き換える。知らない名前はそのまま残す。 */
export function fill(template: string, vars: Record<string, string>) {
	return template.replace(/\{(\w+)\}/g, (m, key: string) => vars[key] ?? m);
}

export type Article = {
	/** どのカレンダーの記事か（1 始まり）。 */
	cal: number;
	day: number;
	title: string;
	url: string;
	author: string;
	genre: string | null;
};

/** メッセージに出すカレンダーの名前。カレンダーが1つだけなら空（出さない）。 */
const calNameOf = (cal: number) => (CALENDARS > 1 ? `${cal}枚目のカレンダー` : '');

/** カレンダーページの URL。`cal` を渡すとそのカレンダーを開く。 */
const calendarUrl = (origin: string | undefined, cal = 1) =>
	origin ? `${origin}${withCal('/calendar', cal)}` : '';

/**
 * 公開のお知らせメッセージ（chat.postMessage の body）を作る。文面は slack-templates.ts。
 * 同じ日の記事が複数（カレンダーごとに1本ずつ）あれば、1つのメッセージに並べる。
 */
export function messageOf(articles: Article[], origin?: string) {
	const t = SLACK_TEMPLATES.published;
	const sorted = [...articles].sort((a, b) => a.cal - b.cal);
	const first = sorted[0];
	const cals = new Set(sorted.map((a) => a.cal));
	const head = {
		year: String(CALENDAR_YEAR),
		day: String(first.day),
		weekday: weekdayOf(first.day),
		calendar: calendarUrl(origin, cals.size === 1 ? first.cal : 1)
	};
	// mrkdwn に埋め込む値はエスケープする（URL はリンク記法の中で使うのでそのまま）。
	const toMd = (raw: Record<string, string>) =>
		Object.fromEntries(
			Object.entries(raw).map(([k, v]) => [k, k === 'url' || k === 'calendar' ? v : escape(v)])
		);

	const items = sorted.map((a) => {
		const raw: Record<string, string> = {
			...head,
			title: a.title,
			// サイト内の記事（/posts/N）は絶対 URL にしないと Slack でリンクにならない。
			url: absoluteUrl(a.url, origin),
			author: a.author,
			calName: calNameOf(a.cal),
			genre: genreOf(a.genre)?.label ?? '',
			platform: platformOf(a.url)
		};
		const md = toMd(raw);
		// 値が空の項目（ジャンル未選択など）は、置き換え前後で文字が残っていても省く。
		const meta = t.meta
			.filter((item) => [...item.matchAll(/\{(\w+)\}/g)].every(([, key]) => raw[key]))
			.map((item) => fill(item, md))
			.join(t.separator);
		return {
			block: {
				type: 'section',
				text: { type: 'mrkdwn', text: `*${fill(t.title, md)}*${meta ? `\n${meta}` : ''}` }
			},
			fallback: fill(t.fallbackItem, raw)
		};
	});

	const headline = fill(t.headline, toMd(head));
	return {
		text: fill(t.fallback, {
			headline: fill(t.headline, head),
			items: items.map((i) => i.fallback).join('\n')
		}),
		unfurl_links: true,
		blocks: [
			{ type: 'section', text: { type: 'mrkdwn', text: `*${headline}*` } },
			...items.map((i) => i.block),
			...(head.calendar && t.footer
				? [{ type: 'context', elements: [{ type: 'mrkdwn', text: fill(t.footer, head) }] }]
				: [])
		]
	};
}

/** 投稿してよい時刻（JST で postHour 時以降）か。 */
function isPostTime(config: SlackConfig, now: Date) {
	const hour = Number(
		new Intl.DateTimeFormat('en-US', {
			timeZone: 'Asia/Tokyo',
			hour: 'numeric',
			hourCycle: 'h23'
		}).format(now)
	);
	return hour >= config.postHour;
}

/**
 * 公開日を迎えていて、まだ投稿していない記事を投稿する。投稿した記事の数を返す。
 * 今日の記事は日次メッセージ（notifyDaily）に載せるので、ここで投稿するのは
 * 日次メッセージの後に URL が登録された記事と、公開日より後に URL が登録された記事だけ。
 * 同じ日の記事がまとめて見つかったら（カレンダーが複数あるとき）、1つのメッセージにまとめる。
 * 二重投稿は entry.slack_notified_at で防ぐ（同時に呼ばれても1回だけ）。
 */
export async function notifyPublished(db: Db, config: SlackConfig, now = new Date()) {
	const today = todayInJst(now);
	if (!isPostTime(config, now)) return 0;

	// 今日まで（12月の何日目まで）が公開済みか。12月より前なら 0 以下になって何も選ばれない。
	const lastDay = 1 - dayOffset(1, today);
	if (lastDay < 1) return 0;

	const rows = await db
		.select({
			id: entry.id,
			cal: entry.cal,
			day: entry.day,
			title: entry.title,
			url: entry.url,
			genre: entry.genre,
			author: user.name
		})
		.from(entry)
		.innerJoin(user, eq(entry.userId, user.id))
		.where(
			and(
				eq(entry.year, CALENDAR_YEAR),
				lte(entry.day, lastDay),
				isNotNull(entry.url),
				isNull(entry.slackNotifiedAt)
			)
		)
		.orderBy(asc(entry.day), asc(entry.cal));

	// 今日の記事は日次メッセージにまとめて載せるので、日次メッセージを送るまでは投稿しない。
	const phase = phaseOf(today);
	let targets = rows;
	if (phase.kind === 'running' && rows.some((r) => r.day === phase.day)) {
		const sent = await db
			.select({ key: slackLog.key })
			.from(slackLog)
			.where(eq(slackLog.key, dailyKey(today)));
		if (sent.length === 0) targets = rows.filter((r) => r.day !== phase.day);
	}

	const byDay = Map.groupBy(targets, (r) => r.day);
	let posted = 0;
	for (const [day, group] of byDay) {
		// 先に「投稿済み」を取ってから投稿する。取れなかった記事は他のプロセスが投稿済み。
		const claimed = await db
			.update(entry)
			.set({ slackNotifiedAt: new Date() })
			.where(
				and(
					inArray(
						entry.id,
						group.map((r) => r.id)
					),
					isNull(entry.slackNotifiedAt)
				)
			)
			.returning({ id: entry.id });
		const ids = new Set(claimed.map((c) => c.id));
		const articles = group.filter((r) => ids.has(r.id));
		if (articles.length === 0) continue;

		try {
			await postMessage(
				config,
				messageOf(
					articles.map((r) => ({ ...r, url: r.url! })),
					config.origin
				)
			);
			console.log(
				`[slack] 12/${day} の ${articles.map((r) => `「${r.title}」`).join('')}を投稿しました`
			);
			posted += articles.length;
		} catch (err) {
			// 失敗したら戻して、次の確認で再挑戦する。
			await db
				.update(entry)
				.set({ slackNotifiedAt: null })
				.where(inArray(entry.id, [...ids]));
			throw err;
		}
	}
	return posted;
}

/** 開始の何日前に「開始まであと N 日」を投稿するか。 */
export const COUNTDOWN_DAYS_BEFORE = [5, 1] as const;

/** 日付を `12/3(木)` の形にする。 */
const shortDate = (day: number) => `12/${day}(${weekdayOf(day)})`;

/** 明日の予告やカウントダウンに使う、予約済みの枠。 */
export type Reservation = { cal: number; day: number; title: string; author: string };

/**
 * 日次メッセージを作る。投稿しない日（カウントダウンの日以外の開始前・最終日の翌日以降）は null。
 * - 開始前: 開始まであと N 日（COUNTDOWN_DAYS_BEFORE の日だけ）と空き枠の募集
 * - 期間中: 今日公開された記事（`published`）と明日の予告を1つのメッセージにまとめる
 *   （最終日は明日の予告なし。最終日に公開された記事もなければ null）
 */
export function dailyMessageOf(
	reservations: Reservation[],
	today: string,
	origin?: string,
	published: Article[] = []
) {
	const t = SLACK_TEMPLATES.daily;
	const phase = phaseOf(today);
	const base = { year: String(CALENDAR_YEAR), calendar: calendarUrl(origin) };

	/** 各セクション（太字の見出し＋本文）。見出しは1行まるごと太字にする（全角文字の直前・直後の * は効かないため）。 */
	const sections: { headline: string; body?: string; plain?: string }[] = [];
	if (phase.kind === 'before') {
		if (!(COUNTDOWN_DAYS_BEFORE as readonly number[]).includes(phase.daysToStart)) return null;
		// 開始日以降で空いている日を、カレンダーごとに数える。
		const openLines = CAL_LIST.flatMap((cal) => {
			const taken = new Set(reservations.filter((r) => r.cal === cal).map((r) => r.day));
			const open = Array.from({ length: DAYS }, (_, i) => i + 1).filter((day) => !taken.has(day));
			if (open.length === 0) return [];
			const vars = {
				count: String(open.length),
				days: open.map(shortDate).join('、'),
				calName: calNameOf(cal)
			};
			return [fill(CALENDARS > 1 ? t.openSlotsCal : t.openSlots, vars)];
		});
		sections.push({
			headline: fill(phase.daysToStart === 1 ? t.countdownTomorrow : t.countdown, {
				...base,
				daysLeft: String(phase.daysToStart)
			}),
			body: openLines.length ? openLines.join('\n') : t.full
		});
	} else if (phase.kind === 'running') {
		// 今日公開された記事。
		const articles = published.filter((a) => a.day === phase.day).sort((a, b) => a.cal - b.cal);
		if (articles.length > 0) {
			const vars = { ...base, day: String(phase.day), weekday: weekdayOf(phase.day) };
			const item = (a: Article, md: boolean) =>
				fill(t.todayItem, {
					...vars,
					url: absoluteUrl(a.url, origin),
					title: md ? escape(a.title) : a.title,
					author: md ? escape(a.author) : a.author,
					calName: calNameOf(a.cal)
				});
			sections.push({
				headline: fill(t.today, vars),
				body: articles.map((a) => item(a, true)).join('\n'),
				plain: articles
					.map((a) => `${a.title} ${absoluteUrl(a.url, origin)} by ${a.author}`)
					.join('\n')
			});
		}

		// 明日の予告（最終日はなし）。
		if (phase.day < DAYS) {
			const day = phase.day + 1;
			const rs = reservations.filter((r) => r.day === day).sort((a, b) => a.cal - b.cal);
			const vars = { ...base, day: String(day), weekday: weekdayOf(day) };
			if (rs.length === 0) {
				sections.push({ headline: fill(t.tomorrowOpen, vars) });
			} else {
				const item = (r: Reservation, md: boolean) =>
					fill(t.tomorrowItem, {
						...vars,
						title: md ? escape(r.title) : r.title,
						author: md ? escape(r.author) : r.author,
						calName: calNameOf(r.cal)
					});
				sections.push({
					headline: fill(t.tomorrow, { ...vars, count: String(rs.length) }),
					body: rs.map((r) => item(r, true)).join('\n'),
					plain: rs.map((r) => item(r, false)).join('\n')
				});
			}
		}
	}
	if (sections.length === 0) return null;

	const mention = t.mention ? `${t.mention} ` : '';
	return {
		text:
			mention +
			sections
				.map((sec) => [sec.headline, sec.plain ?? sec.body].filter(Boolean).join('\n'))
				.join('\n\n'),
		unfurl_links: false,
		blocks: [
			...sections.map((sec, i) => ({
				type: 'section',
				text: {
					type: 'mrkdwn',
					text: `${i === 0 ? mention : ''}*${sec.headline}*${sec.body ? `\n${sec.body}` : ''}`
				}
			})),
			...(base.calendar
				? [{ type: 'context', elements: [{ type: 'mrkdwn', text: fill(t.footer, base) }] }]
				: [])
		]
	};
}

/** URL 未登録のリマインドの対象。 */
export type Reminder = {
	cal: number;
	day: number;
	title: string;
	author: string;
	daysLeft: number;
};

/** URL 未登録のリマインドを作る。DM でもチャンネルでも同じ文面。 */
export function reminderMessageOf(r: Reminder, origin?: string) {
	const t = SLACK_TEMPLATES.reminder;
	const page = origin ? `${origin}${withCal(`/day/${r.day}`, r.cal)}` : '';
	const vars = {
		year: String(CALENDAR_YEAR),
		day: String(r.day),
		weekday: weekdayOf(r.day),
		title: escape(r.title),
		author: escape(r.author),
		calName: calNameOf(r.cal),
		when: r.daysLeft === 1 ? '明日' : `${r.daysLeft}日後`,
		page
	};
	const text = fill(t.text, vars);
	return {
		text,
		blocks: [
			{ type: 'section', text: { type: 'mrkdwn', text } },
			...(page
				? [{ type: 'context', elements: [{ type: 'mrkdwn', text: fill(t.footer, vars) }] }]
				: [])
		]
	};
}

/** 行を ITEMS_PER_BLOCK 行ずつの section ブロックにまとめる。 */
const listBlocks = (lines: string[]) =>
	Array.from({ length: Math.ceil(lines.length / ITEMS_PER_BLOCK) }, (_, i) => ({
		type: 'section',
		text: {
			type: 'mrkdwn',
			text: lines.slice(i * ITEMS_PER_BLOCK, (i + 1) * ITEMS_PER_BLOCK).join('\n')
		}
	}));

/**
 * `cal` 枚目のカレンダーの全枠が予約で埋まったときのお知らせを作る。ラインナップはスレッドに流す。
 * 次のカレンダーがあれば、そちらで予約できることを添える。
 */
export function fullMessageOf(reservations: Reservation[], cal: number, origin?: string) {
	const t = SLACK_TEMPLATES.full;
	const hasNext = cal < CALENDARS;
	const vars = {
		year: String(CALENDAR_YEAR),
		nth: String(cal),
		next: String(cal + 1),
		count: String(reservations.length),
		authors: String(new Set(reservations.map((r) => r.author)).size),
		calendar: calendarUrl(origin, cal),
		nextCalendar: hasNext ? calendarUrl(origin, cal + 1) : ''
	};
	const items = [...reservations]
		.sort((a, b) => a.day - b.day)
		.map((r) =>
			fill(t.item, {
				day: String(r.day),
				weekday: weekdayOf(r.day),
				title: escape(r.title),
				author: escape(r.author)
			})
		);
	const headline = fill(t.headline, vars);
	return {
		text: headline,
		blocks: [
			{ type: 'section', text: { type: 'mrkdwn', text: `*${headline}*` } },
			{
				type: 'section',
				text: {
					type: 'mrkdwn',
					text: [fill(t.thanks, vars), hasNext ? fill(t.nextOpen, vars) : '']
						.filter(Boolean)
						.join('\n')
				}
			},
			{
				type: 'context',
				elements: [
					{
						type: 'mrkdwn',
						text: [
							t.threadHint,
							vars.calendar ? fill(t.footer, vars) : '',
							vars.nextCalendar ? fill(t.nextFooter, vars) : ''
						]
							.filter(Boolean)
							.join('　')
					}
				]
			}
		],
		thread: [
			{
				text: fill(t.listHeader, vars),
				blocks: [
					{ type: 'section', text: { type: 'mrkdwn', text: `*${fill(t.listHeader, vars)}*` } },
					...listBlocks(items)
				]
			}
		]
	} satisfies ThreadedMessage;
}

/** コンプリートのお知らせに載せる記事。 */
export type CompletedArticle = { day: number; title: string; url: string; author: string };

/** 記事の一覧を1ブロックに何行まで入れるか（section の文字数上限 3000 を超えないように）。 */
const ITEMS_PER_BLOCK = 5;

/** `cal` 枚目のカレンダーの全日程の記事が出揃ったときのお知らせを作る。 */
export function completeMessageOf(articles: CompletedArticle[], cal: number, origin?: string) {
	const t = SLACK_TEMPLATES.complete;
	const vars = {
		year: String(CALENDAR_YEAR),
		nth: String(cal),
		count: String(articles.length),
		authors: String(new Set(articles.map((a) => a.author)).size),
		articles: origin ? `${origin}/articles` : ''
	};
	const items = [...articles]
		.sort((a, b) => a.day - b.day)
		.map((a) =>
			fill(t.item, {
				day: String(a.day),
				title: escape(a.title),
				url: absoluteUrl(a.url, origin),
				author: escape(a.author)
			})
		);
	const headline = fill(t.headline, vars);
	return {
		text: headline,
		blocks: [
			{ type: 'section', text: { type: 'mrkdwn', text: `*${headline}*` } },
			{ type: 'section', text: { type: 'mrkdwn', text: fill(t.thanks, vars) } },
			{
				type: 'context',
				elements: [
					{
						type: 'mrkdwn',
						text: [t.threadHint, vars.articles ? fill(t.footer, vars) : '']
							.filter(Boolean)
							.join('　')
					}
				]
			}
		],
		// 記事の一覧はスレッドに流す。
		thread: [
			{
				text: fill(t.listHeader, vars),
				// 25 件のリンクがすべて展開されると長くなりすぎるので展開しない。
				unfurl_links: false,
				unfurl_media: false,
				blocks: [
					{ type: 'section', text: { type: 'mrkdwn', text: `*${fill(t.listHeader, vars)}*` } },
					...listBlocks(items)
				]
			}
		]
	} satisfies ThreadedMessage;
}

/** 担当日の何日前にリマインドするか。 */
export const REMIND_DAYS_BEFORE = [3, 1] as const;

/** slack_log に key を記録する。すでにあれば false（他のプロセスが送信済み）。 */
async function claim(db: Db, key: string) {
	const rows = await db
		.insert(slackLog)
		.values({ key })
		.onConflictDoNothing()
		.returning({ key: slackLog.key });
	return rows.length > 0;
}

/** 送信に失敗したときに記録を消して、次の確認で再挑戦できるようにする。 */
async function unclaim(db: Db, key: string) {
	await db.delete(slackLog).where(eq(slackLog.key, key));
}

/** その日の日次メッセージの slack_log のキー。 */
const dailyKey = (today: string) => `daily:${today}`;

/**
 * 今日の日次メッセージを（まだなら）チャンネルに投稿する。投稿したら true。
 * 期間中は、今日の記事で URL が登録済みのものをこのメッセージに載せて「投稿済み」にする
 * （notifyPublished で別に投稿しない）。
 */
export async function notifyDaily(db: Db, config: SlackConfig, now = new Date()) {
	if (!isPostTime(config, now)) return false;
	const today = todayInJst(now);
	const phase = phaseOf(today);

	// 先に「今日の分は送った」ことにする。メッセージが無い日（最終日に記事が無いなど）もそのまま残し、
	// それ以降に URL が登録された今日の記事は notifyPublished が投稿する。
	const key = dailyKey(today);
	if (!(await claim(db, key))) return false;

	/** このメッセージに載せるために「投稿済み」にした記事の ID。失敗したら戻す。 */
	let claimedIds: number[] = [];
	try {
		const reservations = await db
			.select({ cal: entry.cal, day: entry.day, title: entry.title, author: user.name })
			.from(entry)
			.innerJoin(user, eq(entry.userId, user.id))
			.where(eq(entry.year, CALENDAR_YEAR));

		let published: Article[] = [];
		if (phase.kind === 'running') {
			const claimed = await db
				.update(entry)
				.set({ slackNotifiedAt: new Date() })
				.where(
					and(
						eq(entry.year, CALENDAR_YEAR),
						eq(entry.day, phase.day),
						isNotNull(entry.url),
						isNull(entry.slackNotifiedAt)
					)
				)
				.returning({ id: entry.id });
			claimedIds = claimed.map((c) => c.id);
			if (claimedIds.length > 0) {
				const rows = await db
					.select({
						cal: entry.cal,
						day: entry.day,
						title: entry.title,
						url: entry.url,
						genre: entry.genre,
						author: user.name
					})
					.from(entry)
					.innerJoin(user, eq(entry.userId, user.id))
					.where(inArray(entry.id, claimedIds));
				published = rows.map((r) => ({ ...r, url: r.url! }));
			}
		}

		const message = dailyMessageOf(reservations, today, config.origin, published);
		if (!message) return false;
		await postMessage(config, message);
		console.log(
			`[slack] ${today} の日次メッセージを投稿しました${published.length ? `（${published.map((r) => `「${r.title}」`).join('')}）` : ''}`
		);
		return true;
	} catch (err) {
		// 失敗したら戻して、次の確認で再挑戦する。
		if (claimedIds.length > 0) {
			await db.update(entry).set({ slackNotifiedAt: null }).where(inArray(entry.id, claimedIds));
		}
		await unclaim(db, key);
		throw err;
	}
}

/**
 * 担当日の3日前・前日になっても URL が未登録の人に DM する。送った件数を返す。
 * Slack のユーザーが見つからない人は、チャンネルに名前だけで投稿する。
 */
export async function notifyReminders(db: Db, config: SlackConfig, now = new Date()) {
	if (!isPostTime(config, now)) return 0;
	const today = todayInJst(now);

	// dayOffset(day, today) === n になる day を求める。
	const base = dayOffset(1, today);
	const targets = new Map(
		REMIND_DAYS_BEFORE.map((n) => [n - base + 1, n] as const).filter(
			([day]) => day >= 1 && day <= DAYS
		)
	);
	if (targets.size === 0) return 0;

	const rows = await db
		.select({
			id: entry.id,
			cal: entry.cal,
			day: entry.day,
			title: entry.title,
			author: user.name,
			email: user.email
		})
		.from(entry)
		.innerJoin(user, eq(entry.userId, user.id))
		.where(
			and(eq(entry.year, CALENDAR_YEAR), inArray(entry.day, [...targets.keys()]), isNull(entry.url))
		)
		.orderBy(asc(entry.day));

	let sent = 0;
	for (const row of rows) {
		const daysLeft = targets.get(row.day)!;
		const key = `remind:${row.id}:${daysLeft}`;
		if (!(await claim(db, key))) continue;

		try {
			const reminder = { ...row, daysLeft };
			const slackUser = await lookupSlackUser(config, row.email);
			if (slackUser) {
				await sendDirectMessage(config, slackUser, reminderMessageOf(reminder, config.origin));
			} else {
				await postMessage(config, reminderMessageOf(reminder, config.origin));
			}
			console.log(
				`[slack] ${calNameOf(row.cal)}12/${row.day} の ${row.author} さんにリマインドしました（${daysLeft}日前${slackUser ? '・DM' : '・チャンネル'}）`
			);
			sent++;
		} catch (err) {
			// 1人分の失敗で他の人へのリマインドを止めない。記録を戻して次の確認で再挑戦する。
			await unclaim(db, key);
			console.error(`[slack] 12/${row.day} のリマインドに失敗しました`, err);
		}
	}
	return sent;
}

/**
 * カレンダーごとに、全枠が予約で埋まったらそのお知らせを（最終日まで・1回だけ）投稿する。投稿した件数を返す。
 * 一度送ったあとに取り消し→再予約で埋まり直しても、もう送らない。
 */
export async function notifyFull(db: Db, config: SlackConfig, now = new Date()) {
	if (!isPostTime(config, now)) return 0;
	const today = todayInJst(now);
	if (dayOffset(DAYS, today) < 0) return 0;

	const rows = await db
		.select({ cal: entry.cal, day: entry.day, title: entry.title, author: user.name })
		.from(entry)
		.innerJoin(user, eq(entry.userId, user.id))
		.where(eq(entry.year, CALENDAR_YEAR));

	let posted = 0;
	for (const cal of CAL_LIST) {
		const reservations = rows.filter((r) => r.cal === cal);
		if (reservations.length < DAYS) continue;

		const key = `full:${CALENDAR_YEAR}:${cal}`;
		if (!(await claim(db, key))) continue;
		try {
			await postWithThread(config, fullMessageOf(reservations, cal, config.origin));
			console.log(`[slack] ${cal}枚目のカレンダーが埋まったお知らせを投稿しました`);
			posted++;
		} catch (err) {
			await unclaim(db, key);
			throw err;
		}
	}
	return posted;
}

/**
 * 最終日の翌日以降、カレンダーごとに全日程の記事の URL が揃っていたらコンプリートのお知らせを投稿する。
 * 投稿した件数を返す。最終日の後に URL が登録されて揃った場合も、その後の確認で投稿する。
 */
export async function notifyComplete(db: Db, config: SlackConfig, now = new Date()) {
	if (!isPostTime(config, now)) return 0;
	const today = todayInJst(now);
	if (dayOffset(DAYS, today) >= 0) return 0;

	const rows = await db
		.select({
			cal: entry.cal,
			day: entry.day,
			title: entry.title,
			url: entry.url,
			author: user.name
		})
		.from(entry)
		.innerJoin(user, eq(entry.userId, user.id))
		.where(and(eq(entry.year, CALENDAR_YEAR), isNotNull(entry.url)));

	let posted = 0;
	for (const cal of CAL_LIST) {
		const articles = rows.filter((r) => r.cal === cal);
		if (articles.length < DAYS) continue;

		const key = `complete:${CALENDAR_YEAR}:${cal}`;
		if (!(await claim(db, key))) continue;
		try {
			await postWithThread(
				config,
				completeMessageOf(
					articles.map((r) => ({ ...r, url: r.url! })),
					cal,
					config.origin
				)
			);
			console.log(`[slack] ${cal}枚目のカレンダーのコンプリートのお知らせを投稿しました`);
			posted++;
		} catch (err) {
			await unclaim(db, key);
			throw err;
		}
	}
	return posted;
}

/** 公開のお知らせ・日次メッセージ・リマインド・全枠埋まり・コンプリートをまとめて実行する。1つ失敗しても他は続ける。 */
export async function notifyAll(db: Db, config: SlackConfig, now = new Date()) {
	const run = async <T>(name: string, fn: () => Promise<T>) => {
		try {
			return await fn();
		} catch (err) {
			console.error(`[slack] ${name}`, err);
			return null;
		}
	};
	return {
		// 日次メッセージが今日の記事をまとめて載せるので、公開のお知らせより先に送る。
		daily: await run('daily', () => notifyDaily(db, config, now)),
		published: await run('published', () => notifyPublished(db, config, now)),
		reminders: await run('reminders', () => notifyReminders(db, config, now)),
		full: await run('full', () => notifyFull(db, config, now)),
		complete: await run('complete', () => notifyComplete(db, config, now))
	};
}
