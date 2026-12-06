import { sql } from 'drizzle-orm';
import {
	type AnyPgColumn,
	check,
	customType,
	index,
	integer,
	pgTable,
	serial,
	text,
	timestamp,
	unique
} from 'drizzle-orm/pg-core';
import { user } from './auth.schema';

/**
 * アドベントカレンダーの1日分の枠。
 * 記事は外部メディアに書くか、このサイトのエディタで書く（本文は `body`）。
 */
export const entry = pgTable(
	'entry',
	{
		id: serial('id').primaryKey(),
		year: integer('year').notNull(),
		/** どのカレンダーの枠か（1 始まり）。1つ目が埋まったら同じ日付の枠をもう1セット足す（`CALENDARS`）。 */
		cal: integer('cal').notNull().default(1),
		day: integer('day').notNull(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		title: text('title').notNull(),
		/** 記事のURL。予約だけ先にして、書き終わってから登録できるよう null を許す。 */
		url: text('url'),
		/**
		 * サイト内のエディタで書いた本文（Markdown）。外部メディアに書く人は null のまま。
		 * 「投稿する」と `url` が `/posts/{day}`（カレンダー 2 以降は `/posts/{day}?cal={cal}`）になり、
		 * ほかの記事と同じように公開される。
		 */
		body: text('body'),
		/** 記事のジャンル（`GENRES` のキー）。未選択なら null。 */
		genre: text('genre'),
		/** URL が最初に登録された時刻（タイムラインの「投稿順」に使う）。URL を消すと null に戻る。 */
		postedAt: timestamp('posted_at'),
		/** Slack に公開のお知らせを投稿した時刻。二重投稿を防ぐ。 */
		slackNotifiedAt: timestamp('slack_notified_at'),
		createdAt: timestamp('created_at').defaultNow().notNull(),
		updatedAt: timestamp('updated_at')
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull()
	},
	(t) => [
		// カレンダーごとに1日1枠。同時に予約されても DB 側で必ず1人に絞る。
		unique('entry_year_cal_day_unique').on(t.year, t.cal, t.day),
		check('entry_day_range', sql`${t.day} between 1 and 25`),
		check('entry_cal_range', sql`${t.cal} >= 1`)
	]
);

/**
 * Slack に送ったリマインドなどの記録。同じ key は1回しか送らない（二重送信防止）。
 * key の例: `daily:2026-11-20`（日次投稿）, `remind:12:3`（entry 12 の3日前リマインド）,
 * `full:2026:1`（カレンダー 1 の全枠埋まり）, `complete:2026:1`（カレンダー 1 のコンプリート）
 */
export const slackLog = pgTable('slack_log', {
	key: text('key').primaryKey(),
	createdAt: timestamp('created_at').defaultNow().notNull()
});

/**
 * サイト内で書いた記事（`/posts/{day}`）へのコメント。ログインした人だけが書ける。
 * 記事の枠が消えたら一緒に消える。
 */
export const comment = pgTable(
	'comment',
	{
		id: serial('id').primaryKey(),
		entryId: integer('entry_id')
			.notNull()
			.references(() => entry.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		/**
		 * 返信なら、返信先のコメント。返信は1段だけ（返信への返信も、いちばん上のコメントにぶら下げる）。
		 * 返信先が消えたら一緒に消える。
		 */
		parentId: integer('parent_id').references((): AnyPgColumn => comment.id, {
			onDelete: 'cascade'
		}),
		body: text('body').notNull(),
		createdAt: timestamp('created_at').defaultNow().notNull()
	},
	(t) => [index('comment_entry_id_idx').on(t.entryId)]
);

/** コメントに付けるハート。1人が1つのコメントに1つだけ。 */
export const commentHeart = pgTable(
	'comment_heart',
	{
		id: serial('id').primaryKey(),
		commentId: integer('comment_id')
			.notNull()
			.references(() => comment.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		createdAt: timestamp('created_at').defaultNow().notNull()
	},
	(t) => [unique('comment_heart_once').on(t.commentId, t.userId)]
);

/**
 * 本文の文字に付けるリアクション（右クリックで付ける絵文字のラベル）。
 * 位置は「本文の何ブロック目の、何文字目か」。同じ人が同じ位置に同じ絵文字を2つは付けられない。
 */
export const reaction = pgTable(
	'reaction',
	{
		id: serial('id').primaryKey(),
		entryId: integer('entry_id')
			.notNull()
			.references(() => entry.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		block: integer('block').notNull(),
		offset: integer('offset').notNull(),
		emoji: text('emoji').notNull(),
		createdAt: timestamp('created_at').defaultNow().notNull()
	},
	(t) => [
		index('reaction_entry_id_idx').on(t.entryId),
		unique('reaction_once').on(t.entryId, t.userId, t.block, t.offset, t.emoji)
	]
);

/**
 * 記事へのいいね。1人が1つの記事に 1〜10 回押せて、その回数を `count` に持つ（0 回なら行ごと消す）。
 * 合計は記事を書いた人にだけ見せる。
 */
export const entryLike = pgTable(
	'entry_like',
	{
		id: serial('id').primaryKey(),
		entryId: integer('entry_id')
			.notNull()
			.references(() => entry.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		count: integer('count').notNull(),
		createdAt: timestamp('created_at').defaultNow().notNull(),
		updatedAt: timestamp('updated_at')
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull()
	},
	(t) => [
		unique('entry_like_once').on(t.entryId, t.userId),
		check('entry_like_count_range', sql`${t.count} between 1 and 10`)
	]
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * エディタから上げた画像・ファイル。Vercel でも Docker でも同じように動くよう、中身ごと DB に置く。
 * `/uploads/{id}/{name}` で配信する（`src/routes/uploads/[id]/[name]/+server.ts`）。
 */
export const upload = pgTable(
	'upload',
	{
		/** 推測されにくいランダムな ID。 */
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		mime: text('mime').notNull(),
		size: integer('size').notNull(),
		data: bytea('data').notNull(),
		createdAt: timestamp('created_at').defaultNow().notNull()
	},
	(t) => [index('upload_user_id_idx').on(t.userId)]
);

export * from './auth.schema';
