/** 本文に付けられるリアクション。ここにない絵文字はサーバーで弾く。 */
export const REACTIONS = ['🔥', '👍', '😂', '😮', '❤️', '🎉', '👀', '🤔'] as const;
export type ReactionEmoji = (typeof REACTIONS)[number];

/** ラベルの色。それぞれの絵文字の色に合わせる。 */
export const REACTION_COLOR: Record<ReactionEmoji, string> = {
	'🔥': '#f2622e',
	'👍': '#f2b52f',
	'😂': '#3f9be0',
	'😮': '#e3a13a',
	'❤️': '#e83e64',
	'🎉': '#9b5de5',
	'👀': '#6b7a90',
	'🤔': '#b97a3c'
};

export function isReaction(raw: unknown): raw is ReactionEmoji {
	return typeof raw === 'string' && (REACTIONS as readonly string[]).includes(raw);
}

/** 1人が1つの記事に付けられるリアクションの数。 */
export const REACTION_MAX_PER_USER = 100;
/** 位置（ブロック番号・文字位置）の上限。これより大きいものは不正な入力として弾く。 */
export const REACTION_POS_MAX = 100_000;

/** リアクションした人。アイコンだけ見せる（名前はホバーで出す）。 */
export type ReactionUser = { name: string; image: string | null; mine: boolean };

/**
 * 本文中のリアクションを、同じ位置・同じ絵文字ごとにまとめたもの。
 * 位置は「本文の何ブロック目（`.md` の子要素の番号）の、何文字目か」。
 */
export type ReactionGroup = {
	block: number;
	offset: number;
	emoji: ReactionEmoji;
	count: number;
	/** 自分が付けたものなら、その ID（取り消しに使う）。 */
	mine: number | null;
	/** 付けた人（付けた順）。ログインしていない人には送らない（null）。 */
	users: ReactionUser[] | null;
};
