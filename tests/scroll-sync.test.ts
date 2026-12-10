import { expect, test } from 'bun:test';
import { mapScroll, tidyPairs } from '../src/lib/scroll-sync.ts';

test('対応点の間は比例で写し、端は端に合わせる', () => {
	const pairs = tidyPairs(
		[
			[100, 300],
			[500, 900]
		],
		1000,
		2000
	);
	expect(pairs).toEqual([
		[0, 0],
		[100, 300],
		[500, 900],
		[1000, 2000]
	]);
	expect(mapScroll(pairs, 300, 0)).toBe(600);
	expect(mapScroll(pairs, 600, 1)).toBe(300);
	expect(mapScroll(pairs, 1000, 0)).toBe(2000);
	expect(mapScroll(pairs, 5000, 0)).toBe(2000);
});

test('順番が前後する点・端を越える点は捨てる', () => {
	expect(
		tidyPairs(
			[
				[100, 300],
				[200, 250],
				[900, 1990],
				[1200, 2100]
			],
			1000,
			2000
		)
	).toEqual([
		[0, 0],
		[100, 300],
		[900, 1990],
		[1000, 2000]
	]);
});
