import { error, json } from '@sveltejs/kit';
import { fetchOgp } from '#lib/server/ogp.ts';
import type { RequestHandler } from './$types';

/**
 * 埋め込みのリンクカード用に、`?url=` のページの OGP（タイトル・説明・画像）を返す。
 * 取れなかったときは `null`。
 */
export const GET: RequestHandler = async ({ url }) => {
	const target = url.searchParams.get('url') ?? '';
	if (target.length > 2048 || !/^https?:\/\/\S+$/i.test(target))
		error(400, 'URL が正しくありません');
	try {
		new URL(target);
	} catch {
		error(400, 'URL が正しくありません');
	}
	const ogp = await fetchOgp(target);
	return json(ogp, {
		headers: { 'cache-control': `public, max-age=${ogp ? 86400 : 600}` }
	});
};
