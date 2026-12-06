/** 1人が1つの記事に押せるいいねの数（DB の `entry_like_count_range` と合わせる）。 */
export const LIKE_MAX = 10;

/**
 * 記事ページに渡すいいねの状態。
 * `total` は記事を書いた人にだけ入れる。ほかの人には合計を送らない（null）。
 */
export type LikeState = {
	/** 自分が押した回数（0〜LIKE_MAX）。 */
	mine: number;
	/** 自分の記事か。自分の記事にはいいねできない。 */
	own: boolean;
	/** いいねの合計。記事を書いた人にだけ入る。 */
	total: number | null;
};
