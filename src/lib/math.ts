import katex from 'katex';

const cache = new Map<string, string>();

/**
 * TeX を KaTeX で HTML にする。書き間違いは例外にせず、赤字で元の TeX を出す。
 * `trust: false`（既定）なので \href や \url などは通らず、{@html} で入れても安全。
 */
export function texHtml(src: string, display = false): string {
	const key = (display ? 'D:' : 'I:') + src;
	let html = cache.get(key);
	if (html === undefined) {
		html = katex.renderToString(src, {
			displayMode: display,
			throwOnError: false,
			strict: 'ignore',
			trust: false,
			// マクロの展開しすぎ・巨大なサイズ指定で重くならないように。
			maxExpand: 500,
			maxSize: 20
		});
		if (cache.size > 1000) cache.clear();
		cache.set(key, html);
	}
	return html;
}
