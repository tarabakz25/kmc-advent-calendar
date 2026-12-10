/**
 * Markdown エディタ（textarea）とプレビューのスクロールを合わせるための道具。
 *
 * 両方の「同じブロックが始まる位置」を対応点にして、その間は比例で埋める。
 * 先頭どうし・末尾どうしも対応点に入れるので、端までスクロールすれば両方とも端に着く。
 */

/** 対応点 [エディタ側の scrollTop, プレビュー側の scrollTop]。 */
export type Pair = [number, number];

const COPY = [
	'fontFamily',
	'fontSize',
	'fontWeight',
	'fontStyle',
	'fontFeatureSettings',
	'lineHeight',
	'letterSpacing',
	'wordSpacing',
	'textIndent',
	'textTransform',
	'tabSize',
	'paddingTop',
	'paddingRight',
	'paddingBottom',
	'paddingLeft',
	'whiteSpace',
	'wordBreak',
	'overflowWrap'
] as const;

/**
 * textarea の中で、指定した行（0 始まり）が始まる高さ（px、中身の上端から）を測る。
 * 折り返しも含めて正しく測るため、同じ見た目の見えない div に写して調べる。
 */
export function lineTops(ta: HTMLTextAreaElement, text: string, want: number[]): number[] {
	const cs = getComputedStyle(ta);
	const m = document.createElement('div');
	for (const k of COPY) m.style[k] = cs[k];
	Object.assign(m.style, {
		position: 'absolute',
		visibility: 'hidden',
		top: '0',
		left: '-99999px',
		boxSizing: 'border-box',
		border: '0',
		// clientWidth はスクロールバーを除いた幅（padding は含む）
		width: `${ta.clientWidth}px`,
		height: 'auto',
		overflow: 'hidden'
	});
	const lines = text.split('\n');
	const marks = new Map<number, HTMLSpanElement>();
	const wanted = new Set(want);
	lines.forEach((l, i) => {
		if (wanted.has(i)) {
			const s = document.createElement('span');
			marks.set(i, s);
			m.appendChild(s);
		}
		m.appendChild(document.createTextNode(i < lines.length - 1 ? `${l}\n` : l));
	});
	document.body.appendChild(m);
	const out = want.map((i) => marks.get(i)?.offsetTop ?? 0);
	m.remove();
	return out;
}

/**
 * 対応点から、片方の scrollTop をもう片方に写す。`from` が 0 ならエディタ → プレビュー。
 * 対応点は両方とも増えていく順に並んでいること。
 */
export function mapScroll(pairs: Pair[], x: number, from: 0 | 1): number {
	const to = from === 0 ? 1 : 0;
	if (!pairs.length) return 0;
	if (x <= pairs[0][from]) return pairs[0][to];
	for (let k = 1; k < pairs.length; k++) {
		const a = pairs[k - 1];
		const b = pairs[k];
		if (x <= b[from]) {
			const span = b[from] - a[from];
			const f = span > 0 ? (x - a[from]) / span : 0;
			return a[to] + f * (b[to] - a[to]);
		}
	}
	return pairs[pairs.length - 1][to];
}

/**
 * 対応点を整える。先頭 [0, 0] と末尾 [maxA, maxB] を足し、
 * 端を越えるものや、順番が前後する（逆向きになる）ものは捨てる。
 */
export function tidyPairs(raw: Pair[], maxA: number, maxB: number): Pair[] {
	const out: Pair[] = [[0, 0]];
	for (const [a, b] of raw) {
		const last = out[out.length - 1];
		if (a <= last[0] || b <= last[1] || a >= maxA || b >= maxB) continue;
		out.push([a, b]);
	}
	out.push([Math.max(maxA, 0), Math.max(maxB, 0)]);
	return out;
}
