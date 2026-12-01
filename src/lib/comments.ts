/** コメント1件の最大文字数。 */
export const COMMENT_MAX = 1000;

/** 画面に渡すコメント1件。メールアドレスなどは含めない。 */
export type PublicComment = {
	id: number;
	body: string;
	author: string;
	image: string | null;
	/** ISO 文字列。 */
	createdAt: string;
	/** 書いた本人か、記事を書いた人なら消せる。 */
	deletable: boolean;
};

/** コメントを受け付けている記事の、閲覧者向けの一覧。ログインしていなければ `items` は null（件数だけ）。 */
export type CommentList = { count: number; items: PublicComment[] | null };
