// node shared.test.js
const assert = require('node:assert');
const { locate, normalizeUrl, siteKind, lenBucket, tagCount, resultBucket, itemBucket } = require('./shared.js');

const text = 'Taste is not subjective. Good design is simple. Good design is hard. The end.';

assert.equal(locate(text, 'Good design is simple'), 25);
assert.equal(locate(text, 'missing'), -1);
assert.equal(locate(text, ''), -1);
// Same words twice: the surrounding text decides which copy.
assert.equal(locate(text, 'Good design is', 'simple. ', ' hard'), 48);
assert.equal(locate(text, 'Good design is', 'subjective. ', ' simple'), 25);
// Context that only partly matches still picks the closer copy.
assert.equal(locate(text, 'Good design is', 'XXmple. ', ''), 48);

assert.equal(normalizeUrl('https://a.com/p?id=1&utm_source=x&fbclid=y#top'), 'https://a.com/p?id=1');
assert.equal(normalizeUrl('https://a.com/p'), 'https://a.com/p');

assert.equal(siteKind('github.com'), 'code');
assert.equal(siteKind('www.youtube.com'), 'video');
assert.equal(siteKind('my-blog.example'), 'other');
assert.equal([0, 10, 50, 51, 200, 201].map(lenBucket).join(), 'empty,1-50_chars,1-50_chars,51-200_chars,51-200_chars,201_plus');
assert.equal(tagCount('a #x and #y-z'), 2);
assert.equal([0, 3, 6, 21].map(resultBucket).join(), '0,1-5,6-20,21_plus');
assert.equal([0, 10, 11, 101].map(itemBucket).join(), '0,1-10,11-100,101_plus');

console.log('ok');
