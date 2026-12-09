import { expect, test } from 'bun:test';
import { isPrivateIp, parseOgp } from '../src/lib/server/ogp.ts';

const base = new URL('https://example.com/a/b');

test('og:title・og:description・og:image を読む', () => {
	const html = `<html><head>
		<title>ページ</title>
		<meta property="og:title" content="タイトル &amp; 副題">
		<meta content="説明です" property="og:description" />
		<meta property="og:image" content="/img/og.png">
		<meta property="og:site_name" content="Example">
	</head><body><meta property="og:title" content="本文側"></body></html>`;
	expect(parseOgp(html, base)).toEqual({
		title: 'タイトル & 副題',
		description: '説明です',
		image: 'https://example.com/img/og.png',
		site: 'Example'
	});
});

test('OGP がなければ <title> と description で埋める', () => {
	const html = `<head><title>
		ただの タイトル </title><meta name="description" content='説明'></head>`;
	expect(parseOgp(html, base)).toEqual({
		title: 'ただの タイトル',
		description: '説明',
		image: null,
		site: ''
	});
});

test('タイトルが取れなければ null、javascript: の画像は捨てる', () => {
	expect(parseOgp('<head></head>', base)).toBeNull();
	expect(
		parseOgp('<title>t</title><meta property="og:image" content="javascript:alert(1)">', base)
			?.image
	).toBeNull();
});

test('内部ネットワークの IP を見分ける', () => {
	for (const ip of [
		'127.0.0.1',
		'10.0.0.1',
		'172.16.3.4',
		'192.168.1.1',
		'169.254.169.254',
		'::1',
		'::ffff:127.0.0.1',
		'fd00::1',
		'fe80::1',
		'0.0.0.0'
	])
		expect(isPrivateIp(ip)).toBe(true);
	for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])
		expect(isPrivateIp(ip)).toBe(false);
});
