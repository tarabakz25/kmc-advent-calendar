import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db/index.ts';
import { upload } from '#lib/server/db/schema.ts';
import { isImageMime, isVideoMime } from '#lib/upload.ts';
import type { RequestHandler } from './$types';

/**
 * アップロードしたファイルの配信。中身は変わらないので長くキャッシュさせる。
 * SVG などを直接開かれてもスクリプトが動かないよう、CSP の sandbox を付ける（PDF は除く）。
 * 動画は Range（一部だけの取得）に答える。Safari は Range に答えないと動画を再生しない。
 */
export const GET: RequestHandler = async ({ params, request }) => {
	if (!/^[A-Za-z0-9_-]{8,32}$/.test(params.id)) error(404, '見つかりません');
	const [row] = await db
		.select({ name: upload.name, mime: upload.mime, data: upload.data })
		.from(upload)
		.where(eq(upload.id, params.id));
	if (!row) error(404, '見つかりません');
	const inline =
		isImageMime(row.mime) ||
		isVideoMime(row.mime) ||
		row.mime === 'application/pdf' ||
		row.mime.startsWith('text/');
	const size = row.data.length;
	const headers: Record<string, string> = {
		'content-type': row.mime.startsWith('text/') ? `${row.mime}; charset=utf-8` : row.mime,
		'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
		'cache-control': 'public, max-age=31536000, immutable',
		'accept-ranges': 'bytes',
		// PDF に sandbox を付けると Chrome の PDF ビューアが開けなくなるので、PDF だけ外す。
		...(row.mime === 'application/pdf'
			? {}
			: { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }),
		'x-content-type-options': 'nosniff'
	};

	const range = rangeOf(request.headers.get('range'), size);
	if (range === 'invalid')
		return new Response(null, {
			status: 416,
			headers: { ...headers, 'content-range': `bytes */${size}` }
		});
	if (range) {
		const [start, end] = range;
		return new Response(new Uint8Array(row.data.subarray(start, end + 1)), {
			status: 206,
			headers: {
				...headers,
				'content-range': `bytes ${start}-${end}/${size}`,
				'content-length': String(end - start + 1)
			}
		});
	}
	return new Response(new Uint8Array(row.data), {
		headers: { ...headers, 'content-length': String(size) }
	});
};

/** `Range: bytes=…` を読む（範囲は1つだけ）。付いていなければ null、満たせなければ 'invalid'。 */
function rangeOf(h: string | null, size: number): [number, number] | null | 'invalid' {
	if (!h) return null;
	const m = h.match(/^bytes=(\d*)-(\d*)$/);
	if (!m || (!m[1] && !m[2])) return null;
	let start: number;
	let end: number;
	if (!m[1]) {
		// bytes=-500 → 最後の 500 バイト
		start = Math.max(0, size - Number(m[2]));
		end = size - 1;
	} else {
		start = Number(m[1]);
		end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
	}
	if (start >= size || start > end) return 'invalid';
	return [start, end];
}
