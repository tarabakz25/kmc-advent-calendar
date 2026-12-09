/** リンクカードに出す、ページの OGP（タイトル・説明・画像）。 */
export type Ogp = {
	title: string;
	description: string;
	/** OG 画像の絶対 URL。なければ null。 */
	image: string | null;
	/** og:site_name。なければ空。 */
	site: string;
};

/** 同じ URL を何度も取りに行かないよう、ページ内で結果を覚えておく。 */
const memo = new Map<string, Promise<Ogp | null>>();

/** `/api/ogp` から OGP を取る。取れなければ null。 */
export function loadOgp(url: string): Promise<Ogp | null> {
	let p = memo.get(url);
	if (!p) {
		p = fetch(`/api/ogp?url=${encodeURIComponent(url)}`)
			.then((r) => (r.ok ? (r.json() as Promise<Ogp | null>) : null))
			.catch(() => null);
		memo.set(url, p);
	}
	return p;
}
